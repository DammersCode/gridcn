import { toSafeText } from "../cell-types/safe-text";
import { getCellValue } from "../columns/column-helpers";
import { treeColumnIndex } from "../interaction/event-ownership";
import type { CellType } from "../types";
import { fullViewOf } from "./compute";
import { nextAnnouncement } from "./announcements";
import { treeChildCount } from "./tree-view-dispatch";
import type { AnyColumnDef, DataGridStoreState } from "./types";

type TreeLabelState = Pick<DataGridStoreState, "visibleColumns" | "treeColumn" | "cellTypes" | "labels">;

/** The display text of a tree column value; it names the row in its toggle, its menu item, and announcements. */
export function treeRowText(value: unknown, column: AnyColumnDef, cellType: CellType | undefined, empty: string): string {
  const format = cellType?.toDisplayText ?? cellType?.toText;
  let text: string;
  try {
    text = format ? toSafeText(format(value, column.options)) : toSafeText(value);
  } catch {
    text = toSafeText(value);
  }
  return text || empty;
}

/** The name of `row` in its tree column; the empty-group label for a missing row or column. */
export function treeRowLabel(s: TreeLabelState, row: unknown): string {
  const column = s.visibleColumns[treeColumnIndex(s)];
  if (!column || row === undefined) return s.labels.grouping.empty;
  return treeRowText(getCellValue<unknown, typeof column>(row, column), column, s.cellTypes[column.type ?? "text"], s.labels.grouping.empty);
}

/** The polite announcement of a tree parent that opened or closed: its name and its kept child count. Empty outside a tree view. */
export function treeToggleAnnouncement(s: DataGridStoreState, rowId: string, opened: boolean): Partial<Pick<DataGridStoreState, "liveAnnouncement">> {
  const count = treeChildCount(fullViewOf(s.viewIndex), rowId);
  if (count === null) return {};
  const dataIndex = s.dataWrite.rowIndexCache.resolve(s.data, s.getRowId).get(rowId);
  const label = treeRowLabel(s, dataIndex === undefined ? undefined : s.data[dataIndex]);
  return { liveAnnouncement: nextAnnouncement(s.liveAnnouncement, opened ? "groupExpanded" : "groupCollapsed", count, false, label) };
}
