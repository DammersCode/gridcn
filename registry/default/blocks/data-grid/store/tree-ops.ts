import { computeServerTreeView, retryServerTreeParent, serverTreeStatusAt } from "./server-tree-view";
import { newlyFailedTreeLabel, treeToggleAnnouncement } from "./tree-announcements";
import { computeTreeView, keepTreeParents, reflattenTreeView, treeAncestorIds, treeGroupingOf, treeHitsToView, treeLeavesOf, treeParentLevels, treeRowHasChildren } from "./tree-view-dispatch";

/** The store side of the tree feature: the view builds and the readers of a built tree view. */
export const treeOps = { treeGroupingOf, computeTreeView, computeServerTreeView, reflattenTreeView, keepTreeParents, treeLeavesOf, treeHitsToView, treeRowHasChildren, treeParentLevels, treeAncestorIds, retryServerTreeParent, serverTreeStatusAt, treeToggleAnnouncement, newlyFailedTreeLabel };

export type TreeViewFeature = typeof treeOps;
