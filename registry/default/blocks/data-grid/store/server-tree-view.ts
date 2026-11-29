import type { ServerTreeLayout } from "../group-types";
import type { RowIndexCache } from "./row-index";
import type { DataGridStoreState } from "./types";
import { treeViewShape } from "./tree-shape";
import { registerViewShape } from "./view-shape";
// file-local declaration, so the literal below typechecks in consumers without @types/node
declare const process: { env: { NODE_ENV?: string | undefined } };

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
  const { level, posInSet, setSize, expandable, expanded, parentViewRow, childCount, status, failure = childCount } = layout;
  if ([level, posInSet, setSize, expandable, expanded, parentViewRow, childCount, status, failure].some((array) => array?.length !== length)) return "every array needs one entry per row of data";
  for (let row = 0; row < length; row++) {
    const parent = parentViewRow[row]!;
    const depth = level[row]!;
    if (depth < 1 || posInSet[row]! < 1 || posInSet[row]! > setSize[row]!) return "level and posInSet count from 1, and posInSet stays within setSize";
    if (depth === 1 ? parent !== -1 : parent < 0 || parent >= row || level[parent] !== depth - 1) return "a child row needs a parent row above it, one level up";
  }
  return null;
}

/** The server tree view of `data`, which the hook laid out in view order; `null` leaves the rows flat. */
export function computeServerTreeView(data: readonly unknown[], input: ServerTreeInput): number[] | null {
  const { layout } = input;
  const cached = builtByLayout.get(layout);
  if (cached?.data === data) return cached.viewIndex;
  const invalid = invalidReason(layout, data.length);
  if (invalid) {
    if (process.env.NODE_ENV !== "production") input.warn("server tree invalid", `the groupLayout tree is invalid (${invalid}), so the grid shows the rows flat. Pass the groupLayout that useDataGridServerRows returns.`);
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

/** The children of the row `rowId` of the server tree view `full`, -1 while unknown; `null` when `full` is no server tree view. */
export function serverTreeChildCount(full: readonly number[], rowId: string): number | null {
  const built = builtByView.get(full);
  if (!built) return null;
  const row = built.idToIndex.get(rowId);
  return row === undefined ? 0 : built.layout.childCount[row]!;
}

/** Asks again for the failed list of the open parent `rowId` of the server tree view `full`; `false` when it is no such parent. */
export function retryServerTreeParent(full: readonly number[], rowId: string): boolean {
  const built = builtByView.get(full);
  const row = built?.idToIndex.get(rowId);
  if (!built?.layout.retry || row === undefined || built.layout.status[row] !== "failed" || built.layout.expanded[row] !== 1) return false;
  built.layout.retry(rowId);
  return true;
}

/** The child list status of `viewRow` in the server tree view `full`. */
export function serverTreeStatusAt(full: readonly number[], viewRow: number): "loading" | "failed" | undefined {
  return builtByView.get(full)?.layout.status[viewRow];
}

/** Whether the parent at `viewRow` of the full view `full` is held open; a server tree parent whose list failed stays toggleable, so its toggle retries. */
export function treeRowHeldOpen(s: Pick<DataGridStoreState, "filterState" | "searchText" | "groupMode" | "serverGroupLayout">, full: readonly number[], viewRow: number): boolean {
  return treeParentsHeldOpen(s) && serverTreeStatusAt(full, viewRow) !== "failed";
}

/** Whether every tree parent shows open whatever `expanded` says: under a filter, and under a search of a server tree. */
export function treeParentsHeldOpen(s: Pick<DataGridStoreState, "filterState" | "searchText" | "groupMode" | "serverGroupLayout">): boolean {
  return s.filterState.length > 0 || (s.groupMode === "server" && s.serverGroupLayout?.tree !== undefined && s.searchText.trim() !== "");
}
