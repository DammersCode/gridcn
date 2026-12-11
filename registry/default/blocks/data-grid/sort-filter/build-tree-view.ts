import type { FilterJoinOperator, FilterNode, SortSpec } from "../types";
import type { OpenTest } from "../store/group-state";
import type { TreeIndex } from "../store/tree-index";
import { buildViewIndex, sortRows, type CellAccessor } from "./build-view-index";
import { hasActiveFilters } from "./filter-tree";

/**
 * Sibling lists of the kept rows, each in display order. The list of data index `i` is
 * `list[start[i]..start[i + 1]]`; the roots sit in the slot after the last row (`start[n]..start[n + 1]`).
 * It depends on the rows, the filter, the sorts, and the tree, never on the expanded state, so a toggle reuses it.
 */
export type TreeSiblings = {
  readonly start: Int32Array;
  readonly list: Int32Array;
  /** Whether a filter is active; its kept parents render open. */
  readonly revealed: boolean;
};

export type TreeSiblingsOptions = {
  /** Server-sorted views pass `[]` (siblings keep data order); read `viewSorts`, not the raw sort state. */
  sorts: readonly SortSpec[];
  /** Read `viewFilters`: it is empty under a server filter. */
  filters: readonly FilterNode[];
  /** True when any filter narrows the rows, also under a server filter. Defaults to {@link hasActiveFilters} of `filters`. */
  filterActive?: boolean | undefined;
  filterJoin?: FilterJoinOperator | undefined;
  /** `"server"` keeps every loaded row: the server sends the matches plus their ancestors. */
  filterMode?: "client" | "server" | undefined;
};

/**
 * Filter, add the ancestors of every match, then order each sibling list among itself with the
 * view's stable multi-column comparator. An unloaded (`undefined`) row is a root; a client filter drops it.
 */
export function buildTreeSiblings(rows: readonly unknown[], accessor: CellAccessor, tree: TreeIndex, options: TreeSiblingsOptions): TreeSiblings {
  const n = rows.length;
  const { parentIndex } = tree;
  const revealed = options.filterActive ?? hasActiveFilters(options.filters);
  const kept = new Uint8Array(n);

  if (options.filters.length > 0 && options.filterMode !== "server") {
    const matches = buildViewIndex(n, accessor, { sorts: [], filters: options.filters, filterJoin: options.filterJoin });
    for (const row of matches) if (rows[row] !== undefined) kept[row] = 1;
    for (const row of matches) {
      if (rows[row] === undefined) continue;
      for (let ancestor = (parentIndex[row] ?? -1); ancestor !== -1 && kept[ancestor] === 0; ancestor = (parentIndex[ancestor] ?? -1)) kept[ancestor] = 1;
    }
  } else {
    kept.fill(1);
  }

  const start = new Int32Array(n + 2);
  const keptRows: number[] = [];
  for (let i = 0; i < n; i++) {
    if (kept[i] === 0) continue;
    const parent = (parentIndex[i] ?? -1);
    const slot = (parent === -1 ? n : parent) + 1;
    start[slot] = (start[slot] ?? 0) + 1;
    keptRows.push(i);
  }
  for (let at = 0; at <= n; at++) start[at + 1] = (start[at + 1] ?? 0) + (start[at] ?? 0);
  const fill = start.slice(0, n + 1);
  const list = new Int32Array(keptRows.length);
  for (const row of options.sorts.length > 0 ? sortRows(keptRows, n, accessor, options.sorts) : keptRows) {
    const parent = (parentIndex[row] ?? -1);
    const group = parent === -1 ? n : parent;
    const slot = fill[group] ?? 0;
    fill[group] = slot + 1;
    list[slot] = row;
  }
  return { start, list, revealed };
}

/**
 * The flattened tree. Entry `k` of every array describes view row `k`; `viewIndex[k]` is a data index (always 0 or above).
 * `level` is 1-based, `posInSet` is 1-based, `setSize` counts the siblings. `expandable` and `expanded` are 0 or 1:
 * a row is expandable when it has a kept child and expanded when those children follow it. `parentViewRow` is -1 for a root.
 */
export type TreeView = {
  viewIndex: number[];
  level: Int32Array;
  posInSet: Int32Array;
  setSize: Int32Array;
  expandable: Uint8Array;
  expanded: Uint8Array;
  parentViewRow: Int32Array;
};

/**
 * Depth-first walk of `siblings` that skips collapsed subtrees. While a filter is active every kept parent is open
 * and `expanded` is not read, so the path to a match shows. Iterative: a deep chain cannot overflow the stack.
 */
export function flattenTree(siblings: TreeSiblings, isOpen: OpenTest, rowId: (dataIndex: number) => string, rowAt?: (dataIndex: number) => unknown): TreeView {
  const { start, list, revealed } = siblings;
  const n = start.length - 2;
  const size = list.length;
  const level = new Int32Array(size);
  const posInSet = new Int32Array(size);
  const setSize = new Int32Array(size);
  const expandable = new Uint8Array(size);
  const expandedFlag = new Uint8Array(size);
  const parentViewRow = new Int32Array(size);
  const viewIndex: number[] = [];
  const rangeStart: number[] = [(start[n] ?? 0)];
  const rangeCursor: number[] = [(start[n] ?? 0)];
  const rangeEnd: number[] = [(start[n + 1] ?? 0)];
  const rangeParent: number[] = [-1];
  while (rangeCursor.length > 0) {
    const top = rangeCursor.length - 1;
    const cursor = (rangeCursor[top] ?? 0);
    if (cursor === rangeEnd[top]) {
      rangeStart.pop();
      rangeCursor.pop();
      rangeEnd.pop();
      rangeParent.pop();
      continue;
    }
    rangeCursor[top] = cursor + 1;
    const row = (list[cursor] ?? 0);
    const view = viewIndex.length;
    viewIndex.push(row);
    level[view] = rangeCursor.length;
    posInSet[view] = cursor + 1 - (rangeStart[top] ?? 0);
    setSize[view] = (rangeEnd[top] ?? 0) - (rangeStart[top] ?? 0);
    parentViewRow[view] = (rangeParent[top] ?? -1);
    if ((start[row + 1] ?? 0) === (start[row] ?? 0)) continue;
    expandable[view] = 1;
    if (!revealed && !isOpen(rowId(row), rangeCursor.length, rowAt?.(row))) continue;
    expandedFlag[view] = 1;
    rangeStart.push((start[row] ?? 0));
    rangeCursor.push((start[row] ?? 0));
    rangeEnd.push((start[row + 1] ?? 0));
    rangeParent.push(view);
  }

  const count = viewIndex.length;
  return {
    viewIndex,
    level: level.subarray(0, count),
    posInSet: posInSet.subarray(0, count),
    setSize: setSize.subarray(0, count),
    expandable: expandable.subarray(0, count),
    expanded: expandedFlag.subarray(0, count),
    parentViewRow: parentViewRow.subarray(0, count),
  };
}
