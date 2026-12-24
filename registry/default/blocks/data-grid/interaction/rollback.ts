import type { DataChange } from "../types";
import { getCellValue, setCellValue, type AccessorLike } from "../columns/column-helpers";
import { firstIndexOfIds, invertChange } from "./history";
import { at as itemAt, fieldOf, isRecord } from "../lib/typed";
import { warnDevOnce } from "../is-dev";
// file-local declaration, so the literal below typechecks in consumers without @types/node
declare const process: { env: { NODE_ENV?: string | undefined } };

/**
 * Writes several cells of one row with one copy of the row. App code that saw the copy (`accessorFn`, `setValue`)
 * can cache by row identity, so the next write after such a call copies again.
 */
function rowWriter<TData>(start: TData) {
  let row = start;
  let own: Record<string, unknown> | null = null;
  return {
    row: () => row,
    read(column: AccessorLike<TData>): unknown {
      if (column.accessorFn) own = null;
      return getCellValue(row, column);
    },
    write(column: AccessorLike<TData>, value: unknown): void {
      const key = column.setValue ? undefined : column.accessorKey;
      if (own && key && Object.hasOwn(own, key)) {
        own[key] = value;
        return;
      }
      row = setCellValue(row, column, value);
      own = key && isRecord(row) ? row : null;
    },
  };
}

/** What {@link buildRollback} reads from the store. */
export type RollbackSource<TData> = {
  data: readonly unknown[];
  getRowId: (row: TData, index: number) => string;
  columns: readonly { id: string }[];
  /** The data index of each id the change names (`dataIndexesOf`); without it, the rows are found by a scan. */
  indexById?: ReadonlyMap<string, number> | undefined;
};

/** The current row of each id that `change` names: the first row with that id. */
function rowsById<TData>(s: RollbackSource<TData>, change: DataChange<TData>): Map<string, TData> {
  // the store holds rows as unknown; getRowId and the change share the caller's row type
  const data = s.data as readonly TData[];
  const rowById = new Map<string, TData>();
  const ids = new Set(change.ops.map((op) => op.rowId));
  const indexById = s.indexById ?? firstIndexOfIds(data, ids, s.getRowId);
  for (const id of ids) {
    const index = indexById.get(id);
    // the grid's index also names unloaded holes
    if (index !== undefined && data[index] !== undefined) rowById.set(id, itemAt(data, index));
  }
  return rowById;
}

function shallowEqualRows(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => Object.is(fieldOf(a, k), fieldOf(b, k)));
}

/**
 * Reverts of updates and inserts whose row a later write deleted, by row id. A later rollback that puts the row back
 * from its delete snapshot applies them, because that snapshot still holds the reverted values; a reverted insert keeps the row out.
 */
export type OrphanReverts = Map<string, { columnId: string | null; value: unknown; prev: unknown; removed?: boolean | undefined }[]>;

/** One revert that found no row to write: the value it undoes and the value it restores; a null column reverts the whole row, and `removed` marks a reverted insert. */
type OrphanRevert = OrphanReverts extends Map<string, (infer T)[]> ? T : never;

const MAX_ORPHAN_ROWS = 1000;

function keepOrphan(orphans: OrphanReverts, rowId: string, reverts: OrphanRevert[]): void {
  if (!orphans.has(rowId) && orphans.size >= MAX_ORPHAN_ROWS) {
    orphans.delete(orphans.keys().next().value ?? rowId);
    if (process.env.NODE_ENV !== "production") warnDevOnce(`more than ${MAX_ORPHAN_ROWS} rows wait for a revert after a later delete, so the oldest is dropped; a refused value or row can come back when its delete is refused too. Settle saves sooner, or refuse fewer writes of deleted rows.`);
  }
  orphans.set(rowId, [...(orphans.get(rowId) ?? []), ...reverts]);
}

/** `row` with every orphan revert applied whose value it still holds; reverts can arrive in any order, so it repeats until none applies. */
function applyOrphans<TData>(row: TData, reverts: OrphanRevert[], columnsById: ReadonlyMap<string, { id: string }>): TData {
  const left = [...reverts];
  for (let applied = true; applied; ) {
    applied = false;
    for (let i = left.length - 1; i >= 0; i--) {
      const revert = itemAt(left, i);
      const column = revert.columnId === null ? undefined : columnsById.get(revert.columnId);
      const holds = revert.columnId === null ? shallowEqualRows(row, revert.value) : column !== undefined && Object.is(getCellValue(row, column), revert.value);
      if (!holds) continue;
      // a whole-row revert restores the row the update replaced, which has the caller's row type
      row = column ? setCellValue(row, column, revert.prev) : (revert.prev as TData);
      left.splice(i, 1);
      applied = true;
    }
  }
  return row;
}

/**
 * Builds the inverse of `change` against the current data: a cell reverts only while it still holds
 * the change's value, so later edits to the same row (or the same cell) survive the rollback.
 * The result names `change` in `reverts`. With `orphans`, an update whose row is gone keeps its revert there,
 * and a row that this rollback puts back gets the reverts kept for it.
 */
export function buildRollback<TData>(change: DataChange<TData>, s: RollbackSource<TData>, orphans?: OrphanReverts): DataChange<TData> {
  const rowById = rowsById(s, change);
  const columnsById = new Map(s.columns.map((c) => [c.id, c] as const));
  const working = new Map<string, TData>();
  const ops: DataChange<TData>["ops"] = [];
  const reinsertedAt = new Map<string, number>();
  const pushUpdate = (update: Extract<DataChange<TData>["ops"][number], { type: "update" }>) => {
    const at = reinsertedAt.get(update.rowId);
    const insert = at === undefined ? undefined : ops[at];
    // a batch applies an update before the insert that creates its row, so the update folds into the insert
    if (at !== undefined && insert?.type === "insert") ops[at] = { ...insert, row: update.row };
    else ops.push(update);
  };
  for (const op of [...change.ops].reverse()) {
    if (op.type !== "update") {
      for (const inverted of invertChange({ ops: [op], source: "rollback" }, "rollback").ops) {
        const gone = (working.get(inverted.rowId) ?? rowById.get(inverted.rowId)) === undefined;
        if (inverted.type === "delete" && gone && orphans) keepOrphan(orphans, inverted.rowId, [{ columnId: null, value: inverted.row, prev: null, removed: true }]);
        if (inverted.type !== "insert") {
          ops.push(inverted);
          continue;
        }
        const kept = orphans?.get(inverted.rowId);
        orphans?.delete(inverted.rowId);
        // the row's own insert was reverted already, so the row stays out
        if (kept?.some((revert) => revert.removed)) continue;
        const row = kept ? applyOrphans(inverted.row, kept, columnsById) : inverted.row;
        working.set(inverted.rowId, row);
        reinsertedAt.set(inverted.rowId, ops.length);
        ops.push({ ...inverted, row });
      }
      continue;
    }
    const current = working.get(op.rowId) ?? rowById.get(op.rowId);
    if (current === undefined) {
      if (orphans) keepOrphan(orphans, op.rowId, op.cells ? op.cells.map((cell) => ({ columnId: cell.columnId, value: cell.value, prev: cell.prev })) : [{ columnId: null, value: op.row, prev: op.prev }]);
      continue;
    }
    if (!op.cells) {
      if (!shallowEqualRows(current, op.row)) continue;
      pushUpdate({ type: "update", rowId: op.rowId, row: op.prev, prev: current });
      working.set(op.rowId, op.prev);
      continue;
    }
    const writer = rowWriter(current);
    const cells: NonNullable<typeof op.cells> = [];
    for (const cell of [...op.cells].reverse()) {
      const column = columnsById.get(cell.columnId);
      // shortcut: reference check, not `isEqual`; a `data` rebuilt between the write and the rollback skips this cell's revert; compare with the cell type's `isEqual` when a rebuilt `data` must revert.
      if (!column || !Object.is(writer.read(column), cell.value)) continue;
      writer.write(column, cell.prev);
      cells.push({ columnId: cell.columnId, value: cell.prev, prev: cell.value });
    }
    if (cells.length > 0) {
      const row = writer.row();
      pushUpdate({ type: "update", rowId: op.rowId, row, prev: current, cells });
      working.set(op.rowId, row);
    }
  }
  return { ops, source: "rollback", label: change.label, reverts: change };
}

/**
 * Re-targets an undo or redo `change` at the current rows: an update with cells writes only those
 * cells onto the row as it is now, so values that changed since the edit (a stream push, a refetch) stay.
 * An update without cells, an update for a row that `s.data` lacks, and every insert, delete, and move pass through.
 */
export function rebaseOntoCurrent<TData>(change: DataChange<TData>, s: RollbackSource<TData>): DataChange<TData> {
  if (!change.ops.some((op) => op.type === "update" && op.cells)) return change;
  const rowById = rowsById(s, change);
  const columnsById = new Map(s.columns.map((c) => [c.id, c] as const));
  const working = new Map<string, TData>();
  const ops: DataChange<TData>["ops"] = [];
  for (const op of change.ops) {
    if (op.type === "insert") working.set(op.rowId, op.row);
    if (op.type !== "update" || !op.cells) {
      ops.push(op);
      continue;
    }
    const current = working.get(op.rowId) ?? rowById.get(op.rowId);
    if (current === undefined) {
      ops.push(op);
      continue;
    }
    const writer = rowWriter(current);
    const cells: NonNullable<typeof op.cells> = [];
    for (const cell of op.cells) {
      const column = columnsById.get(cell.columnId);
      if (!column) continue;
      cells.push({ columnId: cell.columnId, value: cell.value, prev: writer.read(column) });
      writer.write(column, cell.value);
    }
    if (cells.length === 0) continue;
    const row = writer.row();
    working.set(op.rowId, row);
    ops.push({ type: "update", rowId: op.rowId, row, prev: current, cells });
  }
  return { ...change, ops };
}
