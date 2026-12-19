import type { ViewCoord } from "../types";
import type { DataGridStoreState } from "../store";
import { rowIdAtViewRow } from "../store/compute";

/** The ids of the columns and rows that a paste block of `cells` covers from `target`; the ids stop where the grid ends. */
export function pasteTargetIds(s: DataGridStoreState, target: ViewCoord, cells: readonly (readonly string[])[]): { columnIds: string[]; rowIds: string[] } {
  const width = cells.reduce((most, row) => Math.max(most, row.length), 0);
  const columnIds = s.visibleColumns
    .slice(target.col)
    .filter((column) => column.selectable !== false)
    .slice(0, width)
    .map((column) => column.id);
  const rowIds: string[] = [];
  for (let i = 0; i < cells.length && target.row + i < s.viewIndex.length; i++) {
    const rowId = rowIdAtViewRow(s, target.row + i);
    if (rowId === undefined) break;
    rowIds.push(rowId);
  }
  return { columnIds, rowIds };
}
