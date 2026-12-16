import type { ViewCoord } from "../types";
import type { DataGridStoreState } from "../store";
import { rowIdAtViewRow } from "../store/compute";
import { at } from "../lib/typed";

/** The ids of the columns and rows that a paste block of `cells` covers from `target`; the ids stop where the grid ends. */
export function pasteTargetIds(s: DataGridStoreState, target: ViewCoord, cells: readonly (readonly string[])[]): { columnIds: string[]; rowIds: string[] } {
  const width = cells.reduce((most, row) => Math.max(most, row.length), 0);
  const columnIds: string[] = [];
  for (let i = 0; i < width && s.visibleColumns[target.col + i]; i++) columnIds.push(at(s.visibleColumns, target.col + i).id);
  const rowIds: string[] = [];
  for (let i = 0; i < cells.length && target.row + i < s.viewIndex.length; i++) {
    const rowId = rowIdAtViewRow(s, target.row + i);
    if (rowId === undefined) break;
    rowIds.push(rowId);
  }
  return { columnIds, rowIds };
}
