import { toSafeText } from "../cell-types/safe-text";
import { getCellValue } from "../columns/column-helpers";
import { treeColumnIndex } from "../columns/visible-column-index";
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

/** The names of the server group, or of every server tree parent shown before, whose rows failed to load since `prev`. */
export function newlyFailedLabel(state: DataGridStoreState, prev: DataGridStoreState): string | undefined {
  const group = newlyFailedGroup(state, prev);
  if (group) return groupAnnouncementLabel(state, group);
  const tree = state.groupMode === "server" ? state.serverGroupLayout?.tree : undefined;
  const before = prev.serverGroupLayout?.tree;
  if (!tree || tree === before) return undefined;
  const failed: number[] = [];
  tree.status.forEach((status, row) => status === "failed" && state.data[row] !== undefined && failed.push(row));
  if (failed.length === 0) return undefined;
  // A parent counts only if the previous layout showed it without this failure, so a page that comes back does not announce again.
  const failureAt = (layout: typeof tree, row: number) => layout.failure?.[row] ?? (layout.status[row] === "failed" ? -1 : 0);
  const shownBefore = new Map<string, number>();
  before?.status.forEach((_, row) => prev.data[row] !== undefined && shownBefore.set(prev.getRowId(prev.data[row], row), failureAt(before, row)));
  const labels = failed.filter((row) => {
    const seen = shownBefore.get(state.getRowId(state.data[row], row));
    return seen !== undefined && seen !== failureAt(tree, row);
  });
  if (labels.length === 0) return undefined;
  const names = labels.slice(0, MAX_ANNOUNCED_NAMES).map((row) => treeRowLabel(state, state.data[row])).join(", ");
  return labels.length > MAX_ANNOUNCED_NAMES ? `${names} ${state.labels.io.checkAndMore(labels.length - MAX_ANNOUNCED_NAMES)}` : names;
}

const MAX_ANNOUNCED_NAMES = 3;
