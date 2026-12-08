import { leavesOfTree, type GroupTree } from "../sort-filter/build-group-view";
import type { GroupNode } from "../group-types";
import { fullViewOf } from "./compute";
import { treeLeavesOf } from "./feature-slots";
import type { DataGridStoreState, ReadableStoreState } from "./types";

/** The store fields that tell a grouped view from a flat one. */
export type GroupedState = Pick<ReadableStoreState, "viewIndex" | "groupLayout">;

/** Every data row of the result in view order: the rows of collapsed groups and of closed tree parents included, group rows left out. The view itself when the grid does not group. */
export function leafViewOf(s: GroupedState): readonly number[] {
  const tree = s.groupLayout?.tree as GroupTree | undefined; // the layout holds its tree row-erased; GroupTree is its shape
  if (tree) return leavesOfTree(tree);
  const full = fullViewOf(s.viewIndex);
  return treeLeavesOf(full) ?? full;
}

/** The number of data rows in the result, collapsed groups and closed tree parents included. */
export function leafCountOf(s: GroupedState): number {
  return s.groupLayout ? s.groupLayout.leafCount : leafViewOf(s).length;
}

/** The group rows of the view, in view order of their first appearance; empty when the grid does not group. */
export function groupRowsOf(s: Pick<DataGridStoreState, "groupLayout">): readonly GroupNode[] {
  return s.groupLayout?.rows ?? [];
}
