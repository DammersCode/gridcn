import type { ReactNode } from "react";
import { toSafeText } from "../cell-types/safe-text";
import type { ExpandedState } from "../group-types";
import type { DataGridTreeLeadProps } from "../rows/tree-toggle";
import type { SearchMatch } from "../sort-filter/find-search-matches";
import type { TreeViewFeature } from "./tree-ops";
import type { DataGridStoreState } from "./types";
// file-local declaration, so the literal below typechecks in consumers without @types/node
declare const process: { env: { NODE_ENV?: string | undefined } };

/** The value of the `tree` prop: `treeData` from `tree-data.ts`. */
export type DataGridTreeFeature = TreeViewFeature & { Lead: (props: DataGridTreeLeadProps) => ReactNode };

const featureByView = new WeakMap<readonly number[], TreeViewFeature>();

/** Marks `view` as a tree view that `feature` built, so the readers below answer for it. */
export function registerTreeView<View extends readonly number[] | null>(view: View, feature: TreeViewFeature): View {
  if (view) featureByView.set(view, feature);
  return view;
}

/** The tree feature that built the full view `full`; `undefined` for a flat or grouped view. */
export const treeFeatureOf = (full: readonly number[]): TreeViewFeature | undefined => featureByView.get(full);

/** Every row the tree view `full` keeps, in view order with each parent open; `null` when `full` is no tree view. */
export const treeLeavesOf = (full: readonly number[]): readonly number[] | null => featureByView.get(full)?.treeLeavesOf(full) ?? null;

/** Turns hit rows of {@link treeLeavesOf} `full` into rows of `full`; a hit under a closed parent gets row -1. */
export function treeHitsToView(matches: SearchMatch[], full: readonly number[]): void {
  featureByView.get(full)?.treeHitsToView(matches, full);
}

/** The tree view `full` flattened again under `expanded`; `null` when `full` is no tree view. */
export function reflattenTreeView(full: readonly number[], expanded: ExpandedState): number[] | null {
  const feature = featureByView.get(full);
  return feature ? registerTreeView(feature.reflattenTreeView(full, expanded), feature) : null;
}

/** Whether the row `rowId` of the tree view `full` can open; `null` when `full` is no tree view. */
export const treeRowHasChildren = (full: readonly number[], rowId: string): boolean | null => featureByView.get(full)?.treeRowHasChildren(full, rowId) ?? null;

/** Each parent of the tree behind the view `full` with its 1-based level; `null` when `full` is no tree view. */
export const treeParentLevels = (full: readonly number[]): Array<readonly [string, number]> | null => featureByView.get(full)?.treeParentLevels(full) ?? null;

/** The row ids of the parents of `rowId` in the tree view `full`, nearest first; `null` when `full` is no tree view or does not hold the row. */
export const treeAncestorIds = (full: readonly number[], rowId: string): string[] | null => featureByView.get(full)?.treeAncestorIds(full, rowId) ?? null;

/** Asks again for the failed list of the open parent `rowId` of the server tree view `full`; `false` when it is no such parent. */
export const retryServerTreeParent = (full: readonly number[], rowId: string): boolean => featureByView.get(full)?.retryServerTreeParent(full, rowId) ?? false;

/** The child list status of `viewRow` in the server tree view `full`. */
export const serverTreeStatusAt = (full: readonly number[], viewRow: number): "loading" | "failed" | undefined => featureByView.get(full)?.serverTreeStatusAt(full, viewRow);

type HeldState = Pick<DataGridStoreState, "filterState" | "searchText" | "groupMode" | "serverGroupLayout">;

/** Whether the parent at `viewRow` of the full view `full` is held open; a server tree parent whose list failed stays toggleable, so its toggle retries. */
export function treeRowHeldOpen(s: HeldState, full: readonly number[], viewRow: number): boolean {
  return treeParentsHeldOpen(s) && serverTreeStatusAt(full, viewRow) !== "failed";
}

/** Whether every tree parent shows open whatever `expanded` says: under a filter, and under a search of a server tree. */
export function treeParentsHeldOpen(s: HeldState): boolean {
  return s.filterState.length > 0 || (s.groupMode === "server" && s.serverGroupLayout?.tree !== undefined && s.searchText.trim() !== "");
}

/** Indent steps a tree row at `level` shows: at most 31, so deeper rows keep their true `aria-level` without the indent. */
export const treeIndentSteps = (level: number): number => Math.min(Math.max(level - 1, 0), 31);

type WarnOnce = (key: string, message: string) => void;

/** The parent id of `row`; a throw warns once and makes the row a root. */
export function parentIdOf<TData>(getParentId: (row: TData, index: number) => string | null | undefined, row: TData, index: number, warnOnce: WarnOnce): string | null | undefined {
  try {
    return getParentId(row, index);
  } catch (error) {
    if (process.env.NODE_ENV !== "production") warnOnce("tree parent id threw", `getParentId threw for data row ${index}, so the row renders as a root. Catch the error inside getParentId and return null for a root row: ${toSafeText(error)}`);
    return null;
  }
}
