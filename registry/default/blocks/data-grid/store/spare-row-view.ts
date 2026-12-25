import { selectCell as selectCellPure } from "../selection";
import { isBlankColumn } from "./blank-columns";
import { clampCursor, fullViewOf, pageStartOf, selectCellOf } from "./compute";
import { exceedsBrowserCap, withBlankRows, type RowGeometry } from "../virtualization/row-geometry";
import type { DataGridStoreState } from "./types";
import { viewShapeOf } from "./view-shape";
import { gestureRefusal } from "./write-refusal";

type Editing = NonNullable<DataGridStoreState["editing"]>;

/** Blank rows are added and dropped in steps of this many. */
const BLANK_ROW_STEP = 50;
/** A cursor or a viewport this close to the last blank row asks for more. */
const BLANK_ROW_TRIGGER = 10;
/** The most blank rows past the last row, so one write far below creates at most this many rows. */
export const MAX_BLANK_ROWS = 1000;

/** The blank rows that keep room below blank row `offset`, counted from the last row. The step is larger than the trigger, so growth never asks for growth. */
export const blankRowsFor = (offset: number): number => Math.min(MAX_BLANK_ROWS, Math.ceil((Math.max(0, offset) + 1 + BLANK_ROW_TRIGGER) / BLANK_ROW_STEP) * BLANK_ROW_STEP);

/** Whether the spare rows are a blank sheet area: a click selects a cell and only a write creates rows. */
export const hasBlankRows = (s: Pick<DataGridStoreState, "spareRow">): boolean => typeof s.spareRow === "number" || s.spareRow === "grow";

/** Whether the grid draws the spare row: opted in, able to create rows, writable, flat, and showing the end of the result. */
export function spareRowShown(s: Omit<DataGridStoreState, "viewIndex"> & { viewIndex: readonly number[] }): boolean {
  if (!s.spareRow || (typeof s.spareRow === "number" && s.spareRow < 1)) return false;
  if (!s.createRow || gestureRefusal(s) !== null || s.allMatching) return false;
  if (viewShapeOf(s) !== null || s.pivot !== null || s.groupMode === "server" || !s.atResultEnd) return false;
  // paged client data: only the last page ends with it
  return pageStartOf(s.viewIndex) + s.viewIndex.length === fullViewOf(s.viewIndex).length;
}

/** The empty rows after the last row: 0 while none shows, 1 for the classic spare row. On client pages they fill the last page; a full one keeps the row that opens the next page. */
export function spareRowCount(s: Omit<DataGridStoreState, "viewIndex"> & { viewIndex: readonly number[] }): number {
  if (!spareRowShown(s)) return 0;
  if (!hasBlankRows(s)) return 1;
  const wanted = typeof s.spareRow === "number" ? Math.min(MAX_BLANK_ROWS, Math.floor(s.spareRow)) : s.blankRows;
  const pageSize = s.pageSize ?? s.serverPageSize;
  return pageSize === null ? wanted : Math.max(1, Math.min(wanted, pageSize - s.viewIndex.length));
}

/** The blank rows of a sheet area; 0 for the classic spare row. */
export const blankRowCount = (s: DataGridStoreState): number => (hasBlankRows(s) ? spareRowCount(s) : 0);

const layoutGeometries = new WeakMap<RowGeometry, { count: number; geometry: RowGeometry }>();

/** The row geometry with the blank rows, for the scroll range, the pointer, and the page keys. */
export function layoutGeometryOf(s: DataGridStoreState): RowGeometry {
  const count = blankRowCount(s);
  if (count === 0) return s.rowGeometry;
  const known = layoutGeometries.get(s.rowGeometry);
  if (known?.count === count) return known.geometry;
  const geometry = withBlankRows(s.rowGeometry, count);
  layoutGeometries.set(s.rowGeometry, { count, geometry });
  return geometry;
}

/** Whether more blank rows can follow. A scaled scroll range answers its end for every new height, so growth there never stops. */
export const canGrowBlankRows = (s: DataGridStoreState): boolean => s.spareRow === "grow" && !exceedsBrowserCap(layoutGeometryOf(s).total);

/** How the spare row draws while it shows; a scroll source (`totalRowCount`) draws it after the last row only. */
export function spareRowMode(s: DataGridStoreState): "sticky" | "inline" | null {
  if (!spareRowShown(s)) return null;
  return s.spareRow === "inline" || hasBlankRows(s) || s.totalRowCount !== undefined ? "inline" : "sticky";
}

/** Whether view row `row` is a spare row. */
export const isSpareRow = (s: DataGridStoreState, row: number): boolean => row >= s.viewIndex.length && row < s.viewIndex.length + spareRowCount(s);

/** The last row the cursor can take: the last spare row while one shows. */
export const lastCursorRow = (s: DataGridStoreState): number => Math.max(0, s.viewIndex.length + spareRowCount(s) - 1);

/** The view row of the open draft: the rows that its commit creates above it come first. */
export const draftRowOf = (s: Pick<DataGridStoreState, "viewIndex" | "spareDraft">): number => s.viewIndex.length + (s.spareDraft?.gap.length ?? 0);

/**
 * `followed`, the cursor and edit carried into a rebuilt view, kept on their spare row, counted from the last row, when they sat on one
 * and it still shows; when it no longer shows, the draft goes with the cancelled edit.
 */
export function followSpareRow(
  s: DataGridStoreState,
  next: { viewIndex: readonly number[]; visibleColumns: DataGridStoreState["visibleColumns"] },
  followed: Partial<DataGridStoreState>,
): Partial<DataGridStoreState> {
  const active = s.activeCell;
  const onSpare = active !== null && isSpareRow(s, active.row);
  const editing = s.editing && editsSpareDraft(s, s.editing) ? s.editing : null;
  if (!onSpare && !editing) return followed;
  const stays = spareRowShown({ ...s, visibleColumns: next.visibleColumns, viewIndex: next.viewIndex });
  const rowsAdded = next.viewIndex.length - s.viewIndex.length;
  const colOf = (columnId: string | undefined): number => next.visibleColumns.findIndex((column) => column.id === columnId);
  const editCol = editing ? colOf(editing.columnId) : -1;
  const kept: Partial<DataGridStoreState> = { ...followed };
  if (editing && stays && editCol !== -1) Object.assign(kept, { editing: { ...editing, coord: { row: editing.coord.row + rowsAdded, col: editCol } }, editingError: s.editingError });
  // a draft without an editor waits for the verdict of an activation, and that verdict still writes it
  else if (editing || !stays) Object.assign(kept, { spareDraft: null, ...(editing && { editing: null, editingError: null }) });
  const col = active ? (isBlankColumn(s, active.col) ? active.col : colOf(s.visibleColumns[active.col]?.id)) : -1;
  if (onSpare && stays && col !== -1) {
    const cell = { row: active.row + rowsAdded, col };
    const selection = followed.selection ?? s.selection;
    Object.assign(kept, { activeCell: cell, selection: { ...selectCellPure(cell), rows: selection.rows, columns: selection.columns } });
  }
  return kept;
}

/**
 * `patch` with the spare row kept consistent: a cursor that sat on it and was not moved follows it, a cursor past the
 * last row clamps, and the draft (with its edit) goes when the row hides.
 */
export function settleSpareRow(s: DataGridStoreState, patch: Partial<DataGridStoreState>): Partial<DataGridStoreState> {
  if (!s.spareRow && s.spareDraft === null) return patch;
  let next = { ...s, ...patch };
  const n = next.viewIndex.length;
  let settled = patch;
  const rowsAdded = n - s.viewIndex.length;
  if (rowsAdded !== 0 && patch.activeCell === undefined && s.activeCell !== null && isSpareRow(s, s.activeCell.row) && spareRowShown(next)) {
    const cell = { row: s.activeCell.row + rowsAdded, col: s.activeCell.col };
    settled = { ...settled, activeCell: cell, selection: selectCellOf(next, cell) };
    next = { ...next, ...settled };
  }
  const active = next.activeCell;
  if (active !== null && active.row >= n && canGrowBlankRows(next)) {
    const blankRows = blankRowsFor(active.row - n);
    if (blankRows > next.blankRows) {
      settled = { ...settled, blankRows };
      next = { ...next, blankRows };
    }
  }
  const rows = n + spareRowCount(next);
  const shown = rows > n;
  if (active !== null && active.row >= rows) settled = { ...settled, ...clampCursor(next, rows, next.visibleColumns.length) };
  const draft = next.spareDraft;
  if (draft === null) return settled;
  if (shown) {
    // the edit keeps its text when the blank rows no longer reach down to it: it moves up to the last one
    const excess = draftRowOf(next) - (rows - 1);
    if (excess <= 0 || next.editing === null) return settled;
    const coord = { row: rows - 1, col: next.editing.coord.col };
    return { ...settled, spareDraft: { ...draft, gap: draft.gap.slice(excess) }, editing: { ...next.editing, coord } };
  }
  const editingDraft = next.editing !== null && next.editing.rowId === draft.rowId;
  return { ...settled, spareDraft: null, ...(editingDraft ? { editing: null, editingError: null } : {}) };
}

/** Whether `editing` edits the draft of the spare row. */
export const editsSpareDraft = (s: DataGridStoreState, editing: Editing): boolean => s.spareDraft !== null && s.spareDraft.rowId === editing.rowId && editing.coord.row === draftRowOf(s);
