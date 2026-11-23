import { toSafeText } from "../cell-types/safe-text";
import { getCellValue } from "../columns/column-helpers";
import { treeColumnIndex } from "../interaction/event-ownership";
import type { CellType } from "../types";
import { fullViewOf } from "./compute";
import { groupAnnouncementLabel, newlyFailedGroup, nextAnnouncement } from "./announcements";
import { serverTreeChildCount } from "./server-tree-view";
import { treeChildCount } from "./tree-view-dispatch";
import type { AnyColumnDef, DataGridStoreState, LiveAnnouncement } from "./types";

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

const rowLabelOf = (s: DataGridStoreState, rowId: string) => {
  const dataIndex = s.dataWrite.rowIndexCache.resolve(s.data, s.getRowId).get(rowId);
  return treeRowLabel(s, dataIndex === undefined ? undefined : s.data[dataIndex]);
};

/** The polite announcement of a tree parent that opened or closed: its name and its child count (-1 while unknown); `null` outside a tree view. */
export function treeToggleAnnouncement(s: DataGridStoreState, rowId: string, opened: boolean): LiveAnnouncement | null {
  const full = fullViewOf(s.viewIndex);
  const count = treeChildCount(full, rowId) ?? serverTreeChildCount(full, rowId);
  if (count === null) return null;
  return nextAnnouncement(s.liveAnnouncement, opened ? "groupExpanded" : "groupCollapsed", count, false, rowLabelOf(s, rowId));
}

/** The name of the first server group or server tree parent whose rows failed to load since `prev`. */
export function newlyFailedLabel(state: DataGridStoreState, prev: DataGridStoreState): string | undefined {
  const group = newlyFailedGroup(state, prev);
  if (group) return groupAnnouncementLabel(state, group);
  const tree = state.groupMode === "server" ? state.serverGroupLayout?.tree : undefined;
  const before = prev.serverGroupLayout?.tree;
  if (!tree || tree === before) return undefined;
  const failedBefore = new Set<string>();
  before?.status.forEach((status, row) => status === "failed" && prev.data[row] !== undefined && failedBefore.add(prev.getRowId(prev.data[row], row)));
  const row = tree.status.findIndex((status, at) => status === "failed" && state.data[at] !== undefined && !failedBefore.has(state.getRowId(state.data[at], at)));
  return row === -1 ? undefined : treeRowLabel(state, state.data[row]);
}
