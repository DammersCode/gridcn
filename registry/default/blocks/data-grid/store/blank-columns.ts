import type { DataGridStoreState } from "./types";
import { viewShapeOf } from "./view-shape";
import { gestureRefusal } from "./write-refusal";

/** The width of a blank column: the default width of a column without `width`. */
export const BLANK_COLUMN_WIDTH = 150;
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

/** `patch` with room right of a cursor in the blank columns; a cursor past the last blank column goes back to the last column. */
export function settleBlankColumns(s: DataGridStoreState, patch: Partial<DataGridStoreState>): Partial<DataGridStoreState> {
  if (!s.spareColumn && !patch.spareColumn) return patch;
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
