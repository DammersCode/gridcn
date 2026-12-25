import { emptySelection, rectFromCorners } from "../selection";
import { forEachMember } from "../selection/compact-selection";
import { remapRowChannel, viewSorts } from "./compute";
import { viewFiltersOf } from "./view-filters";
import { treeViewActive } from "./group-patch";
import type { DataGridStoreState } from "./types";
import { recordKeyAt, rowAtViewRow, viewRowOfGroupId } from "./view-rows";
import { isSpareRow } from "./spare-row-view";

/** Whether view rows differ from data indices: paging, groups, a tree, a sort, or a filter. */
export function viewReordersRows(s: DataGridStoreState): boolean {
  return s.pageSize !== null || s.groupLayout !== null || treeViewActive(s) || viewSorts(s.sortMode, s.sortState).length > 0 || viewFiltersOf(s).length > 0;
}

/**
 * After a write that moves rows (an insert or duplicate under a sort, a filter, groups, or paging, and every
 * row-moving `commitChange`), follow the active row or group by identity and collapse the range onto it;
 * the cursor clears when its row is gone. The row channel follows its records.
 */
export function followActiveRow(s: DataGridStoreState, nextData: readonly unknown[], viewIndex: readonly number[]): Pick<DataGridStoreState, "selection" | "activeCell"> {
  const checked = s.selection.rows;
  let rows = emptySelection().rows;
  if (checked.length > 0) {
    const records = new Set<unknown>();
    forEachMember(checked.runs(), (viewRow) => {
      const record = rowAtViewRow(s, viewRow);
      if (record !== undefined) records.add(record);
    });
    const nextIndexOf = new Map<unknown, number>();
    nextData.forEach((record, index) => {
      if (records.has(record)) nextIndexOf.set(record, index);
    });
    rows = remapRowChannel(checked, s.viewIndex, viewIndex, (prevDataRow) => nextIndexOf.get(s.data[prevDataRow]));
  }
  const activeKey = s.activeCell ? recordKeyAt(s.viewIndex, s.activeCell.row) : undefined;
  const activeRecord = typeof activeKey === "number" ? s.data[activeKey] : undefined;
  const nextDataRow = activeRecord === undefined ? -1 : nextData.indexOf(activeRecord);
  const row = typeof activeKey === "string" ? viewRowOfGroupId(viewIndex, activeKey) : nextDataRow === -1 ? -1 : viewIndex.indexOf(nextDataRow);
  if (s.activeCell && isSpareRow(s, s.activeCell.row)) {
    const cell = { col: s.activeCell.col, row: s.activeCell.row + viewIndex.length - s.viewIndex.length };
    return { selection: { ...emptySelection(), rows, current: { cell, range: rectFromCorners(cell, cell), rangeStack: [] } }, activeCell: cell };
  }
  if (!s.activeCell || row === -1) return { selection: { ...emptySelection(), rows }, activeCell: null };
  const cell = { col: s.activeCell.col, row };
  return { selection: { ...emptySelection(), rows, current: { cell, range: rectFromCorners(cell, cell), rangeStack: [] } }, activeCell: cell };
}
