import type { DataGridStoreState } from "../store/types";

/** The index of the visible column `columnId` while it shows, else 0. */
export function visibleColumnIndex(visibleColumns: DataGridStoreState["visibleColumns"], columnId: string | undefined): number {
  return columnId === undefined ? 0 : Math.max(0, visibleColumns.findIndex((column) => column.id === columnId));
}

/** The visible column that shows the indent and the toggle of a tree: `treeToggleColumn` while it shows, else the first one. */
export function treeColumnIndex(s: Pick<DataGridStoreState, "treeToggleColumn" | "visibleColumns">): number {
  return visibleColumnIndex(s.visibleColumns, s.treeToggleColumn);
}
