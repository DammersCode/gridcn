import type { GridSelection } from "../types";
import { CompactSelection } from "../selection/compact-selection";
import type { RowRangeGesture } from "../selection/row-range-gesture";
import { rowIdAtViewRow } from "./compute";
import { viewRowOfDataIndex, type RowIndexCache } from "./row-index";
import type { DataGridStoreState } from "./types";

export const rowGestureAt = (
  s: DataGridStoreState,
  selection: GridSelection,
  anchor: number,
  base: CompactSelection,
  checked: boolean,
): RowRangeGesture => ({ anchor, edge: anchor, anchorRowId: rowIdAtViewRow(s, anchor), base, checked, rows: selection.rows, current: selection.current, viewIndex: s.viewIndex });

/** Anchor for a Shift step without a live gesture: the former anchor row, else the active row, else the target. */
export function restartRowGesture(rowIndexCache: RowIndexCache, s: DataGridStoreState, target: number): RowRangeGesture {
  const previous = s.rowRangeGesture;
  const base = CompactSelection.adopt(s.selection.rows);
  if (previous?.anchorRowId !== undefined) {
    const dataRowIndex = rowIndexCache.resolveOne(s.data, s.getRowId, previous.anchorRowId);
    const anchor = dataRowIndex === undefined ? -1 : viewRowOfDataIndex(s.viewIndex, dataRowIndex);
    if (anchor >= 0) return rowGestureAt(s, s.selection, anchor, base, previous.checked);
  }
  return rowGestureAt(s, s.selection, Math.min(s.activeCell?.row ?? target, s.viewIndex.length - 1), base, true);
}
