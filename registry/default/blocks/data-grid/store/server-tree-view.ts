import type { ServerTreeLayout } from "../group-types";
import type { RowIndexCache } from "./row-index";
import { treeViewShape } from "./tree-shape";
import { registerViewShape } from "./view-shape";

/** What a server tree rebuild reads: the hook's layout and the row ids of `data`. */
export type ServerTreeInput = {
  layout: ServerTreeLayout;
  getRowId: (row: unknown, index: number) => string;
  rowIndexCache: RowIndexCache;
  warn: (key: string, message: string) => void;
};

type Built = { data: readonly unknown[]; viewIndex: number[]; idToIndex: ReadonlyMap<string, number> };

const builtByLayout = new WeakMap<ServerTreeLayout, Built>();
const builtByView = new WeakMap<readonly number[], { layout: ServerTreeLayout; idToIndex: ReadonlyMap<string, number> }>();

/** Why `layout` cannot describe `length` rows, or `null` when it can. */
function invalidReason(layout: ServerTreeLayout, length: number): string | null {
  const { level, posInSet, setSize, expandable, expanded, parentViewRow, status } = layout;
  if ([level, posInSet, setSize, expandable, expanded, parentViewRow, status].some((array) => array?.length !== length)) return "every array needs one entry per row of data";
  for (let row = 0; row < length; row++) {
    const parent = parentViewRow[row]!;
    const depth = level[row]!;
    if (depth < 1 || posInSet[row]! < 1 || posInSet[row]! > setSize[row]!) return "level and posInSet count from 1, and posInSet stays within setSize";
    if (depth === 1 ? parent !== -1 : parent < 0 || parent >= row || level[parent] !== depth - 1) return "a child row needs a parent row above it, one level up";
  }
  return null;
}

/**
 * The view of a server tree: `data` is in view order, so each view row is its own data index. The core builds no tree;
 * it registers the layout's hierarchy as the view shape. `null` leaves the rows flat after a development warning.
 */
export function computeServerTreeView(data: readonly unknown[], input: ServerTreeInput): number[] | null {
  const { layout } = input;
  const cached = builtByLayout.get(layout);
  if (cached?.data === data) return cached.viewIndex;
  const invalid = invalidReason(layout, data.length);
  if (invalid) {
    input.warn("server tree invalid", `the groupLayout tree is invalid (${invalid}), so the grid shows the rows flat`);
    return null;
  }
  const viewIndex = Array.from({ length: data.length }, (_, row) => row);
  const idToIndex = input.rowIndexCache.resolve(data, input.getRowId);
  const rowId = (dataIndex: number) => input.getRowId(data[dataIndex], dataIndex);
  registerViewShape(viewIndex, treeViewShape({ viewIndex, ...layout }, rowId, idToIndex));
  builtByLayout.set(layout, { data, viewIndex, idToIndex });
  builtByView.set(viewIndex, { layout, idToIndex });
  return viewIndex;
}

/** Whether the row `rowId` of the server tree view `full` can open; `null` when `full` is no server tree view. */
export function serverTreeRowHasChildren(full: readonly number[], rowId: string): boolean | null {
  const built = builtByView.get(full);
  if (!built) return null;
  const row = built.idToIndex.get(rowId);
  return row !== undefined && built.layout.expandable[row] === 1;
}
