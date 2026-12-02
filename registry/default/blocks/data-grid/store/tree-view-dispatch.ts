import type { ExpandedState } from "../group-types";
import type { FilterNode, SortSpec } from "../types";
import type { CellAccessor } from "../sort-filter/build-view-index";
import type { SearchMatch } from "../sort-filter/find-search-matches";
import { buildTreeSiblings, flattenTree, type TreeSiblings } from "../sort-filter/build-tree-view";
import { EXPANDED, NO_GROUPS } from "./group-state";
import type { RowIndexCache } from "./row-index";
import { serverTreeRowHasChildren } from "./server-tree-view";
import { buildTreeIndex, type TreeIndex } from "./tree-index";
import { treeViewShape } from "./tree-shape";
import type { DataGridStoreState } from "./types";
import { registerViewShape } from "./view-shape";
// file-local declaration, so the literal below typechecks in consumers without @types/node
declare const process: { env: { NODE_ENV?: string | undefined } };

/** What a tree rebuild reads besides the rows, the sorts, and the filters. */
export type TreeInput = {
  getParentId: (row: unknown, index: number) => string | null | undefined;
  getRowId: (row: unknown, index: number) => string;
  rowIndexCache: RowIndexCache;
  /** True while any filter is set, also under `filterMode="server"`: the kept parents then render open. */
  filterActive: boolean;
  warn: (key: string, message: string) => void;
};

type TreeGroupingState = Pick<DataGridStoreState, "getParentId" | "getRowId" | "filterState" | "totalRowCount" | "expanded" | "dataWrite" | "groupMode" | "serverGroupLayout">;

/** The tree a rebuild applies; `null` without `getParentId`, and for a window of a larger result that no server tree lays out. */
export function treeGroupingOf(s: TreeGroupingState, warn: (key: string, message: string) => void) {
  const { getParentId } = s;
  if (!getParentId) return null;
  const layout = s.groupMode === "server" ? s.serverGroupLayout?.tree : undefined;
  if (layout) return { groupBy: NO_GROUPS, expanded: s.expanded, warn, serverTree: { layout, getRowId: s.getRowId, rowIndexCache: s.dataWrite.rowIndexCache, warn } };
  if (s.totalRowCount !== undefined) {
    if (process.env.NODE_ENV !== "production") warn("tree window", "getParentId needs every row on the client: with totalRowCount (a server or lazy source) the grid shows the rows flat. Hold every row in data, or pass getParentId and hasChildren to useDataGridServerRows.");
    return null;
  }
  const tree: TreeInput = { getParentId, getRowId: s.getRowId, rowIndexCache: s.dataWrite.rowIndexCache, filterActive: s.filterState.length > 0, warn };
  return { groupBy: NO_GROUPS, expanded: s.expanded, warn, tree };
}

type TreeBuild = { siblings: TreeSiblings; parentIndex: Int32Array; rowId: (dataIndex: number) => string; idToIndex: ReadonlyMap<string, number>; leaves?: number[] | undefined };

const buildsByView = new WeakMap<readonly number[], TreeBuild>();

function flattenAndRegister(build: TreeBuild, expanded: ExpandedState): number[] {
  const tree = flattenTree(build.siblings, expanded, build.rowId);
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
  const index = buildTreeIndex(data, { idToIndex, getParentId: input.getParentId, warnOnce: input.warn });
  indexByData.set(data, { index, idToIndex, getParentId: input.getParentId });
  return index;
}

/** The full tree view of `data`: filter with the ancestors of each match, sort each sibling list, flatten under `expanded`. */
export function computeTreeView(data: readonly unknown[], accessor: CellAccessor, sorts: readonly SortSpec[], filters: readonly FilterNode[], expanded: ExpandedState, input: TreeInput): number[] {
  const idToIndex = input.rowIndexCache.resolve(data, input.getRowId);
  const index = treeIndexOf(data, idToIndex, input);
  const siblings = buildTreeSiblings(data, accessor, index, { sorts, filters, filterActive: input.filterActive });
  return flattenAndRegister({ siblings, parentIndex: index.parentIndex, rowId: (dataIndex) => input.getRowId(data[dataIndex], dataIndex), idToIndex }, expanded);
}

/** The tree view `full` flattened again under `expanded` with its sibling lists; `null` when `full` is no tree view. */
export function reflattenTreeView(full: readonly number[], expanded: ExpandedState): number[] | null {
  const build = buildsByView.get(full);
  return build ? flattenAndRegister(build, expanded) : null;
}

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
  return dataIndex === undefined ? 0 : build.siblings.start[dataIndex + 1]! - build.siblings.start[dataIndex]!;
}

/** Every row the tree view `full` keeps, in view order with each parent open; `null` when `full` is no tree view. */
export function treeLeavesOf(full: readonly number[]): readonly number[] | null {
  const build = buildsByView.get(full);
  if (!build) return null;
  build.leaves ??= flattenTree(build.siblings, EXPANDED, build.rowId).viewIndex;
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

/** Each parent of the tree behind the view `full` with its 1-based level, also a parent a filter hides; `null` when `full` is no tree view. */
export function treeParentLevels(full: readonly number[]): Array<readonly [string, number]> | null {
  const build = buildsByView.get(full);
  if (!build) return null;
  const { parentIndex } = build;
  const levels = new Int32Array(parentIndex.length);
  const chain: number[] = [];
  const levelOf = (row: number): number => {
    for (let at = row; at !== -1 && levels[at] === 0; at = parentIndex[at] ?? -1) chain.push(at);
    for (let at = chain.pop(); at !== undefined; at = chain.pop()) {
      const parent = parentIndex[at] ?? -1;
      levels[at] = parent === -1 ? 1 : (levels[parent] ?? 0) + 1;
    }
    return levels[row] ?? 0;
  };
  const seen = new Uint8Array(parentIndex.length);
  const parents: Array<readonly [string, number]> = [];
  for (const parent of parentIndex) {
    if (parent === -1 || seen[parent] === 1) continue;
    seen[parent] = 1;
    parents.push([build.rowId(parent), levelOf(parent)]);
  }
  return parents;
}

/** The row ids of the parents of `rowId` in the tree view `full`, nearest first; `null` when `full` is no tree view or does not hold the row. */
export function treeAncestorIds(full: readonly number[], rowId: string): string[] | null {
  const build = buildsByView.get(full);
  const dataIndex = build?.idToIndex.get(rowId);
  if (!build || dataIndex === undefined) return null;
  const ids: string[] = [];
  for (let parent = build.parentIndex[dataIndex]!; parent !== -1; parent = build.parentIndex[parent]!) ids.push(build.rowId(parent));
  return ids;
}
