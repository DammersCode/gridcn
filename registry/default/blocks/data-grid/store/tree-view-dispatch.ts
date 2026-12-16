import type { FilterNode, SortSpec } from "../types";
import type { CellAccessor } from "../sort-filter/build-view-index";
import type { SearchMatch } from "../sort-filter/find-search-matches";
import { buildTreeSiblings, flattenTree, type TreeSiblings } from "../sort-filter/build-tree-view";
import { expandedTest, NO_GROUPS, type OpenTest } from "./group-state";
import type { RowIndexCache } from "./row-index";
import { serverTreeRowHasChildren, serverTreeRowOf } from "./server-tree-view";
import { buildTreeIndex, type TreeIndex } from "./tree-index";
import { treeViewShape } from "./tree-shape";
import type { DataGridStoreState } from "./types";
import { clientSearchNarrows } from "./view-filters";
import { registerViewShape } from "./view-shape";
import { at } from "../lib/typed";
import { hasActiveFilters } from "../sort-filter/filter-tree";
// file-local declaration, so the literal below typechecks in consumers without @types/node
declare const process: { env: { NODE_ENV?: string | undefined } };

/** What a tree rebuild reads besides the rows, the sorts, and the filters. */
export type TreeInput = {
  getParentId: (row: unknown, index: number) => string | null | undefined;
  getRowId: (row: unknown, index: number) => string;
  rowIndexCache: RowIndexCache;
  /** True while any filter is set, also under `filterMode="server"`, or a search hides rows: the kept parents then render open. */
  filterActive: boolean;
  warn: (key: string, message: string) => void;
};

/** The store fields that a tree rebuild reads. */
export type TreeGroupingState = Partial<Pick<DataGridStoreState, "checkSubtree">> & Pick<DataGridStoreState, "getParentId" | "getRowId" | "filterState" | "filterMode" | "searchMode" | "searchText" | "totalRowCount" | "expanded" | "expandedRule" | "dataWrite" | "groupMode" | "serverGroupLayout">;

/** The tree a rebuild applies; `null` without `getParentId`, and for a window of a larger result that no server tree lays out. */
export function treeGroupingOf(s: TreeGroupingState, warn: (key: string, message: string) => void) {
  const { getParentId } = s;
  if (!getParentId) return null;
  const layout = s.groupMode === "server" ? s.serverGroupLayout?.tree : undefined;
  const isOpen = expandedTest(s.expanded, s.expandedRule);
  if (layout) return { groupBy: NO_GROUPS, isOpen, warn, serverTree: { layout, getRowId: s.getRowId, rowIndexCache: s.dataWrite.rowIndexCache, warn } };
  if (s.totalRowCount !== undefined) {
    if (process.env.NODE_ENV !== "production" && s.checkSubtree) warn("check subtree window", "checkSubtree needs a tree view: with totalRowCount the grid shows the rows flat and ignores it. Pass getParentId and hasChildren to useDataGridServerRows.");
    if (process.env.NODE_ENV !== "production") warn("tree window", "getParentId needs every row on the client: with totalRowCount (a server or lazy source) the grid shows the rows flat. Hold every row in data, or pass getParentId and hasChildren to useDataGridServerRows.");
    return null;
  }
  const tree: TreeInput = { getParentId, getRowId: s.getRowId, rowIndexCache: s.dataWrite.rowIndexCache, filterActive: hasActiveFilters(s.filterState) || clientSearchNarrows(s), warn };
  return { groupBy: NO_GROUPS, isOpen, warn, tree };
}

export type TreeBuild = { siblings: TreeSiblings; index: TreeIndex; parentIndex: Int32Array; rowId: (dataIndex: number) => string; rowAt: (dataIndex: number) => unknown; idToIndex: ReadonlyMap<string, number>; leaves?: number[] | undefined };

const buildsByView = new WeakMap<readonly number[], TreeBuild>();

function flattenAndRegister(build: TreeBuild, isOpen: OpenTest): number[] {
  const tree = flattenTree(build.siblings, isOpen, build.rowId, build.rowAt);
  buildsByView.set(tree.viewIndex, build);
  registerViewShape(tree.viewIndex, treeViewShape(tree, build.rowId, build.idToIndex));
  return tree.viewIndex;
}

type BuiltIndex = { index: TreeIndex; idToIndex: ReadonlyMap<string, number>; getParentId: TreeInput["getParentId"] };

const indexByData = new WeakMap<readonly unknown[], BuiltIndex>();
// A data array whose writes kept every parent id maps to the array its tree index was built from; one hop, so no chain of old arrays stays alive.
const parentsKeptFrom = new WeakMap<readonly unknown[], readonly unknown[]>();

/** Records that `next` holds the parent ids of `previous`, so the next tree build of `next` reuses the tree index of `previous`. */
export function keepTreeParents(next: readonly unknown[], previous: readonly unknown[]): void {
  const root = indexByData.has(previous) ? previous : parentsKeptFrom.get(previous);
  if (root) parentsKeptFrom.set(next, root);
}

function treeIndexOf(data: readonly unknown[], idToIndex: ReadonlyMap<string, number>, input: TreeInput): TreeIndex {
  const kept = indexByData.get(data) ?? indexByData.get(parentsKeptFrom.get(data) ?? data);
  if (kept && kept.idToIndex === idToIndex && kept.getParentId === input.getParentId) return kept.index;
  const index = buildTreeIndex(data, { idToIndex, getParentId: input.getParentId, getRowId: input.getRowId, warnOnce: input.warn });
  indexByData.set(data, { index, idToIndex, getParentId: input.getParentId });
  return index;
}

/** The full tree view of `data`: filter with the ancestors of each match, sort each sibling list, flatten under `expanded`. */
export function computeTreeView(data: readonly unknown[], accessor: CellAccessor, sorts: readonly SortSpec[], filters: readonly FilterNode[], isOpen: OpenTest, input: TreeInput): number[] {
  const idToIndex = input.rowIndexCache.resolve(data, input.getRowId);
  const index = treeIndexOf(data, idToIndex, input);
  const siblings = buildTreeSiblings(data, accessor, index, { sorts, filters, filterActive: input.filterActive });
  return flattenAndRegister({ siblings, index, parentIndex: index.parentIndex, rowId: (dataIndex) => input.getRowId(data[dataIndex], dataIndex), rowAt: (dataIndex) => data[dataIndex], idToIndex }, isOpen);
}

/** The tree view `full` flattened again under `isOpen` with its sibling lists; `null` when `full` is no tree view. */
export function reflattenTreeView(full: readonly number[], isOpen: OpenTest): number[] | null {
  const build = buildsByView.get(full);
  return build ? flattenAndRegister(build, isOpen) : null;
}

/** The client tree build behind the tree view `full`. */
export const treeBuildOf = (full: readonly number[]): TreeBuild | undefined => buildsByView.get(full);

/** Whether the row `rowId` of the tree view `full` has a kept child; `null` when `full` is no tree view. */
export function treeRowHasChildren(full: readonly number[], rowId: string): boolean | null {
  if (!buildsByView.has(full)) return serverTreeRowHasChildren(full, rowId);
  return (treeChildCount(full, rowId) ?? 0) > 0;
}

/** The kept children of the row `rowId` in the tree view `full`; `null` when `full` is no tree view. */
export function treeChildCount(full: readonly number[], rowId: string): number | null {
  const build = buildsByView.get(full);
  if (!build) return null;
  const dataIndex = build.idToIndex.get(rowId);
  return dataIndex === undefined ? 0 : at(build.siblings.start, dataIndex + 1) - at(build.siblings.start, dataIndex);
}

/** Every row the tree view `full` keeps, in view order with each parent open; `null` when `full` is no tree view. */
export function treeLeavesOf(full: readonly number[]): readonly number[] | null {
  const build = buildsByView.get(full);
  if (!build) return null;
  build.leaves ??= flattenTree(build.siblings, () => true, build.rowId).viewIndex;
  return build.leaves;
}

/** Turns hit rows of {@link treeLeavesOf} `full` into rows of `full`; a hit under a closed parent gets row -1. */
export function treeHitsToView(matches: SearchMatch[], full: readonly number[]): void {
  const leaves = treeLeavesOf(full);
  if (!leaves) return;
  // `full` is `leaves` without the rows under closed parents, in the same order.
  let viewRow = 0;
  let leaf = 0;
  for (const match of matches) {
    for (; leaf < match.row; leaf++) if (full[viewRow] === leaves[leaf]) viewRow++;
    match.row = full[viewRow] === leaves[leaf] ? viewRow : -1;
  }
}

/** The 1-based level and the data index of the row `rowId` of the tree view `full`; `null` when `full` is no tree view or does not hold the row. */
export function treeRowOf(full: readonly number[], rowId: string): { level: number; dataIndex: number } | null {
  const build = buildsByView.get(full);
  if (!build) return serverTreeRowOf(full, rowId);
  const dataIndex = build.idToIndex.get(rowId);
  if (dataIndex === undefined) return null;
  let level = 1;
  for (let parent = at(build.parentIndex, dataIndex); parent !== -1; parent = at(build.parentIndex, parent)) level++;
  return { level, dataIndex };
}

/** The row ids of the parents of `rowId` in the tree view `full`, nearest first; `null` when `full` is no tree view or does not hold the row. */
export function treeAncestorIds(full: readonly number[], rowId: string): string[] | null {
  const build = buildsByView.get(full);
  const dataIndex = build?.idToIndex.get(rowId);
  if (!build || dataIndex === undefined) return null;
  const ids: string[] = [];
  for (let parent = at(build.parentIndex, dataIndex); parent !== -1; parent = at(build.parentIndex, parent)) ids.push(build.rowId(parent));
  return ids;
}
