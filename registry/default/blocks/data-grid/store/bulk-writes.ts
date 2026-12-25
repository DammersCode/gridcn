import { clearErrorsForOps, mergeCellErrors, selectCellOf } from "./compute";
import { gestureRefusal, sourceRefusal } from "./write-refusal";
import { computeRowEditsBatch, foldAppendedRows, withAppendedRows } from "./commit";
import { warnDevOnce } from "../is-dev";
import { holdInSlot, supersede } from "./gate-signal";
import { reportCallbackError } from "./write-ack";
import { forgetDeferredRows } from "./deferred-rows";
import { writtenRowsAt } from "./row-index";
import { afterRenames, renamesOfWrite, withRenames } from "./row-id-swap";
import { emptySelection, rectFromCorners, selectionRects } from "../selection";
import { checkedRowsUnloaded, checkedRowsView, dropShownChecks, withChecks } from "./checked-rows";
import type { DataChange, DataOp, GridBulkValidationError } from "../types";
import type { ApplyCellUpdatesOptions } from "./action-types";
import type { BulkResolution } from "../validation/validate-batch";
import { candidateRowIds, isBulkBatchCurrent, reresolveBulkWrites, snapshotBulkBatch } from "../validation/bulk-generation";
import { clearWriteReader, resolveClearWrites, type ClearWrite } from "./clear-writes";
import { nextAnnouncement } from "./announcements";
import { rectsArea, resolveMaxWriteCells } from "./write-cap";
import { emitAfterWrites, reconcileAfterWrite, rebuildRowOpView, rowsToValidate, writeThenEmit, type HeldBulk, type WriteEnv } from "./data-write-core";
import type { DataGridStoreState } from "./types";
import { viewReordersRows } from "./follow-active-row";
import { turnedPage, viewWithNewLastRows } from "./spare-row";
import { noteOwnRows } from "./blank-columns";
import { hasBlankRows, spareRowShown } from "./spare-row-view";
declare const process: { env: { NODE_ENV?: string | undefined } };

/** The slot a held bulk write supersedes in, and the write it applies once its validators settle. */
export type BulkHold = { slot: HeldBulk; source: DataChange<unknown>["source"]; apply: (now: DataGridStoreState, resolved: BulkResolution) => void };

/** Validates `requested` and applies the accepted writes at once, or, for an async schema, to the rows they targeted once it settles; a newer batch of the same `slot` supersedes it. */
export function holdBulkWrites({ get, ctx }: WriteEnv, s: DataGridStoreState, requested: readonly ClearWrite[], { slot, source, apply }: BulkHold): void {
  const token = ++slot.generation;
  const resolution = resolveClearWrites(s, requested);
  if (!(resolution instanceof Promise)) return apply(s, resolution);
  const snapshot = snapshotBulkBatch(s, candidateRowIds(s, requested));
  supersede(ctx.gates, slot);
  const settle = holdInSlot(ctx.gates, slot, ctx.gates.begin("validate", (now) => sourceRefusal(now, source) !== null));
  void resolution.then(
    (resolved) => {
      const now = get();
      if (settle() && token === slot.generation && !sourceRefusal(now, source) && isBulkBatchCurrent(now, snapshot)) apply(now, { ...resolved, writes: reresolveBulkWrites(now, resolved.writes) });
    },
    settle,
  ).catch((error: unknown) => reportCallbackError("a callback threw during the write, so the write is cancelled:", error));
}

function writeClears(env: WriteEnv, s: DataGridStoreState, { writes, rejected, warnings }: BulkResolution, source: "delete" | "cut"): void {
  const { ctx, set, applyRowValidation } = env;
  const taken: GridBulkValidationError[] = [];
  const batch = computeRowEditsBatch(s, writes, taken);
  if (batch) {
    ctx.rowIndexCache.rebaseUpdated(s.data, batch.nextData, s.getRowId, writtenRowsAt(s.data, s.getRowId, batch.touchedRows));
    forgetDeferredRows(ctx);
    ctx.lastEmittedData = batch.nextData;
    const renames = renamesOfWrite(env, s, batch.nextData, batch.touchedRows);
    const validated = applyRowValidation(s, clearErrorsForOps(renames.cellErrors, batch.ops), batch.nextData, batch.ops);
    const cellErrors = mergeCellErrors(validated, warnings);
    writeThenEmit(ctx, s, { next: batch.nextData, change: { source, ops: batch.ops } }, () =>
      set(withRenames(s, renames, {
        data: batch.nextData,
        cellErrors,
        ...reconcileAfterWrite(s, batch.nextData, batch.ops),
      })),
    );
    afterRenames(env, s, renames);
  }
  env.emitBulkRejections(source, taken.length > 0 ? [...rejected, ...taken] : rejected);
}

/** Commits clear-to-clearValue() `writes` as one `delete` batch once their validators settle; shared by both delete actions. */
function commitClearWrites(env: WriteEnv, s: DataGridStoreState, requested: ClearWrite[], source: "delete" | "cut"): void {
  holdBulkWrites(env, s, requested, { slot: env.heldClear, source, apply: (now, resolved) => writeClears(env, now, resolved, source) });
}

/** Pushes the clear write of each cell in `rect` that has one. */
function pushRectClears(writes: ClearWrite[], rect: { x: number; y: number; width: number; height: number }, writeAt: (viewRow: number, col: number) => ClearWrite | null | undefined): void {
  for (let viewRow = rect.y; viewRow < rect.y + rect.height; viewRow++) {
    for (let col = rect.x; col < rect.x + rect.width; col++) {
      const write = writeAt(viewRow, col);
      if (write) writes.push(write);
    }
  }
}

export function deleteSelectionImpl(env: WriteEnv): void {
  const s = checkedRowsView(env.get());
  const unloaded = checkedRowsUnloaded(s, true);
  if (unloaded) return void env.set(unloaded);
  if (gestureRefusal(s)) return;
  const rects = selectionRects(s.selection, s.viewIndex.length, s.visibleColumns.length);
  if (rects.length === 0) return;
  const cells = rectsArea(rects);
  const max = resolveMaxWriteCells(s.maxWriteCells);
  if (cells > max) {
    if (process.env.NODE_ENV !== "production") warnDevOnce(`Delete changed nothing: it covers ${cells} cells, more than maxWriteCells (${max}). Select fewer cells, or raise maxWriteCells.`);
    env.set({ liveAnnouncement: nextAnnouncement(s.liveAnnouncement, "tooManyCells", cells) });
    return;
  }

  const writeAt = clearWriteReader(s);
  const writes: ClearWrite[] = [];
  for (const rect of rects) pushRectClears(writes, rect, (viewRow, col) => writeAt(viewRow, s.visibleColumns[col]));
  commitClearWrites(env, s, writes, "delete");
}

/** Clears every `rowIds` x `columnIds` cell still in view, as one `cut` batch. */
export function deleteCellsById(env: WriteEnv, rowIds: readonly string[], columnIds: readonly string[]): void {
  const s = env.get();
  if (gestureRefusal(s) || rowIds.length === 0 || columnIds.length === 0) return;
  const columns = columnIds.map((columnId) => s.visibleColumns.find((c) => c.id === columnId));
  const writeAt = clearWriteReader(s);
  const rowIndex = env.ctx.rowIndexCache.resolve(s.data, s.getRowId);
  const dataRows = new Set<number>();
  for (const rowId of rowIds) {
    const dataRowIndex = rowIndex.get(rowId);
    if (dataRowIndex !== undefined) dataRows.add(dataRowIndex);
  }
  const writes: ClearWrite[] = [];
  // a row or column that left the view since the copy stays untouched, like any hidden cell
  s.viewIndex.forEach((dataRowIndex, viewRowIndex) => {
    if (!dataRows.has(dataRowIndex)) return;
    for (const column of columns) {
      const write = writeAt(viewRowIndex, column);
      if (write) writes.push(write);
    }
  });
  commitClearWrites(env, s, writes, "cut");
}

type CellUpdate = { viewRowIndex: number; columnId: string; value: unknown };

/** The view rect `updates` cover, by visible column; paste's anchored-expand result. */
function updatedRect(s: DataGridStoreState, updates: readonly CellUpdate[]): Pick<DataGridStoreState, "selection" | "activeCell"> {
  let minRow = Infinity, maxRow = -Infinity, minCol = Infinity, maxCol = -Infinity;
  const idByCol = new Map(s.visibleColumns.map((c, i) => [c.id, i] as const));
  for (const u of updates) {
    const col = idByCol.get(u.columnId);
    if (col === undefined) continue;
    minRow = Math.min(minRow, u.viewRowIndex);
    maxRow = Math.max(maxRow, u.viewRowIndex);
    minCol = Math.min(minCol, col);
    maxCol = Math.max(maxCol, col);
  }
  const range = rectFromCorners({ col: minCol, row: minRow }, { col: maxCol, row: maxRow });
  return {
    selection: { ...emptySelection(), current: { cell: { col: minCol, row: minRow }, range, rangeStack: [] } },
    activeCell: { col: minCol, row: minRow },
  };
}

/** `rect` moved by `by` rows and cut to the `rows` of the view, for a paste whose rows show on the next page or run past it. */
function shiftedRect({ selection, activeCell }: ReturnType<typeof updatedRect>, by: number, rows: number): ReturnType<typeof updatedRect> {
  const { current } = selection;
  if (!current || !activeCell) return { selection, activeCell };
  const cell = { col: activeCell.col, row: activeCell.row + by };
  const y = current.range.y + by;
  const height = Math.max(1, Math.min(current.range.height, rows - y));
  return { selection: { ...selection, current: { ...current, cell, range: { ...current.range, y, height } } }, activeCell: cell };
}

/** The write batch of `updates`, over the grid grown by `appended` rows when a paste appends them. */
function cellUpdatesBatch(s: DataGridStoreState, updates: CellUpdate[], appended: readonly unknown[] | undefined) {
  const grown = appended?.length ? withAppendedRows(s, appended) : null;
  const taken: GridBulkValidationError[] = [];
  const edits = computeRowEditsBatch(grown ?? s, updates, taken);
  return { batch: grown && appended ? foldAppendedRows(grown, appended.length, edits) : edits, grown, touchedRows: edits?.touchedRows ?? [], taken };
}

/** `ops` without the inserts above the first written row: a write into a blank row creates those empty, and an empty row skips `validateRow`. */
function withoutGapRows(s: DataGridStoreState, ops: readonly DataOp<unknown>[], touchedRows: readonly number[]): readonly DataOp<unknown>[] {
  if (!hasBlankRows(s)) return ops;
  const firstWritten = touchedRows.reduce((first, row) => Math.min(first, row), Infinity);
  return ops.filter((op) => op.type !== "insert" || op.index >= firstWritten);
}

/** The cursor where the user has it; rows that opened the next page take a cursor in the blank rows with them. */
function keptCursor(s: DataGridStoreState, next: DataGridStoreState): Partial<DataGridStoreState> {
  // set even when it stays: a cursor that is not in the patch moves down with the last row
  if (next.page === s.page || s.activeCell === null || s.activeCell.row < s.viewIndex.length) return { activeCell: s.activeCell, selection: s.selection };
  const activeCell = { row: s.activeCell.row - s.viewIndex.length, col: s.activeCell.col };
  return { activeCell, selection: selectCellOf(next, activeCell) };
}

export function applyCellUpdatesImpl(env: WriteEnv, updates: CellUpdate[], { source, rejected, warnings, appended }: ApplyCellUpdatesOptions, keepCursor = false): void {
  const { get, set, ctx, applyRowValidation } = env;
  const s = get();
  if (sourceRefusal(s, source)) return;
  if (rejected === undefined && warnings === undefined && !appended?.length && updates.length > 0) return holdBulkWrites(env, s, updates, { slot: { run: null, generation: 0 }, source, apply: (_now, r) => get().actions.applyCellUpdates(r.writes, { source, rejected: r.rejected, warnings: r.warnings }) });
  // every cell rejected: the write is a no-op, but the consumer still gets the rejection report
  if (updates.length === 0) return rejected ? env.emitBulkRejections(source, rejected) : undefined;
  const { batch, grown, touchedRows, taken } = cellUpdatesBatch(s, updates, appended);
  const refused = taken.length > 0 ? [...(rejected ?? []), ...taken] : rejected;
  if (!batch) return taken.length > 0 ? env.emitBulkRejections(source, [...(rejected ?? []), ...taken]) : undefined;
  if (grown) ctx.rowIndexCache.invalidate();
  else ctx.rowIndexCache.rebaseUpdated(s.data, batch.nextData, s.getRowId, writtenRowsAt(s.data, s.getRowId, touchedRows));
  forgetDeferredRows(ctx);
  ctx.lastEmittedData = batch.nextData;
  if (grown) noteOwnRows(batch.nextData);
  const renames = renamesOfWrite(env, s, batch.nextData, touchedRows);
  const validated = applyRowValidation(s, clearErrorsForOps(renames.cellErrors, batch.ops), batch.nextData, grown ? rowsToValidate(withoutGapRows(s, batch.ops, touchedRows)) : batch.ops);
  const cellErrors = warnings ? mergeCellErrors(validated, warnings) : validated;
  const rect = updatedRect(s, updates);
  const turned = grown && (source === "paste" || (source === "edit" && spareRowShown(s))) ? turnedPage(s, (keepCursor ? s.activeCell : rect.activeCell)?.row ?? 0) : null;
  const page = turned !== null && !s.pageControlled ? { page: turned } : {};
  // rows grown at the spare row stay last, like a typed one
  const grownView = grown && (viewReordersRows(s) ? viewWithNewLastRows({ ...s, ...page }, batch.nextData) : rebuildRowOpView(s, batch.nextData));
  const cursor = grownView ? { ...page, ...shiftedRect(rect, "page" in page ? -s.viewIndex.length : 0, grownView.viewIndex.length) } : rect;
  const placed = keepCursor ? { ...page, ...keptCursor(s, { ...s, ...page, ...grownView }) } : cursor;
  writeThenEmit(ctx, s, { next: batch.nextData, change: { source, ops: batch.ops } }, () =>
    set(withRenames(s, renames, withChecks(s, {
      data: batch.nextData,
      cellErrors,
      ...placed,
      treeChecks: renames.state.treeChecks ?? s.treeChecks,
      ...(grownView ? { rowIdentityVersion: s.rowIdentityVersion + 1, ...grownView } : reconcileAfterWrite(s, batch.nextData, batch.ops)),
    }, (next) => dropShownChecks(next, s)))),
  );
  if (turned !== null) emitAfterWrites(ctx, ["onPageChange", () => s.onPageChange?.(turned)]);
  afterRenames(env, s, renames);
  if (refused) env.emitBulkRejections(source, refused);
}
