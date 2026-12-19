import type { ViewCoord } from "../types";
import type { DataGridStoreState } from "../store";
import { rowIdAtViewRow } from "../store/compute";
import { at } from "../lib/typed";

/** The view columns a paste from `fromCol` fills, in order: copy leaves action columns out, so a paste skips them too. */
export function pasteColumns(s: Pick<DataGridStoreState, "visibleColumns">, fromCol: number): number[] {
  return s.visibleColumns.flatMap((column, col) => (col >= fromCol && column.selectable !== false ? [col] : []));
}

/** The ids of the columns and rows that a paste block of `cells` covers from `target`; the ids stop where the grid ends. */
export function pasteTargetIds(s: DataGridStoreState, target: ViewCoord, cells: readonly (readonly string[])[]): { columnIds: string[]; rowIds: string[] } {
  const width = cells.reduce((most, row) => Math.max(most, row.length), 0);
  const columnIds = pasteColumns(s, target.col)
    .slice(0, width)
    .map((col) => at(s.visibleColumns, col).id);
  const rowIds: string[] = [];
  for (let i = 0; i < cells.length && target.row + i < s.viewIndex.length; i++) {
    const rowId = rowIdAtViewRow(s, target.row + i);
    if (rowId === undefined) break;
    rowIds.push(rowId);
  }
  return { columnIds, rowIds };
}
