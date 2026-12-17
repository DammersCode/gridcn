import { selectCell as selectCellPure } from "../selection";
import { clampCursor, fullViewOf, pageStartOf, selectCellOf } from "./compute";
import type { DataGridStoreState } from "./types";
import { viewShapeOf } from "./view-shape";
import { gestureRefusal } from "./write-refusal";

type Editing = NonNullable<DataGridStoreState["editing"]>;

/** Whether the grid draws the spare row: opted in, able to create rows, writable, flat, and showing the end of the result. */
export function spareRowShown(s: Omit<DataGridStoreState, "viewIndex"> & { viewIndex: readonly number[] }): boolean {
  if (!s.spareRow || !s.createRow || gestureRefusal(s) !== null || s.allMatching) return false;
  if (viewShapeOf(s) !== null || s.pivot !== null || s.groupMode === "server" || !s.atResultEnd) return false;
  // paged client data: only the last page ends with it
  return pageStartOf(s.viewIndex) + s.viewIndex.length === fullViewOf(s.viewIndex).length;
}

/** How the spare row draws while it shows; a scroll source (`totalRowCount`) draws it after the last row only. */
export function spareRowMode(s: DataGridStoreState): "sticky" | "inline" | null {
  if (!spareRowShown(s)) return null;
  return s.spareRow === "inline" || s.totalRowCount !== undefined ? "inline" : "sticky";
}

/** Whether view row `row` is the spare row. */
export const isSpareRow = (s: DataGridStoreState, row: number): boolean => row === s.viewIndex.length && spareRowShown(s);

/** The last row the cursor can take: the spare row while it shows. */
export const lastCursorRow = (s: DataGridStoreState): number => (spareRowShown(s) ? s.viewIndex.length : Math.max(0, s.viewIndex.length - 1));

/**
 * `followed`, the cursor and edit carried into a rebuilt view, kept on the spare row when they sat on it and it still
 * shows; when it no longer shows, the draft goes with the cancelled edit.
 */
export function followSpareRow(
  s: DataGridStoreState,
  next: { viewIndex: readonly number[]; visibleColumns: DataGridStoreState["visibleColumns"] },
  followed: Partial<DataGridStoreState>,
): Partial<DataGridStoreState> {
  const active = s.activeCell;
  const onSpare = active !== null && active.row === s.viewIndex.length && spareRowShown(s);
  const editing = s.editing && editsSpareDraft(s, s.editing) ? s.editing : null;
  if (!onSpare && !editing) return followed;
  const stays = spareRowShown({ ...s, visibleColumns: next.visibleColumns, viewIndex: next.viewIndex });
  const row = next.viewIndex.length;
  const colOf = (columnId: string | undefined): number => next.visibleColumns.findIndex((column) => column.id === columnId);
  const editCol = editing ? colOf(editing.columnId) : -1;
  const kept: Partial<DataGridStoreState> = { ...followed };
  if (editing && stays && editCol !== -1) Object.assign(kept, { editing: { ...editing, coord: { row, col: editCol } }, editingError: s.editingError });
  else if (s.spareDraft) kept.spareDraft = null;
  const col = active ? colOf(s.visibleColumns[active.col]?.id) : -1;
  if (onSpare && stays && col !== -1) {
    const cell = { row, col };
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
  const next = { ...s, ...patch };
  const shown = spareRowShown(next);
  const n = next.viewIndex.length;
  const active = next.activeCell;
  let settled = patch;
  if (shown && patch.activeCell === undefined && active !== null && active.row !== n && s.activeCell?.row === s.viewIndex.length && spareRowShown(s)) {
    const cell = { row: n, col: active.col };
    settled = { ...settled, activeCell: cell, selection: selectCellOf(next, cell) };
  } else if (active !== null && active.row > (shown ? n : n - 1)) {
    settled = { ...settled, ...clampCursor(next, shown ? n + 1 : n, next.visibleColumns.length) };
  }
  const draft = next.spareDraft;
  if (draft === null) return settled;
  if (shown) return settled;
  const editingDraft = next.editing !== null && next.editing.rowId === draft.rowId;
  return { ...settled, spareDraft: null, ...(editingDraft ? { editing: null, editingError: null } : {}) };
}

/** Whether `editing` edits the draft of the spare row. */
export const editsSpareDraft = (s: DataGridStoreState, editing: Editing): boolean => s.spareDraft !== null && s.spareDraft.rowId === editing.rowId && editing.coord.row === s.viewIndex.length;
