import { validateContextsFor, type CellValidateContext } from "../validation/validate-context";
import type { ViewCoord, CellType, DataChange, DataOp, GridBulkValidationError } from "../types";
import { getCellValue, setCellValue } from "../columns/column-helpers";
import { warnDev } from "../is-dev";
import { isStandardSchema, runValidateSync, type ValidateResult } from "../validation/validate-cell";
import { runValidateBatch, runValidateSettled, type ValidateBatchItem } from "../validation/validate-batch";
import { cellErrorKey, isColumnReadOnly } from "./compute";
import { columnRefusal, gestureRefusal } from "./write-refusal";
import { resolveColumnValidate } from "../cell-types/capabilities";
import type { GateRun } from "./gate-signal";
import { isThenable } from "./async-gate";
import { reportCallbackError, reportOnce } from "./write-ack";
import type { AnyColumnDef, CellErrorEntry, CellPatch, DataGridStoreState, InternalSyncProps, UpdateCellsSkip } from "./types";
import { dataIndexAt } from "./view-rows";
import { parentIdOf } from "./feature-slots";
import { warnerOf } from "./group-view";
import { at, fieldOf, getOrThrow } from "../lib/typed";
// file-local declaration, so the literal below typechecks in consumers without @types/node
declare const process: { env: { NODE_ENV?: string | undefined } };

/**
 * `warnings` (only on the success/noop arms) carries `validationMode: "warn"` rejections that committed
 * anyway — the store merges them into `cellErrors` AFTER the gesture's auto-clear and `validateRow`
 * verdict, so the freshest per-cell signal wins.
 */
export type CommitResult =
  | { data: readonly unknown[]; change: DataChange<unknown>; dataRowIndex: number; warnings?: readonly CellErrorEntry[] | undefined }
  | { error: string }
  | { noop: true; warnings?: readonly CellErrorEntry[] | undefined }
  | { pending: Promise<ValidateResult> };

/** Per-row accumulator: the row as edited so far, plus its per-column cell deltas (columnId -> entry). */
export type RowEdit = { row: unknown; cells: Map<string, { columnId: string; value: unknown; prev: unknown }> };

/**
 * Warns once per instance (per passed Set) for every column whose `type` resolves to nothing in
 * `registry`, the store's resolved (built-ins merged with the `cellTypes` prop) registry — a typo
 * or a `null` removal silently degrades the column to text rendering, and its edit/paste/delete
 * paths go dead (see `resolveEditTarget`). The single warn site for it; do not add a second one.
 */
export function checkUnresolvableColumnTypes(
  columns: readonly AnyColumnDef[],
  registry: Readonly<Record<string, unknown>>,
  warned: Set<string>,
): void {
  if (process.env.NODE_ENV === "production") return;
  for (const column of columns) {
    if (column.type === undefined || registry[column.type] !== undefined) continue;
    const key = `${column.id}:${column.type}`;
    if (warned.has(key)) continue;
    warned.add(key);
    warnDev(`column "${column.id}" has type "${column.type}" which resolves to nothing in the cellTypes registry (registered: ${Object.keys(registry).join(", ")}). Check the spelling, pass an add-on type in the cellTypes prop (for example cellTypes={{ multiSelect: multiSelectCellType }}), and note that a null entry removes a type; it renders as text and its edits, pastes, and deletes are dropped`);
  }
}

/** Per-grid set of the guardrail warnings already shown; a guardrail whose cause does not change across re-renders warns once per grid, not once per render. */
export type GuardrailWarnings = Set<string>;

/** `data` + `defaultData` are mutually exclusive (React value/defaultValue semantics); `data` wins. */
export function warnBothDataPropsOnce(warned: GuardrailWarnings): void {
  if (warned.has("both data props") || process.env.NODE_ENV === "production") return;
  warned.add("both data props");
  if (process.env.NODE_ENV !== "production") warnDev("both `data` and `defaultData` were provided; `data` wins (controlled) and `defaultData` is ignored");
}

/** `store` next to a sync prop is a type error for typed callers; this catches a cast/untyped one. */
export function warnExternalStoreSyncPropsOnce(warned: GuardrailWarnings): void {
  if (warned.has("external store sync props") || process.env.NODE_ENV === "production") return;
  warned.add("external store sync props");
  warnDev("<DataGridProvider store={…}> ignores the sync props next to it; pass them to useDataGridStoreProps instead");
}

/**
 * Warns once per instance (per passed Set) for every duplicated column id — the dev guardrails
 * run on every render, so without dedup a static duplicate id would warn on every render.
 */
export function checkDuplicateColumnIds(columns: readonly AnyColumnDef[], warned: Set<string>): void {
  if (process.env.NODE_ENV === "production") return;
  const seen = new Set<string>();
  for (const column of columns) {
    if (seen.has(column.id)) {
      if (warned.has(column.id)) continue;
      warned.add(column.id);
      warnDev(`duplicate column id "${column.id}"`);
    }
    seen.add(column.id);
  }
}

const MAX_COLUMN_COMPARE_DEPTH = 4;

function isPlainContainer(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null) return false;
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === Array.prototype;
}

// Functions compare by identity: a rebuilt closure can capture new state, so only a proven churn warns. Plain objects, arrays, and JSX elements compare by content up to a depth cap (a deeper difference reads as unequal, so no false warning).
function sameColumnValue(a: unknown, b: unknown, depth = 0): boolean {
  if (Object.is(a, b)) return true;
  if (depth >= MAX_COLUMN_COMPARE_DEPTH || !isPlainContainer(a) || !isPlainContainer(b)) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every((key) => sameColumnValue(a[key], b[key], depth + 1));
}

function columnsStructurallyEqual(a: readonly AnyColumnDef[], b: readonly AnyColumnDef[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = at(a, i);
    const y = at(b, i);
    const keys = Object.keys(x);
    if (keys.length !== Object.keys(y).length) return false;
    for (const key of keys) if (!sameColumnValue(fieldOf(x, key), fieldOf(y, key))) return false;
  }
  return true;
}

/**
 * Dev-only guardrails for the recompute-slice props (the `_syncProps` inputs): missing getRowId,
 * the data/defaultData combo, unstable columns/data identity across renders. The config-slice
 * identity warnings (overlayPlugins, rowBands) live in the provider's config-phase effect.
 */
export function checkDevGuardrails(
  props: InternalSyncProps,
  prevColumns: readonly AnyColumnDef[] | undefined,
  prevData: readonly unknown[] | undefined,
  warned: GuardrailWarnings = new Set(),
): void {
  if (process.env.NODE_ENV === "production") return;

  if (props.data !== undefined && props.defaultData !== undefined) {
    warnBothDataPropsOnce(warned);
  }

  if (props.data === undefined) {
    const seeded = (props.defaultData?.length ?? 0) > 0;
    if (!warned.has("seed:empty") && !warned.has("seed:filled")) warned.add(seeded ? "seed:filled" : "seed:empty");
    else if (seeded && warned.has("seed:empty") && !warned.has("seed:late")) {
      warned.add("seed:late");
      warnDev("defaultData seeds the grid once and ignores later changes, so these rows do not show; pass them in `data` with `onDataChange`, or remount the grid with a new `key`");
    }
  }

  if (!warned.has("columns identity") && prevColumns !== undefined && prevColumns !== props.columns && columnsStructurallyEqual(prevColumns, props.columns)) {
    warned.add("columns identity");
    warnDev(
      "columns array identity changed since the last render; pass a stable reference (e.g. useMemo) or every row re-renders",
    );
  }
  // Controlled mode only: in uncontrolled mode props.data is undefined (data lives in the store),
  // and the store's own array legitimately gets a new reference on every mutation — not a bug.
  if (!warned.has("data identity") && props.data !== undefined && prevData !== undefined && prevData !== props.data && prevData.length === props.data.length) {
    // Only identity churn with zero row changes is the anti-pattern (array rebuilt per render);
    // a legitimate immutable edit swaps ≥1 row reference — the early exit keeps this cheap for it.
    const data = props.data;
    let anyRowChanged = false;
    for (let i = 0; i < prevData.length; i++) {
      if (prevData[i] !== data[i]) {
        anyRowChanged = true;
        break;
      }
    }
    if (!anyRowChanged) {
      warned.add("data identity");
      warnDev("data array identity changed with no row changes; pass a stable reference (rebuilding it every render defeats row memoization)");
    }
  }
}

/** Flags for the cells of `update` and `insert` operations that a `validationMode: "warn"` column's sync validator rejects: one validator call per such cell, with one validate context per column for the whole change over `nextData`. */
export function warnFlagsForOps(s: DataGridStoreState, ops: readonly DataOp<unknown>[], nextData: readonly unknown[]): CellErrorEntry[] {
  const flags: CellErrorEntry[] = [];
  const warnColumns = s.columns.filter((column) => column.validationMode === "warn");
  if (warnColumns.length === 0) return flags;
  const byId = new Map(warnColumns.map((column) => [column.id, column] as const));
  const cells: { rowId: string; column: AnyColumnDef; columnId: string; row: unknown; value: unknown }[] = [];
  for (const op of ops) {
    if (op.type === "insert") {
      for (const column of warnColumns) cells.push({ rowId: op.rowId, column, columnId: column.id, row: op.row, value: getCellValue(op.row, column) });
    } else if (op.type === "update" && op.cells) {
      for (const cell of op.cells) {
        const column = byId.get(cell.columnId);
        if (column) cells.push({ rowId: op.rowId, column, columnId: column.id, row: op.row, value: cell.value });
      }
    }
  }
  const contexts = validateContextsFor(nextData, s.columns, cells);
  for (const { rowId, column, row, value } of cells) {
    const result = runValidateSync(resolveColumnValidate(column, s.cellTypes[column.type ?? "text"], s.labels), value, row, contexts.get(column.id));
    if ("error" in result && !result.thrown) flags.push({ rowId, columnId: column.id, message: result.error });
  }
  return flags;
}

/**
 * Whether a write gives the row at `dataRowIndex` the id `rowId` that another row holds, or that `claimed` gave another
 * row of the batch, as `replaceRowIds` refuses; a new id the row may take goes into `claimed`.
 */
function takesHeldRowId(s: DataGridStoreState, rowId: string, priorId: string, dataRowIndex: number, claimed: Map<string, number>, freed?: ReadonlySet<string>): boolean {
  if (rowId === priorId) return false;
  // resolved only on an id change, so a write that keeps the id leaves a cold index cold
  const holder = (freed?.has(rowId) ? undefined : s.dataWrite.rowIndexCache.resolve(s.data, s.getRowId).get(rowId)) ?? claimed.get(rowId);
  if (holder !== undefined && holder !== dataRowIndex) return true;
  claimed.set(rowId, dataRowIndex);
  return false;
}

/** An update of a change that gives its row a new id: its `ops` index, the old and the new id, and the data index of the row. */
export type IdChange = { opIndex: number; oldId: string; newId: string; index: number };

/** The updates of `ops` that give a row of `s.data` a new id; reads one id per update, and the row id map only once an id changes. */
export function idChangesOf(s: DataGridStoreState, ops: readonly DataOp<unknown>[]): IdChange[] {
  const changes: IdChange[] = [];
  const warm = s.dataWrite.rowIndexCache.peek(s.data);
  let indexById: ReadonlyMap<string, number> | null = null;
  ops.forEach((op, opIndex) => {
    if (op.type !== "update" || s.getRowId(op.row, warm?.get(op.rowId) ?? 0) === op.rowId) return;
    indexById ??= s.dataWrite.rowIndexCache.resolve(s.data, s.getRowId);
    const index = indexById.get(op.rowId);
    if (index === undefined) return;
    const newId = s.getRowId(op.row, index);
    if (newId !== op.rowId) changes.push({ opIndex, oldId: op.rowId, newId, index });
  });
  return changes;
}

/**
 * The `ops` index and the new id of each update in `ops` that would give its row an id that another row holds, that an
 * insert of `ops` adds, or that an earlier update of `ops` took; an id that a delete of `ops` frees is free.
 * `commitChange` drops such an update.
 */
export function takenIdUpdates(s: DataGridStoreState, ops: readonly DataOp<unknown>[], changes: readonly IdChange[] = idChangesOf(s, ops)): Map<number, string> {
  const taken = new Map<number, string>();
  if (changes.length === 0) return taken;
  const claimed = new Map(ops.flatMap((op): [string, number][] => (op.type === "insert" ? [[op.rowId, -1]] : [])));
  const freed = new Set(ops.flatMap((op) => (op.type === "delete" ? [op.rowId] : [])));
  for (const { opIndex, oldId, newId, index } of changes) if (takesHeldRowId(s, newId, oldId, index, claimed, freed)) taken.set(opIndex, newId);
  return taken;
}

/**
 * The finished edit of the row at `dataRowIndex`, whose id was `priorId`: the cells that give the row an id another row
 * holds go to `refuse`, as `replaceRowIds` refuses them. Those are the cells whose write alone changes the id, or every
 * cell when only their mix does. Reads the new id once; `null` when no cell is left.
 */
function finishRowEdit(s: DataGridStoreState, dataRowIndex: number, priorId: string, edit: RowEdit, columns: ReadonlyMap<string, AnyColumnDef>, claimed: Map<string, number>, refuse: (cell: { columnId: string; value: unknown }) => void): (RowEdit & { rowId: string }) | null {
  const rowId = s.getRowId(edit.row, dataRowIndex);
  if (!takesHeldRowId(s, rowId, priorId, dataRowIndex, claimed)) return { ...edit, rowId };
  const base = s.data[dataRowIndex];
  const cells = [...edit.cells.values()];
  const write = (row: unknown, cell: { columnId: string; value: unknown }) => setCellValue<unknown, AnyColumnDef>(row, getOrThrow(columns, cell.columnId), cell.value);
  const idCells = cells.filter((cell) => s.getRowId(write(base, cell), dataRowIndex) !== priorId);
  const refused = idCells.length > 0 && idCells.length < cells.length ? idCells : cells;
  for (const cell of refused) refuse(cell);
  const kept = cells.filter((cell) => !refused.includes(cell));
  const row = kept.reduce(write, base);
  if (kept.length === 0 || s.getRowId(row, dataRowIndex) !== priorId) {
    for (const cell of kept) refuse(cell);
    return null;
  }
  return { row, rowId: priorId, cells: new Map(kept.map((cell) => [cell.columnId, cell])) };
}

/**
 * Shared value-write path for both `commitEditing` (editing session) and `commitCellValue` (direct
 * write, e.g. checkbox toggle). It runs `validate` unless `verdict` carries an answer already
 * awaited for `value`; a schema that answers with a promise returns `pending`, and the caller
 * calls again with the settled verdict.
 *
 * `validationMode: "warn"` columns commit a rejected value (raw — a rejection carries no transformed
 * value) and report it in `warnings` so the store can flag the cell in `cellErrors`; a validator
 * that threw or rejected blocks there too.
 */
export function computeCommit(s: DataGridStoreState, coord: ViewCoord, value: unknown, verdict?: ValidateResult): CommitResult {
  const target = resolveEditTarget(s, coord);
  if (!target) return { noop: true };
  const { column, dataRowIndex, row, cellType } = target;
  if (isColumnReadOnly(column, row, s)) return { noop: true };
  const validate = resolveColumnValidate(column, cellType, s.labels);
  const validated = verdict ?? runValidateSettled({ validate, value, row, ctx: typeof validate === "function" ? validateContextsFor(s.data, s.columns, [{ columnId: column.id, row, value }]).get(column.id) : undefined });
  if (validated instanceof Promise) return { pending: validated };
  let nextValue: unknown;
  let warning: string | undefined;
  if ("error" in validated) {
    if (column.validationMode !== "warn" || validated.thrown) return { error: validated.error };
    nextValue = value;
    warning = validated.error;
  } else {
    nextValue = validated.value;
  }
  const prevValue = getCellValue(row, column);
  if (sameCellValue(s.cellTypes, column, prevValue, nextValue, cellType)) {
    // re-committing the SAME invalid value is a deliberate keep: the flag (re)lands
    return warning === undefined
      ? { noop: true }
      : { noop: true, warnings: [{ rowId: s.getRowId(row, dataRowIndex), columnId: column.id, message: warning }] };
  }

  const nextRow = setCellValue(row, column, nextValue);
  const rowId = s.getRowId(nextRow, dataRowIndex);
  if (takesHeldRowId(s, rowId, s.getRowId(row, dataRowIndex), dataRowIndex, new Map())) return { error: s.labels.grid.rowIdTaken };
  const nextData = s.data.slice();
  nextData[dataRowIndex] = nextRow;
  const change: DataChange<unknown> = {
    source: "edit",
    ops: [
      {
        type: "update",
        rowId,
        row: nextRow,
        prev: row,
        cells: [{ columnId: column.id, value: nextValue, prev: prevValue }],
      },
    ],
  };
  return warning === undefined
    ? { data: nextData, change, dataRowIndex }
    : { data: nextData, change, dataRowIndex, warnings: [{ rowId, columnId: column.id, message: warning }] };
}

/** Whether a write of `next` over `prev` changes nothing: `Object.is`, else the cell type's `isEqual`; `resolved` is the column's cell type when the caller has it. */
function sameCellValue(cellTypes: DataGridStoreState["cellTypes"], column: AnyColumnDef, prev: unknown, next: unknown, resolved?: CellType): boolean {
  if (Object.is(prev, next)) return true;
  // looked up after Object.is: a 200k no-op batch pays no registry read per write
  const cellType: CellType | undefined = resolved ?? cellTypes[column.type ?? "text"];
  if (!cellType?.isEqual) return false;
  // a throw counts as a change, so the write is never dropped
  try {
    return cellType.isEqual(prev, next, column.options) === true;
  } catch (error) {
    reportOnce(cellType.isEqual, "isEqual", error);
    return false;
  }
}

/** Looks up the column, data row, and cell type at a view coord; null when any part is unresolvable. */
export function resolveEditTarget(
  s: DataGridStoreState,
  coord: ViewCoord,
): { column: AnyColumnDef; dataRowIndex: number; row: unknown; cellType: CellType } | null {
  const column = s.visibleColumns[coord.col];
  if (!column) return null;
  const dataRowIndex = dataIndexAt(s, coord.row);
  if (dataRowIndex === undefined) return null;
  const row = s.data[dataRowIndex];
  if (row === undefined) return null;
  const cellType = s.cellTypes[column.type ?? "text"];
  if (!cellType) return null;
  return { column, dataRowIndex, row, cellType };
}

/** The edit target at `coord` when an edit or an activation can start there: the grid is writable, and so is the column. */
export function writableEditTarget(s: DataGridStoreState, coord: ViewCoord): ReturnType<typeof resolveEditTarget> {
  if (gestureRefusal(s)) return null;
  const target = resolveEditTarget(s, coord);
  return target && !columnRefusal(s, target.column, target.row, "edit") ? target : null;
}

/**
 * Applies `writes` (view-row + column-id + already-resolved value) against `s`, deduping multiple
 * writes to the same row/column (last one wins), skipping readOnly cells, unresolvable rows/columns,
 * and no-op values (`sameCellValue` against the current value). Shared by `deleteSelection` and
 * `applyCellUpdates` so both funnel through one row-edit accumulation + operation-building path.
 * A write that gives its row an id another row holds goes to `rejected` with `labels.grid.rowIdTaken`.
 */
export function computeRowEditsBatch(
  s: DataGridStoreState,
  writes: { viewRowIndex: number; columnId: string; value: unknown }[],
  rejected: GridBulkValidationError[] = [],
): { nextData: readonly unknown[]; ops: DataOp<unknown>[]; touchedRows: number[] } | null {
  const rowEdits = new Map<number, RowEdit>();
  const columnById = new Map(s.visibleColumns.map((column) => [column.id, column] as const));
  const viewRows = new Map<number, number>();

  for (const write of writes) {
    const dataRowIndex = dataIndexAt(s, write.viewRowIndex);
    if (dataRowIndex === undefined) continue;
    const column = columnById.get(write.columnId);
    if (!column) continue;

    const entry = rowEdits.get(dataRowIndex);
    const baseRow = entry?.row ?? s.data[dataRowIndex];
    if (baseRow === undefined) continue;
    if (isColumnReadOnly(column, baseRow, s)) continue;

    // explicit TData=unknown: baseRow's `undefined`-narrowed type ({} | null) would otherwise drive
    // inference instead of column's own already-unknown TData, tripping ColumnDef<unknown>'s setValue.
    const prevValue = getCellValue<unknown, typeof column>(baseRow, column);
    if (sameCellValue(s.cellTypes, column, prevValue, write.value)) continue;

    const row = setCellValue<unknown, typeof column>(baseRow, column, write.value);
    const cells = entry?.cells ?? new Map<string, { columnId: string; value: unknown; prev: unknown }>();
    // last write to this row/column wins; `prev` stays the value before ANY write in this batch.
    const earlier = cells.get(column.id);
    const existingPrev = earlier ? earlier.prev : prevValue;
    cells.set(column.id, { columnId: column.id, value: write.value, prev: existingPrev });
    rowEdits.set(dataRowIndex, { row, cells });
    viewRows.set(dataRowIndex, write.viewRowIndex);
  }

  if (rowEdits.size === 0) return null;

  const nextData = s.data.slice();
  const ops: DataOp<unknown>[] = [];
  const touchedRows: number[] = [];
  const claimed = new Map<string, number>();
  for (const [dataRowIndex, edit] of rowEdits) {
    const priorId = s.getRowId(s.data[dataRowIndex], dataRowIndex);
    const finished = finishRowEdit(s, dataRowIndex, priorId, edit, columnById, claimed, ({ columnId, value }) =>
      rejected.push({ rowId: priorId, columnId, viewRowIndex: viewRows.get(dataRowIndex) ?? -1, value, message: s.labels.grid.rowIdTaken }),
    );
    if (!finished) continue;
    const { row, rowId, cells } = finished;
    const prevRow = s.data[dataRowIndex];
    touchedRows.push(dataRowIndex);
    nextData[dataRowIndex] = row;
    ops.push({
      type: "update",
      rowId,
      row,
      prev: prevRow,
      cells: Array.from(cells.values()),
    });
  }
  return ops.length === 0 ? null : { nextData, ops, touchedRows };
}

/**
 * Applies row-id-based {@link CellPatch}es against `s` — the direct-update path's counterpart to
 * {@link computeRowEditsBatch}. Differences, all deliberate: rows are addressed by STABLE ROW ID
 * through the caller-supplied `rowIndex` map (never a view index, so a patch survives an active
 * sort), and every column is resolvable, not only visible ones (a streaming producer must be able
 * to write a column the user has hidden). Unknown rows, unknown columns, unloaded rows (`"hole"`),
 * read-only cells, no-op writes (`sameCellValue`), and writes that give a row an id another row holds are dropped. Under `source: "stream"` only a
 * column with no `accessorKey` and no `setValue` counts as read-only, and a row whose save is in
 * flight is held with reason `"saving"`. Duplicate patches to one cell dedupe last-write-wins with `prev` held
 * at the pre-batch value.
 *
 * `skipValidation` bypasses the per-column `validate` a 200-cell tick would otherwise re-run for a
 * producer that already validated; otherwise a cell whose value fails validation is skipped,
 * matching {@link computeRowEditsBatch}'s bulk contract (a stream has no UI surface to reject a
 * batch on and must never drop a whole batch for one bad value). Every skipped patch is named in
 * the returned `skipped` list for the action's verdict, and every rejected value in `rejected`
 * with its validator's message.
 */
export function computeCellPatchBatch(
  s: DataGridStoreState,
  patches: readonly CellPatch[],
  rowIndex: ReadonlyMap<string, number>,
  skipValidation: boolean,
  source: DataChange<unknown>["source"] = "stream",
): {
  nextData: readonly unknown[] | null;
  ops: DataOp<unknown>[];
  touchedRows: number[];
  skipped: UpdateCellsSkip[];
  rejected: PatchRejection[];
  warnings: CellErrorEntry[];
  /** The new id of each row the batch renamed, by its old id; `null` when no id changed. */
  renamed: ReadonlyMap<string, string> | null;
} {
  const columnsById = new Map(s.columns.map((c) => [c.id, c] as const));
  const priorIds = new Map<number, string>();
  const rowEdits = new Map<number, RowEdit>();
  const skipped: UpdateCellsSkip[] = [];
  const rejected: PatchRejection[] = [];
  const warnings = new Map<string, CellErrorEntry>();
  let contexts: Map<string, CellValidateContext> | null = null;
  const contextOf = (columnId: string) =>
    (contexts ??= validateContextsFor(s.data, s.columns, patches.flatMap((p) => {
        const row = s.data[rowIndex.get(p.rowId) ?? -1];
        return row === undefined ? [] : [{ columnId: p.columnId, row, value: p.value }];
      }))).get(columnId);

  for (let patchIndex = 0; patchIndex < patches.length; patchIndex++) {
    const patch = at(patches, patchIndex);
    const dataRowIndex = rowIndex.get(patch.rowId);
    if (dataRowIndex === undefined) {
      skipped.push({ patchIndex, reason: "unknown-row" });
      continue;
    }
    const column = columnsById.get(patch.columnId);
    if (!column) {
      skipped.push({ patchIndex, reason: "unknown-column" });
      continue;
    }

    const entry = rowEdits.get(dataRowIndex);
    const baseRow = entry?.row ?? s.data[dataRowIndex];
    if (baseRow === undefined) {
      skipped.push({ patchIndex, reason: "hole" });
      continue;
    }
    const columnRefused = columnRefusal(s, column, baseRow, source);
    if (columnRefused) {
      skipped.push({ patchIndex, reason: columnRefused });
      continue;
    }
    if (source === "stream" && s.saveStatus.get(patch.rowId) === "saving") {
      skipped.push({ patchIndex, reason: "saving" });
      continue;
    }

    let value = patch.value;
    let warning: string | undefined;
    if (!skipValidation) {
      const validate = resolveColumnValidate(column, s.cellTypes[column.type ?? "text"], s.labels);
      // The pre-write row, as in a paste: validateMany keys its answers by the rows of ctx.batch.
      const validated = runValidateSync(validate, value, s.data[dataRowIndex], typeof validate === "function" ? contextOf(column.id) : undefined);
      if ("error" in validated) {
        if (column.validationMode !== "warn" || validated.thrown) {
          skipped.push({ patchIndex, reason: "invalid" });
          rejected.push({ patchIndex, message: validated.error });
          continue;
        }
        warning = validated.error;
      } else value = validated.value;
    }

    const prevValue = getCellValue<unknown, typeof column>(baseRow, column);
    if (sameCellValue(s.cellTypes, column, prevValue, value)) {
      skipped.push({ patchIndex, reason: "no-op" });
      continue;
    }
    const row = setCellValue<unknown, typeof column>(baseRow, column, value);
    const warningKey = cellErrorKey(patch.rowId, column.id);
    if (warning === undefined) warnings.delete(warningKey);
    else warnings.set(warningKey, { rowId: patch.rowId, columnId: column.id, message: warning });

    const cells = entry?.cells ?? new Map<string, { columnId: string; value: unknown; prev: unknown }>();
    const earlier = cells.get(column.id);
    const existingPrev = earlier ? earlier.prev : prevValue;
    cells.set(column.id, { columnId: column.id, value, prev: existingPrev });
    rowEdits.set(dataRowIndex, { row, cells });
    priorIds.set(dataRowIndex, patch.rowId);
  }

  if (rowEdits.size === 0) return { nextData: null, ops: [], touchedRows: [], skipped, rejected, warnings: Array.from(warnings.values()), renamed: null };
  const nextData = s.data.slice();
  const ops: DataOp<unknown>[] = [];
  // The data indices whose values actually changed — the incremental view-index path's input.
  const touchedRows: number[] = [];
  const claimed = new Map<string, number>();
  let renamed: Map<string, string> | null = null;
  let refusals = false;
  for (const [dataRowIndex, edit] of rowEdits) {
    const priorId = getOrThrow(priorIds, dataRowIndex);
    const finished = finishRowEdit(s, dataRowIndex, priorId, edit, columnsById, claimed, ({ columnId }) => {
      refusals = true;
      warnings.delete(cellErrorKey(priorId, columnId));
      // the refused cell's patches, also the ones a later patch to the cell replaced; a scan only on this rare path
      patches.forEach((p, patchIndex) => p.rowId === priorId && p.columnId === columnId && !skipped.some((skip) => skip.patchIndex === patchIndex) && skipped.push({ patchIndex, reason: "id-taken" }));
    });
    if (!finished) continue;
    const { row, rowId, cells } = finished;
    if (rowId !== priorId) {
      (renamed ??= new Map()).set(priorId, rowId);
      for (const columnId of cells.keys()) {
        const warning = warnings.get(cellErrorKey(priorId, columnId));
        if (!warning) continue;
        warnings.delete(cellErrorKey(priorId, columnId));
        warnings.set(cellErrorKey(rowId, columnId), { ...warning, rowId });
      }
    }
    const prevRow = s.data[dataRowIndex];
    nextData[dataRowIndex] = row;
    touchedRows.push(dataRowIndex);
    ops.push({
      type: "update",
      rowId,
      row,
      prev: prevRow,
      cells: Array.from(cells.values()),
    });
  }
  if (refusals) skipped.sort((a, b) => a.patchIndex - b.patchIndex);
  const flagged = Array.from(warnings.values());
  return { nextData: ops.length === 0 ? null : nextData, ops, touchedRows, skipped, rejected, warnings: flagged, renamed };
}

/**
 * Whether any column `patches` writes carries a Standard Schema, the only `validate` form that can
 * be async. A purely structural test — it never CALLS a validator, so the ordinary streaming tick
 * (no validators, or the function form) pays one map lookup per patch and nothing else, and
 * `computeCellPatchBatch` still runs every validator exactly once, inline, as it always has.
 */
export function patchesNeedAsyncCheck(s: DataGridStoreState, patches: readonly CellPatch[]): boolean {
  const columnsById = new Map(s.columns.map((c) => [c.id, c] as const));
  for (const patch of patches) {
    const column = columnsById.get(patch.columnId);
    if (!column) continue;
    if (isStandardSchema(resolveColumnValidate(column, s.cellTypes[column.type ?? "text"], s.labels))) return true;
  }
  return false;
}

/**
 * Validates `patches` for {@link DataGridActions.updateCells} ahead of the apply, so what reaches
 * {@link computeCellPatchBatch} carries only accepted, already-transformed values and runs with
 * validation off. There is still exactly ONE apply path — this only decides what enters it, and it
 * runs at all only when {@link patchesNeedAsyncCheck} says a schema is in play.
 *
 * Failing cells are dropped from the apply and reported by index, so one bad value never loses the
 * whole batch and the caller still learns which of its patches were rejected.
 */
export function prevalidatePatches(
  s: DataGridStoreState,
  patches: readonly CellPatch[],
  rowIndex: ReadonlyMap<string, number>,
): PrevalidatedPatches | Promise<PrevalidatedPatches> {
  const columnsById = new Map(s.columns.map((c) => [c.id, c] as const));
  const warnByPatch: boolean[] = [];
  const items: ValidateBatchItem[] = patches.map((patch) => {
    const dataRowIndex = rowIndex.get(patch.rowId);
    const column = columnsById.get(patch.columnId);
    warnByPatch.push(column?.validationMode === "warn");
    return {
      validate: column ? resolveColumnValidate(column, s.cellTypes[column.type ?? "text"], s.labels) : undefined,
      value: patch.value,
      row: dataRowIndex === undefined ? undefined : s.data[dataRowIndex],
    };
  });

  const contexts = validateContextsFor(s.data, s.columns, patches.flatMap((patch, i) => (at(items, i).row === undefined ? [] : [{ columnId: patch.columnId, row: at(items, i).row, value: patch.value }])));
  for (let i = 0; i < items.length; i++) at(items, i).ctx = contexts.get(at(patches, i).columnId);
  const results = runValidateBatch(items);
  if (results instanceof Promise) return results.then((resolved) => keepAccepted(patches, resolved, warnByPatch));
  return keepAccepted(patches, results, warnByPatch);
}

/** A patch the column's validator refused: its index in the caller's array and the validator's message. */
export type PatchRejection = { patchIndex: number; message: string };

/** Accepted patches with their index in the caller's array, and the rejected ones. */
export type PrevalidatedPatches = { accepted: CellPatch[]; acceptedIndexes: number[]; rejected: PatchRejection[]; warnings: CellErrorEntry[] };

function keepAccepted(patches: readonly CellPatch[], results: readonly ValidateResult[], warnByPatch: readonly boolean[]): PrevalidatedPatches {
  const out: PrevalidatedPatches = { accepted: [], acceptedIndexes: [], rejected: [], warnings: [] };
  const warned = new Map<string, CellErrorEntry>();
  for (let i = 0; i < patches.length; i++) {
    const result = results[i];
    const cellKey = cellErrorKey(at(patches, i).rowId, at(patches, i).columnId);
    if (result && "error" in result && warnByPatch[i] && !result.thrown) {
      warned.set(cellKey, { rowId: at(patches, i).rowId, columnId: at(patches, i).columnId, message: result.error });
      out.accepted.push(at(patches, i));
      out.acceptedIndexes.push(i);
      continue;
    }
    if (result && !("error" in result)) warned.delete(cellKey);
    if (!result || "error" in result) {
      out.rejected.push({ patchIndex: i, message: result?.error ?? "" });
      continue;
    }
    out.accepted.push({ ...at(patches, i), value: result.value });
    out.acceptedIndexes.push(i);
  }
  out.warnings = Array.from(warned.values());
  return out;
}

/** Builds a multi-row insert batch: `rows` spliced into `s.data` at `dataRowIndex`, plus one row-id-based insert operation per row (`index` is the row's final slot, `dataRowIndex + i`, ascending). */
export function computeInsertRowsBatch(
  s: DataGridStoreState,
  dataRowIndex: number,
  rows: readonly unknown[],
): { nextData: readonly unknown[]; ops: DataOp<unknown>[] } {
  const nextData = s.data.slice(0, dataRowIndex).concat(rows, s.data.slice(dataRowIndex));
  const ops: DataOp<unknown>[] = [];
  for (let i = 0; i < rows.length; i++) {
    const row = at(rows, i);
    ops.push({ type: "insert", rowId: s.getRowId(row, dataRowIndex + i), row, index: dataRowIndex + i });
  }
  return { nextData, ops };
}

/** `s` with `rows` after its last row, in the data and in an unordered view (no sort, filter, group, or page). */
export function withAppendedRows(s: DataGridStoreState, rows: readonly unknown[]): DataGridStoreState {
  const first = s.data.length;
  return { ...s, data: s.data.concat(rows), viewIndex: s.viewIndex.concat(rows.map((_, i) => first + i)) };
}

/** The batch of `base` (see {@link withAppendedRows}) with the appended rows as insert `ops` that carry their final values, ahead of the updates to the rows before them. */
export function foldAppendedRows(base: DataGridStoreState, count: number, batch: { nextData: readonly unknown[]; ops: DataOp<unknown>[] } | null): { nextData: readonly unknown[]; ops: DataOp<unknown>[] } {
  const nextData = batch?.nextData ?? base.data;
  const first = base.data.length - count;
  const inserts: DataOp<unknown>[] = [];
  for (let i = first; i < base.data.length; i++) inserts.push({ type: "insert", rowId: base.getRowId(nextData[i], i), row: nextData[i], index: i });
  const added = new Set(inserts.map((op) => op.rowId));
  return { nextData, ops: inserts.concat((batch?.ops ?? []).filter((op) => !added.has(op.rowId))) };
}

/** Appends `source[index]`; a hole of a sparse (lazy) array stays a hole. */
function appendSlot(target: unknown[], source: readonly unknown[], index: number): void {
  if (source[index] !== undefined || index in source) target.push(source[index]);
  else target.length++;
}

/** Builds a multi-row delete batch: `dataRowIndexes` (deduped) removed from `s.data` in one pass, plus their row-id-based delete operations in ascending row order. */
export function computeDeleteBatch(
  s: DataGridStoreState,
  dataRowIndexes: readonly number[],
): { nextData: readonly unknown[]; ops: DataOp<unknown>[] } | null {
  const removed = new Set(dataRowIndexes);
  if (removed.size === 0) return null;
  const uniqueAscending = Array.from(removed).sort((a, b) => a - b);

  const ops: DataOp<unknown>[] = [];
  for (const index of uniqueAscending) {
    const row = s.data[index];
    if (row === undefined) continue;
    ops.push({ type: "delete", rowId: s.getRowId(row, index), row, index });
  }

  const nextData: unknown[] = [];
  for (let index = 0; index < s.data.length; index++) if (!removed.has(index)) appendSlot(nextData, s.data, index);
  return { nextData, ops };
}

/** Ends a row factory that threw like one that rejected: aborts `run`, drops the rejections of the results it already started, and reports the error. */
function factoryThrew(run: GateRun, started: Iterable<unknown>, error: unknown, report: (error: unknown) => void): void {
  run.cancel();
  for (const result of started) if (isThenable(result)) void Promise.resolve(result).then(undefined, () => {});
  report(error);
}

/** Calls `createRow` for `count` rows from `dataRowIndex`; `null` after a throw, which ends like a rejection. */
export function startCreatedRows(createRow: NonNullable<DataGridStoreState["createRow"]>, dataRowIndex: number, count: number, gate: Parameters<NonNullable<DataGridStoreState["createRow"]>>[1], run: GateRun): unknown[] | null {
  const rows: unknown[] = [];
  try {
    for (let i = 0; i < count; i++) rows.push(createRow(dataRowIndex + i, gate));
    return rows;
  } catch (error) {
    factoryThrew(run, rows, error, (thrown) => reportCallbackError("createRow threw, so the insert is cancelled:", thrown));
    return null;
  }
}

/**
 * Calls `duplicateRow` once per source row (descending, like {@link computeDuplicateBatch}) and keys
 * each result, a copy or a promise of one, by its source data index. `null` when nothing resolves, `"threw"` after a throw, which ends like a rejection.
 */
export function startDuplicateCopies(s: DataGridStoreState, dataRowIndexes: readonly number[], run: GateRun): Map<number, unknown> | null | "threw" {
  const duplicateRow = s.duplicateRow;
  const uniqueAscending = Array.from(new Set(dataRowIndexes)).sort((a, b) => a - b);
  if (!duplicateRow || uniqueAscending.length === 0) return null;
  const copies = new Map<number, unknown>();
  const { getParentId, getRowId } = s;
  const sourceById = new Map(getParentId ? uniqueAscending.flatMap((i) => (s.data[i] === undefined ? [] : [[getRowId(s.data[i], i), i] as const])) : []);
  const positionOf = new Map(uniqueAscending.map((sourceIndex, i) => [sourceIndex, i] as const));
  const callCopy = (i: number, sourceIndex: number, parentCopyId: string | null | undefined): unknown => {
    const sourceRow = at(s.data, sourceIndex);
    const copy = duplicateRow(sourceRow, sourceIndex + 1 + i, getParentId ? { signal: run.signal, parentId: parentCopyId } : { signal: run.signal });
    if (process.env.NODE_ENV === "production" || !getParentId) return copy;
    const check = (row: unknown) => {
      if (row !== undefined && (parentIdOf(getParentId, row, sourceIndex, s) || null) !== (parentCopyId || null)) warnerOf(s.dataWrite)("duplicate parent", "duplicateRow returned a copy whose parent id differs from ctx.parentId, so the copy lands under another parent; give the copy the parent id ctx.parentId names");
      return row;
    };
    return isThenable(copy) ? Promise.resolve(copy).then(check) : check(copy);
  };
  // In a tree a copy runs after the copy of its parent, so ctx.parentId names the parent's copy; an async parent copy holds its children. Iterative: a deep chain must not overflow the stack.
  const copyOf = (start: number): void => {
    const chain: { sourceIndex: number; parentId: string | null | undefined; parentSource: number | undefined }[] = [];
    const seen = new Set<number>();
    for (let current: number | undefined = start; current !== undefined && !copies.has(current) && !seen.has(current); ) {
      seen.add(current);
      const parentId: string | null | undefined = getParentId ? parentIdOf(getParentId, at(s.data, current), current, s) || null : undefined;
      const parentSource: number | undefined = parentId == null ? undefined : sourceById.get(parentId);
      chain.push({ sourceIndex: current, parentId, parentSource });
      current = parentSource;
    }
    for (let k = chain.length - 1; k >= 0; k--) {
      const { sourceIndex, parentId, parentSource } = at(chain, k);
      const i = getOrThrow(positionOf, sourceIndex);
      if (parentSource === undefined || !copies.has(parentSource)) {
        copies.set(sourceIndex, callCopy(i, sourceIndex, parentId));
        continue;
      }
      const parentCopy = copies.get(parentSource);
      const idOf = (row: unknown) => getRowId(row, parentSource + 1);
      copies.set(sourceIndex, isThenable(parentCopy) ? Promise.resolve(parentCopy).then((row) => (run.signal.aborted ? Promise.reject(run.signal.reason) : callCopy(i, sourceIndex, idOf(row)))) : callCopy(i, sourceIndex, idOf(parentCopy)));
    }
  };
  for (let i = uniqueAscending.length - 1; i >= 0; i--) {
    const sourceIndex = at(uniqueAscending, i);
    if (s.data[sourceIndex] === undefined) continue;
    try {
      copyOf(sourceIndex);
    } catch (error) {
      factoryThrew(run, copies.values(), error, (thrown) => reportCallbackError("duplicateRow threw, so the duplicate is cancelled:", thrown));
      return "threw";
    }
  }
  return copies.size > 0 ? copies : null;
}

/**
 * Builds a multi-row duplicate batch in one pass: each of `dataRowIndexes` (deduped) gets its copy from
 * `copies` right after its source row; operations are in ascending source order for a stable,
 * predictable row-id-based batch. Caller (`duplicateRows`) guarantees
  * `duplicateRow` is present — a shallow-spread fallback would keep the source's `getRowId()`,
  * colliding two sibling rows' React key.
 */
export function computeDuplicateBatch(
  s: DataGridStoreState,
  dataRowIndexes: readonly number[],
  copies: ReadonlyMap<number, unknown>,
): { nextData: readonly unknown[]; ops: DataOp<unknown>[] } | null {
  const duplicateRow = s.duplicateRow;
  if (!duplicateRow) return null;
  const uniqueAscending = Array.from(new Set(dataRowIndexes)).sort((a, b) => a - b);
  if (uniqueAscending.length === 0) return null;

  const landing = uniqueAscending.filter((index) => s.data[index] !== undefined && copies.get(index) !== undefined);
  const nextData: unknown[] = [];
  for (let index = 0, next = 0; index < s.data.length; index++) {
    appendSlot(nextData, s.data, index);
    if (landing[next] === index) nextData.push(copies.get(at(landing, next++)));
  }
  // Each copy lands after its source, shifted by the copies of the sources above it.
  const ops = landing.map<DataOp<unknown>>((sourceIndex, i) => {
    const copy = copies.get(sourceIndex);
    const index = sourceIndex + 1 + i;
    return { type: "insert", rowId: s.getRowId(copy, index), row: copy, index };
  });
  return { nextData, ops };
}
