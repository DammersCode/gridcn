import { reportCallbackErrorOnce, type ServerTreeLayout } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import type { GroupList, GroupStore, RowsList, TreeStore } from "./group-lists";
import { checkTreeShift, clearKeptElsewhere, landTreeAnswer } from "./tree-lists";
// file-local declaration, so the literal below typechecks in consumers without @types/node
declare const process: { env: { NODE_ENV?: string | undefined } };

type Rows<TData> = readonly (TData | undefined)[];
type Warn = (kind: string, message: string) => void;

export const EMPTY_TREE: ServerTreeLayout = { level: new Int32Array(0), posInSet: new Int32Array(0), setSize: new Int32Array(0), expandable: new Uint8Array(0), expanded: new Uint8Array(0), parentViewRow: new Int32Array(0), childCount: new Int32Array(0), status: [] };

/** Readies a tree list for an answer: clears an open parent that moved in from another list; the failure for rows that shifted twice. */
export function checkTreeAnswer<TData>(store: TreeStore<TData>, list: RowsList<TData>, block: number, rows: Rows<TData>, start: number): Error | null {
  clearKeptElsewhere(store, list, rows, start);
  return checkTreeShift(store, list, block, rows) === "failed" ? new TypeError("fetchRows answered tree rows that shifted twice since the last reload; make the row order of each list total") : null;
}

type TreeBlock<TData> = { block: number; rows: Rows<TData>; start: number; total: number | undefined; stamp: number; keep: (existing: TData, offset: number) => boolean; warn: Warn; getParentId?: ((row: TData, index: number) => string | null | undefined) | undefined };

/** Lands a block of a tree list and counts the leaves from the top list; in development, warns on a row filed under another parent than the requested one. */
export function landTreeBlock<TData>(store: GroupStore<TData>, list: GroupList<TData>, answer: TreeBlock<TData>): void {
  const { rows, start, warn, getParentId } = answer;
  landTreeAnswer(store, list, answer);
  if (list.id === "") store.leafCount = list.count;
  if (process.env.NODE_ENV === "production" || !getParentId) return;
  const parentOf = (row: TData, index: number): string | null | undefined => {
    try {
      return getParentId(row, index);
    } catch (error) {
      reportCallbackErrorOnce(warn, "getParentId", "getParentId threw, so the row is filed under the requested parent:", error, "[data-grid-server]");
      return list.parentId;
    }
  };
  if (rows.some((row, index) => row !== undefined && (parentOf(row, start + index) || null) !== (list.parentId ?? null))) warn("tree-parent", "fetchRows answered a row whose getParentId names another parent than the one requested; the grid files it under the requested parent. Answer with the children of tree.parentId only, or fix getParentId");
}
