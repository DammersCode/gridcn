import { computeServerTreeView, retryServerTreeParent, serverTreeStatusAt } from "./server-tree-view";
import { treeChecksFor } from "./tree-checks";
import { newlyFailedTreeLabel, treeToggleAnnouncement } from "./tree-announcements";
import { computeTreeView, keepTreeParents, reflattenTreeView, treeAncestorIds, treeGroupingOf, treeHitsToView, treeLeavesOf, treeRowHasChildren, treeRowOf } from "./tree-view-dispatch";

/** The store side of the tree feature: the view builds and the readers of a built tree view. */
export const treeOps = { treeGroupingOf, computeTreeView, computeServerTreeView, reflattenTreeView, keepTreeParents, treeLeavesOf, treeHitsToView, treeRowHasChildren, treeRowOf, treeAncestorIds, retryServerTreeParent, serverTreeStatusAt, treeToggleAnnouncement, newlyFailedTreeLabel, checks: treeChecksFor };

export type TreeViewFeature = typeof treeOps;
