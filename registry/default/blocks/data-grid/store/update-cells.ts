import { cellErrorKey, clearErrorsForOps, computeSearchMatches, flashCellKey, mergeCellErrors } from "./compute";
import { sourceRefusal } from "./write-refusal";
import { viewFiltersOf } from "./view-filters";
import { computeCellPatchBatch, patchesNeedAsyncCheck, prevalidatePatches, type PatchRejection, type PrevalidatedPatches } from "./commit";
import { warnDev } from "../is-dev";
import { reportCallbackError } from "./write-ack";
import { pendingRows, rememberDeferredRows, resetDeferredRows } from "./deferred-rows";
import { patchesLeaveViewAlone, resolveReorder, writtenRowsAt } from "./row-index";
import { afterRenames, renamesOfWrite, withRenames } from "./row-id-swap";
import { movesTreeRows, refreshedGroups, treeReorder, viewInputSorts } from "./group-patch";
import { searchAfterBatch } from "./search-after-write";
import { markStaleRows, requestReshape } from "./server-stale";
import { at as itemAt } from "../lib/typed";
import type { CellRef, DataChange, DataOp, GridValidationErrorEvent } from "../types";
import { emitAfterWrites, MAX_STREAM_PATCHES, reconcileNow, resolveViewIndex, STREAM_REJECTION_SCAN_LIMIT, writeThenEmit, type WriteEnv } from "./data-write-core";
import type { CellErrorEntry, CellPatch, DataGridStoreState, UpdateCellsOptions, UpdateCellsSkip, UpdateCellsVerdict } from "./types";
declare const process: { env: { NODE_ENV?: string | undefined } };

/** Reports the patches a validator refused through `onValidationError`; a row outside the view reports `viewRowIndex: -1`. */
function emitStreamRejections({ get, ctx }: WriteEnv, patches: readonly CellPatch[], rejected: readonly PatchRejection[], batchSource?: DataChange<unknown>["source"]): void {
  const s = get();
  const onValidationError = s.onValidationError;
  if (rejected.length === 0 || !onValidationError || (s.readOnly && (batchSource ?? "stream") !== "stream")) return;
  const rowIndex = ctx.rowIndexCache.resolve(s.data, s.getRowId);
  const dataRows = new Set<number>();
  for (const { patchIndex } of rejected) {
    const dataRowIndex = rowIndex.get(itemAt(patches, patchIndex).rowId);
    if (dataRowIndex !== undefined) dataRows.add(dataRowIndex);
  }
  const viewRowOf = new Map<number, number>();
  // A few rows scan the view once each; many rows share one pass over it.
  if (dataRows.size <= STREAM_REJECTION_SCAN_LIMIT) {
    for (const dataRowIndex of dataRows) viewRowOf.set(dataRowIndex, s.viewIndex.indexOf(dataRowIndex));
  } else {
    s.viewIndex.forEach((dataRowIndex, viewRowIndex) => {
      if (dataRows.has(dataRowIndex)) viewRowOf.set(dataRowIndex, viewRowIndex);
    });
  }
  const event: GridValidationErrorEvent = {
    source: batchSource === "replace" || batchSource === "edit" ? batchSource : "stream",
    rejected: rejected.map(({ patchIndex, message }) => {
      const { rowId, columnId, value } = itemAt(patches, patchIndex);
      const dataRowIndex = rowIndex.get(rowId);
      const viewRowIndex = dataRowIndex === undefined ? undefined : viewRowOf.get(dataRowIndex);
      return { rowId, columnId, viewRowIndex: viewRowIndex ?? -1, value, message };
    }),
  };
  emitAfterWrites(ctx, ["onValidationError", () => onValidationError(event)]);
}

const skipAll = (patches: readonly CellPatch[], reason: UpdateCellsSkip["reason"]): UpdateCellsVerdict => ({ applied: 0, skipped: patches.map((_, patchIndex) => ({ patchIndex, reason })), pending: false });

/** The verdict of a call refused as a whole (no source, read-only, or held by the server), or `null` when it can write. */
function refusedVerdict(env: WriteEnv, s: DataGridStoreState, patches: readonly CellPatch[], options: UpdateCellsOptions | undefined): UpdateCellsVerdict | null {
  if (options?.source === undefined) {
    if (process.env.NODE_ENV !== "production") env.warnGateOnce("updateCells source", 'updateCells and updateRows need a source, so this call is refused. Pass source: "stream" for a push from your server, or source: "edit" for a user edit');
    return skipAll(patches, "no-source");
  }
  const refusal = sourceRefusal(s, options.source);
  return refusal ? skipAll(patches, refusal) : null;
}

/** Writes the first {@link MAX_STREAM_PATCHES} patches of a `"stream"` call and skips the rest with reason `"limit"`. */
function writeStreamLimit(env: WriteEnv, patches: readonly CellPatch[], options: UpdateCellsOptions, prevalidatedWarnings?: readonly CellErrorEntry[]): UpdateCellsVerdict {
  if (process.env.NODE_ENV !== "production") env.warnGateOnce("stream patch limit", `a "stream" call takes at most ${MAX_STREAM_PATCHES} patches; the ${patches.length - MAX_STREAM_PATCHES} after them skip with reason "limit". Send smaller batches`);
  const beyond: UpdateCellsSkip[] = [];
  for (let patchIndex = MAX_STREAM_PATCHES; patchIndex < patches.length; patchIndex++) beyond.push({ patchIndex, reason: "limit" });
  const verdict = updateCellsCore(env, patches.slice(0, MAX_STREAM_PATCHES), options, prevalidatedWarnings);
  const withBeyond = (v: UpdateCellsVerdict): UpdateCellsVerdict => ({ ...v, skipped: [...v.skipped, ...beyond] });
  return verdict.settled ? { ...verdict, settled: verdict.settled.then(withBeyond) } : withBeyond(verdict);
}

/** Validates `patches` first and re-enters with `skipValidation` once accepted, so the incremental view path only ever sees validated values. */
function writeAfterValidation(env: WriteEnv, s: DataGridStoreState, patches: readonly CellPatch[], options: UpdateCellsOptions): UpdateCellsVerdict {
  const { ctx } = env;
  const rowIndex = ctx.rowIndexCache.resolve(s.data, s.getRowId);
  const validated = prevalidatePatches(s, patches, rowIndex);
  // Skips report indexes into the caller's `patches`, not into the accepted subset.
  const apply = ({ accepted, acceptedIndexes, rejected, warnings }: PrevalidatedPatches): UpdateCellsVerdict => {
    const invalid = rejected.map(({ patchIndex }) => ({ patchIndex, reason: "invalid" as const }));
    const verdict = accepted.length === 0 ? null : updateCellsCore(env, accepted, { ...options, skipValidation: true }, warnings);
    emitStreamRejections(env, patches, rejected, options.source);
    if (!verdict) return { applied: 0, skipped: invalid, pending: false };
    const remapped = verdict.skipped.map((skip) => ({ ...skip, patchIndex: itemAt(acceptedIndexes, skip.patchIndex) }));
    return { ...verdict, skipped: [...invalid, ...remapped].sort((a, b) => a.patchIndex - b.patchIndex) };
  };
  if (!(validated instanceof Promise)) return apply(validated);
  const token = ++ctx.streamGeneration;
  const dropped: UpdateCellsVerdict = { applied: 0, skipped: [], pending: false };
  const settled = validated.then((accepted) => (ctx.streamGeneration !== token ? dropped : apply(accepted))).catch((error: unknown) => {
    reportCallbackError("a callback threw during the write, so the write is cancelled:", error);
    return dropped;
  });
  return { applied: 0, skipped: [], pending: true, settled };
}

function writtenCellKeys(ops: readonly DataOp<unknown>[]): Set<string> {
  const written = new Set<string>();
  for (const op of ops) if (op.type === "update") for (const cell of op.cells ?? []) written.add(cellErrorKey(op.rowId, cell.columnId));
  return written;
}

/** The cell errors after a batch: the row verdicts over the cleared map, plus the batch warnings and the prevalidated warnings of the cells it wrote. */
function batchCellErrors(env: WriteEnv, s: DataGridStoreState, base: ReadonlyMap<string, string>, batch: { nextData: readonly unknown[]; ops: DataOp<unknown>[]; warnings: readonly CellErrorEntry[]; renamed: ReadonlyMap<string, string> | null }, prevalidatedWarnings?: readonly CellErrorEntry[]): ReadonlyMap<string, string> {
  // With no cell errors, clearErrorsForOps returns the same map, so the streaming hot path pays nothing.
  const validated = env.applyRowValidation(s, clearErrorsForOps(base, batch.ops), batch.nextData, batch.ops);
  let writtenWarnings: readonly CellErrorEntry[] = [];
  if (prevalidatedWarnings?.length) {
    const written = writtenCellKeys(batch.ops);
    // a prevalidated flag names the row by its id before the batch renamed it
    const renamed = batch.renamed;
    const current = renamed ? prevalidatedWarnings.map((flag) => { const rowId = renamed.get(flag.rowId); return rowId === undefined ? flag : { ...flag, rowId }; }) : prevalidatedWarnings;
    writtenWarnings = current.filter(({ rowId, columnId }) => written.has(cellErrorKey(rowId, columnId)));
  }
  const allWarnings = writtenWarnings.length > 0 ? [...batch.warnings, ...writtenWarnings] : batch.warnings;
  return allWarnings.length > 0 ? mergeCellErrors(validated, allWarnings) : validated;
}

/** A computed patch batch that writes: the call, its batch, and the next data. */
type PatchWrite = {
  s: DataGridStoreState;
  patches: readonly CellPatch[];
  options: UpdateCellsOptions;
  batch: { ops: DataOp<unknown>[]; touchedRows: number[]; warnings: readonly CellErrorEntry[]; renamed: ReadonlyMap<string, string> | null };
  nextData: readonly unknown[];
};

/** What one patch write sets beside the data: its cell errors, its stale marks, the flash of its cells, and the state an id change moves. */
type WriteExtras = { cellErrors: ReadonlyMap<string, string>; marks: ReturnType<typeof markStaleRows>; flash: Pick<DataGridStoreState, "flashingCells"> | null; identity: Partial<DataGridStoreState> };

/** Fast path: no view rebuild, so view-derived state keeps its identity; a grouped view still gets fresh aggregates. */
function writeWithoutRebuild(env: WriteEnv, { s, patches, options, batch, nextData }: PatchWrite, reorder: "defer" | "frame" | "never", write: WriteExtras): void {
  const { get, set, ctx } = env;
  // Recorded for `"never"` too, so a later reconcile stays correct when the caller's assertion was wrong.
  rememberDeferredRows(ctx, batch.touchedRows);
  // A pivot rebuild at the next frame replaces the cells; refreshing them first would paint a frame that matches neither state.
  const groups = reorder === "frame" && s.groupLayout?.pivot ? {} : refreshedGroups(s, nextData, batch.touchedRows, patches);
  const search = searchAfterBatch(s, nextData, batch.touchedRows, get, set);
  const { cellErrors, marks, flash, identity } = write;
  const stale = marks.state;
  writeThenEmit(ctx, s, { next: nextData, change: { source: options.source, ops: batch.ops } }, () =>
    set(reorder === "defer" && !s.viewStale ? { data: nextData, viewStale: true, cellErrors, ...stale, ...groups, ...search, ...identity, ...flash } : { data: nextData, cellErrors, ...stale, ...groups, ...search, ...identity, ...flash }),
  );
  if (reorder === "frame" && !ctx.disposed) ctx.frame.schedule(() => reconcileNow(env, false));
  if (marks.touched && options.reorder !== "never") ctx.reshape?.("stale");
}

/** Re-places only touched and earlier deferred rows; the binary search trusts the rest of the order. */
function writeWithRebuild(env: WriteEnv, { s, patches, options, batch, nextData }: PatchWrite, write: WriteExtras): void {
  const { set, ctx, followView } = env;
  const { cellErrors, marks, flash, identity } = write;
  const change = { source: options.source, ops: batch.ops };
  // A tick that cannot touch a sort or filter input leaves a settled, search-free view where it is.
  const settled = !s.viewStale && ctx.deferredRows?.size === 0 && s.searchText.trim() === "";
  if (settled && !marks.touched && !movesTreeRows(s, nextData, batch.touchedRows) && patchesLeaveViewAlone(s.columns, patches, viewInputSorts(s), viewFiltersOf(s))) {
    writeThenEmit(ctx, s, { next: nextData, change }, () => set({ data: nextData, cellErrors, ...refreshedGroups(s, nextData, batch.touchedRows, patches), ...identity, ...flash }));
    return;
  }
  const viewIndex = resolveViewIndex(s, nextData, pendingRows(ctx, batch.touchedRows));
  resetDeferredRows(ctx);
  writeThenEmit(ctx, s, { next: nextData, change }, () =>
    set({
      data: nextData,
      cellErrors,
      viewIndex,
      viewStale: s.staleRowIds.size > 0,
      ...marks.state,
      ...followView(s, viewIndex, s.visibleColumns, nextData, s.getRowId, true),
      ...computeSearchMatches(s, { data: nextData, viewIndex }),
      ...identity,
      ...flash,
    }),
  );
  if (marks.touched) requestReshape(ctx, warnDev);
}

function writePatchBatch(env: WriteEnv, w: PatchWrite, prevalidatedWarnings: readonly CellErrorEntry[] | undefined, flash: WriteExtras["flash"]): void {
  const { ctx } = env;
  const { s, patches, options, batch, nextData } = w;
  // Under a client pivot no row shows, so a write that moves a row between groups or keys rebuilds at the next frame.
  const reorder = treeReorder(s, nextData, batch.touchedRows, options.reorder, resolveReorder(options.reorder ?? (s.groupLayout?.pivot ? "frame" : undefined), patches, { columns: s.columns, sortState: viewInputSorts(s), filterState: viewFiltersOf(s) }));
  ctx.rowIndexCache.rebaseUpdated(s.data, nextData, s.getRowId, writtenRowsAt(s.data, s.getRowId, batch.touchedRows));
  ctx.lastEmittedData = nextData;
  const marks = markStaleRows(ctx, s, batch.ops, batch.touchedRows, (options.reorder ?? "defer") !== "never");
  const renames = renamesOfWrite(env, s, nextData, batch.touchedRows);
  const cellErrors = batchCellErrors(env, s, renames.cellErrors, { nextData, ops: batch.ops, warnings: batch.warnings, renamed: batch.renamed }, prevalidatedWarnings);
  const identity = renames.renamed.length === 0 ? renames.state : withRenames(s, renames, { data: nextData });
  if (reorder === "immediate") writeWithRebuild(env, w, { cellErrors, marks, flash, identity });
  else writeWithoutRebuild(env, w, reorder, { cellErrors, marks, flash, identity });
  afterRenames(env, s, renames);
}

/** The flash of the cells a batch applied, in visible columns; it rides on the data write, so a tick notifies once. */
function flashOf(env: WriteEnv, s: DataGridStoreState, patches: readonly CellPatch[], skippedPatches: readonly UpdateCellsSkip[], renamed: ReadonlyMap<string, string> | null): WriteExtras["flash"] {
  const skipped = new Set(skippedPatches.map((skip) => skip.patchIndex));
  const visible = new Set(s.visibleColumns.map((column) => column.id));
  const cells: CellRef[] = [];
  patches.forEach((patch, patchIndex) => {
    if (!skipped.has(patchIndex) && visible.has(patch.columnId)) cells.push({ rowId: renamed?.get(patch.rowId) ?? patch.rowId, columnId: patch.columnId });
  });
  const flashingCells = env.nextFlashingCells(cells);
  if (!flashingCells || !renamed) return flashingCells ? { flashingCells } : null;
  // the next set starts from the current one, which still holds the old ids of the renamed rows
  const moved = new Set(flashingCells);
  for (const oldId of renamed.keys()) for (const column of s.columns) moved.delete(flashCellKey(oldId, column.id));
  return { flashingCells: moved };
}

export function updateCellsCore(env: WriteEnv, patches: readonly CellPatch[], options?: UpdateCellsOptions, prevalidatedWarnings?: readonly CellErrorEntry[]): UpdateCellsVerdict {
  const s = env.get();
  if (patches.length === 0) return { applied: 0, skipped: [], pending: false };
  const refused = refusedVerdict(env, s, patches, options);
  if (refused || options === undefined) return refused ?? skipAll(patches, "no-source");
  if (patches.length > MAX_STREAM_PATCHES && options.source === "stream") return writeStreamLimit(env, patches, options, prevalidatedWarnings);
  const skipValidation = options.skipValidation ?? false;
  if (!skipValidation && patchesNeedAsyncCheck(s, patches)) return writeAfterValidation(env, s, patches, options);

  const rowIndex = env.ctx.rowIndexCache.resolveIncremental(s.data, s.getRowId, patches.map((patch) => patch.rowId));
  const batch = computeCellPatchBatch(s, patches, rowIndex, skipValidation, options.source);
  const nextData = batch.nextData;
  const applied = nextData === null ? 0 : batch.ops.reduce((n, op) => (op.type === "update" ? n + (op.cells?.length ?? 0) : n), 0);
  if (nextData !== null) writePatchBatch(env, { s, patches, options, batch, nextData }, prevalidatedWarnings, options.flash && applied > 0 ? flashOf(env, s, patches, batch.skipped, batch.renamed) : null);
  emitStreamRejections(env, patches, batch.rejected, options.source);
  return { applied, skipped: batch.skipped, pending: false };
}
