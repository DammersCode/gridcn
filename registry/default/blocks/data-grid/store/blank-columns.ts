import type { StoreApi } from "zustand/vanilla";
import { DEFAULT_COLUMN_WIDTH } from "../columns/resolve-column-width";
import { selectCellOf } from "./compute";
import { growColumnsOf } from "./internal-actions";
import type { StoreKit } from "./store-kit";
import { viewRowOfDataIndex } from "./row-index";
import type { DataGridStoreState } from "./types";
import { viewShapeOf } from "./view-shape";
import { gestureRefusal } from "./write-refusal";

/** A cell past the last column: where it shows, and the row and column it belongs to; `null` while that row or column is blank. */
export type BlankCell = Pick<NonNullable<DataGridStoreState["blankEdit"]>, "coord" | "rowId" | "columnId">;

/** The width of a blank column: a new column without `width` takes the same place. */
export const BLANK_COLUMN_WIDTH = DEFAULT_COLUMN_WIDTH;
const BLANK_COLUMN_STEP = 10;
/** A cursor or a viewport this close to the last blank column asks for more. */
const BLANK_COLUMN_TRIGGER = 3;
/** The most blank columns past the last column: each one that a write reaches becomes a column of the app. */
export const MAX_BLANK_COLUMNS = 50;

/** The blank columns that keep room right of blank column `offset`, counted from the last column. */
export const blankColumnsFor = (offset: number): number => Math.min(MAX_BLANK_COLUMNS, Math.ceil((Math.max(0, offset) + 1 + BLANK_COLUMN_TRIGGER) / BLANK_COLUMN_STEP) * BLANK_COLUMN_STEP);

/** The blank columns after the last visible one: 0 without `spareColumn` and `columnActions.insert`, on a read-only, grouped, tree, or pivot grid, and with a column pinned to the end. */
export function blankColumnCount(s: DataGridStoreState): number {
  const { spareColumn } = s;
  if (!spareColumn || !s.columnActions?.insert || gestureRefusal(s) !== null || s.allMatching) return 0;
  if (viewShapeOf(s) !== null || s.pivot !== null || s.groupMode === "server" || s.visibleColumns.at(-1)?.pin === "end") return 0;
  return spareColumn === "grow" ? s.blankColumns : Math.min(MAX_BLANK_COLUMNS, Math.max(0, Math.floor(spareColumn)));
}

/** Whether visible column index `col` is a blank column. */
export const isBlankColumn = (s: DataGridStoreState, col: number): boolean => col >= s.visibleColumns.length && col < s.visibleColumns.length + blankColumnCount(s);

/** Follows a cell while the app answers. `stop` ends that. */
export function followBlankCell(store: Pick<StoreApi<DataGridStoreState>, "subscribe">, cell: BlankCell): { now: () => BlankCell; stop: () => void } {
  let at = cell;
  const stop = store.subscribe((next, prev) => void (at = blankCellAfter(prev, next, at)));
  return { now: () => at, stop };
}

/** Asks the app for the columns up to `end`. `false` when it refused, or when a column that this grid did not ask for took one of the places. */
export async function growColumnsUpTo(store: StoreApi<DataGridStoreState>, end: number): Promise<boolean> {
  const before = store.getState().visibleColumns;
  const last = followBlankCell(store, { coord: { row: 0, col: end - 1 }, rowId: null, columnId: null });
  const inPlace = ({ visibleColumns }: DataGridStoreState) => last.now().coord.col === end - 1 && before.every(({ id }, i) => visibleColumns[i]?.id === id);
  let first = -1;
  try {
    const added = await growColumnsOf(store, () => {
      const now = store.getState();
      if (!inPlace(now)) return 0;
      first = now.visibleColumns.length;
      return end - first;
    });
    const now = store.getState();
    return first !== -1 && first + added.length >= end && inPlace(now) && added.every((id, i) => now.visibleColumns[first + i]?.id === id);
  } finally {
    last.stop();
  }
}

// The data arrays that hold rows this grid made for a blank row: a blank cell keeps its view row over them, and its distance to the last row over any other.
const madeHere = new WeakSet<object>();

export const noteOwnRows = (data: readonly unknown[]): void => void madeHere.add(data);

/** How a rebuilt view moves the cells past the last column: a cell keeps its row and column by id, and a blank row or column by its distance to the end. */
function blankCellMover(s: DataGridStoreState, next: DataGridStoreState) {
  const added = next.visibleColumns.length - s.visibleColumns.length;
  const atEnd = s.visibleColumns.every((column, i) => next.visibleColumns[i]?.id === column.id);
  const own = atEnd ? Math.max(0, Math.min(added, s.blankColumnsAsked)) : 0;
  const colShift = added - own;
  const ownRows = next.data !== s.data && madeHere.has(next.data);
  /** Where a blank row is now. Rows made here fill the blank ones from the first on, wherever the view shows them. */
  const blankRowNow = (row: number): { row: number; rowId: string | null } => {
    const offset = row - s.viewIndex.length;
    const dataIndex = s.data.length + offset;
    const made = ownRows ? next.data[dataIndex] : undefined;
    if (made === undefined) return { row: next.viewIndex.length + (ownRows ? dataIndex - next.data.length : offset), rowId: null };
    return { row: viewRowOfDataIndex(next.viewIndex, dataIndex), rowId: next.getRowId(made, dataIndex) };
  };
  const colNow = (columnId: string | null, col: number): number => (columnId === null ? col + colShift : next.visibleColumns.findIndex((column) => column.id === columnId));
  const move = <T extends BlankCell>(cell: T): T => {
    const col = colNow(cell.columnId, cell.coord.col);
    const { row, rowId } = cell.rowId === null ? blankRowNow(cell.coord.row) : { row: viewRowOfId(next, cell.rowId), rowId: cell.rowId };
    return col === cell.coord.col && row === cell.coord.row && rowId === cell.rowId ? cell : { ...cell, coord: { row, col }, rowId };
  };
  return { own, colShift, move };
}

/** Where a cell that was blank in `prev` is in `next`; the same object while it did not move. */
export function blankCellAfter<T extends BlankCell>(prev: DataGridStoreState, next: DataGridStoreState, cell: T): T {
  return next.visibleColumns === prev.visibleColumns && next.viewIndex === prev.viewIndex && next.data === prev.data ? cell : blankCellMover(prev, next).move(cell);
}

/** The view row of a row by its id; -1 when the view does not show it. */
export function viewRowOfId(s: DataGridStoreState, rowId: string): number {
  const dataIndex = s.dataWrite.rowIndexCache.resolveOne(s.data, s.getRowId, rowId);
  return dataIndex === undefined ? -1 : viewRowOfDataIndex(s.viewIndex, dataIndex);
}

/**
 * Notes how far past the last column each blank cell is, before an insert. The returned function gives the cells the columns that
 * the insert added, in their order: an app can place them elsewhere, and another user can add one at the same time.
 */
export function trackBlankCells({ get, set }: StoreKit): (added: readonly string[]) => void {
  const start = get();
  const first = start.visibleColumns.length;
  const offsets = new Map(start.blankWrites.map((write) => [write.id, write.coord.col - first]));
  const editOffset = start.blankEdit && { session: start.blankEdit.session, offset: start.blankEdit.coord.col - first };
  return (added) => {
    const { blankWrites, blankEdit, visibleColumns } = get();
    const place = <T extends BlankCell>(cell: T, known: number | undefined): T => {
      if (cell.columnId !== null) return cell;
      // a cell from after the start counts from the columns that are there now: one can have come or gone meanwhile
      const offset = known ?? cell.coord.col - visibleColumns.filter(({ id }) => !added.includes(id)).length;
      const columnId = added[offset] ?? null;
      const col = columnId === null ? visibleColumns.length + offset - added.length : visibleColumns.findIndex((column) => column.id === columnId);
      return { ...cell, columnId, coord: { row: cell.coord.row, col } };
    };
    if (blankWrites.length === 0 && blankEdit === null) return;
    set({
      blankWrites: blankWrites.map((write) => place(write, offsets.get(write.id))),
      blankEdit: blankEdit && place(blankEdit, editOffset?.session === blankEdit.session ? editOffset.offset : undefined),
    });
  };
}

/** The open editor, the waiting texts, and the cursor past the last column, carried into a rebuilt view. */
function followBlankCells(s: DataGridStoreState, patch: Partial<DataGridStoreState>): Partial<DataGridStoreState> {
  const next = { ...s, ...patch };
  if (next.visibleColumns === s.visibleColumns && next.viewIndex === s.viewIndex && next.data === s.data) return patch;
  const { own, colShift, move } = blankCellMover(s, next);
  const followed = { ...patch };
  if (own > 0) followed.blankColumnsAsked = s.blankColumnsAsked - own;
  if (next.blankWrites.length > 0 && patch.blankWrites === undefined) followed.blankWrites = next.blankWrites.map(move);
  if (next.blankEdit !== null && patch.blankEdit === undefined) {
    const blankEdit = move(next.blankEdit);
    followed.blankEdit = blankEdit.coord.row === -1 || blankEdit.coord.col === -1 ? null : blankEdit;
  }
  const cursor = next.activeCell;
  if (colShift !== 0 && cursor !== null && s.activeCell !== null && s.activeCell.col >= s.visibleColumns.length && cursor.col === s.activeCell.col) {
    const activeCell = { row: cursor.row, col: cursor.col + colShift };
    Object.assign(followed, { activeCell, selection: selectCellOf(next, activeCell) });
  }
  return followed;
}

/** `requested` with the blank cells carried along and room right of a cursor in them; a cursor past the last blank column goes back to the last column. */
export function settleBlankColumns(s: DataGridStoreState, requested: Partial<DataGridStoreState>): Partial<DataGridStoreState> {
  if (!s.spareColumn && !requested.spareColumn && s.blankWrites.length === 0) return requested;
  const patch = followBlankCells(s, requested);
  const next = { ...s, ...patch };
  const { activeCell, visibleColumns } = next;
  const offset = activeCell === null ? -1 : activeCell.col - visibleColumns.length;
  let settled = patch;
  if (offset >= 0 && next.spareColumn === "grow" && blankColumnCount(next) > 0 && blankColumnsFor(offset) > next.blankColumns) {
    settled = { ...settled, blankColumns: blankColumnsFor(offset) };
  }
  if (activeCell !== null && offset >= 0 && !isBlankColumn({ ...next, ...settled }, activeCell.col)) {
    settled = { ...settled, activeCell: visibleColumns.length === 0 ? null : { row: activeCell.row, col: visibleColumns.length - 1 }, selection: { ...next.selection, current: null } };
  }
  return next.blankEdit !== null && blankColumnCount({ ...next, ...settled }) === 0 ? { ...settled, blankEdit: null } : settled;
}
