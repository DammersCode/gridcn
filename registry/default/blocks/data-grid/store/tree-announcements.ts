import { canonicalLocale } from "../labels";
import { nextAnnouncement } from "./announcements";
import { serverTreeChildCount } from "./server-tree-view";
import { treeRowLabel } from "./tree-label";
import { treeChildCount } from "./tree-view-dispatch";
import type { DataGridStoreState, LiveAnnouncement } from "./types";

const rowLabelOf = (s: DataGridStoreState, rowId: string) => {
  const dataIndex = s.dataWrite.rowIndexCache.resolve(s.data, s.getRowId).get(rowId);
  return treeRowLabel(s, dataIndex === undefined ? undefined : s.data[dataIndex]);
};

/** The polite announcement of a tree parent that opened or closed: its name and its child count (-1 while unknown); `null` outside a tree view. */
export function treeToggleAnnouncement(s: DataGridStoreState, full: readonly number[], rowId: string, opened: boolean): LiveAnnouncement | null {
  const count = treeChildCount(full, rowId) ?? serverTreeChildCount(full, rowId);
  if (count === null) return null;
  return nextAnnouncement(s.liveAnnouncement, opened ? "groupExpanded" : "groupCollapsed", count, false, rowLabelOf(s, rowId));
}

/** The names of every server tree parent shown before whose rows failed to load since `prev`. */
export function newlyFailedTreeLabel(state: DataGridStoreState, prev: DataGridStoreState): string | undefined {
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
  const names = new Intl.ListFormat(canonicalLocale(state.locale), { type: "unit" }).format(labels.slice(0, MAX_ANNOUNCED_NAMES).map((row) => treeRowLabel(state, state.data[row])));
  return labels.length > MAX_ANNOUNCED_NAMES ? state.labels.grouping.loadFailedMore(names, labels.length - MAX_ANNOUNCED_NAMES) : names;
}

const MAX_ANNOUNCED_NAMES = 3;
