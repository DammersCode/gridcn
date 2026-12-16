import type { DataOp } from "../types";
import { setCellValue } from "../columns/column-helpers";
import { getOrThrow } from "../lib/typed";
import type { RowEdit } from "./commit";
import type { AnyColumnDef, DataGridStoreState } from "./types";

/**
 * Whether a write gives the row at `dataRowIndex` the id `rowId` that another row holds, or that `claimed` gave another
 * row of the batch, as `replaceRowIds` refuses; a new id that the row can take goes into `claimed`.
 */
export function takesHeldRowId(s: DataGridStoreState, rowId: string, priorId: string, dataRowIndex: number, claimed: Map<string, number>, freed?: ReadonlySet<string>): boolean {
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
export function finishRowEdit(s: DataGridStoreState, dataRowIndex: number, priorId: string, edit: RowEdit, columns: ReadonlyMap<string, AnyColumnDef>, claimed: Map<string, number>, refuse: (cell: { columnId: string; value: unknown }) => void): (RowEdit & { rowId: string }) | null {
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
