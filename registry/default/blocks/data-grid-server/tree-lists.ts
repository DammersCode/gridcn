import type { DataChange, FilterNode } from "@/registry/default/blocks/data-grid/data-grid";
import { expandedTest, hasActiveFilters, reportCallbackErrorOnce, type ExpandedRule, type ExpandedState, type ServerTreeLayout, isThenable } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { blockOf, landRows, treeListId, type GroupList, type GroupStore, type GroupView, type RowsList, type TreeStore } from "./group-lists";
import { MAX_PARENT_ID_LENGTH } from "./parent-id-limit";
import { MAX_ROW_COUNT } from "./read-answer";
// file-local declaration, so the literal below typechecks in consumers without @types/node
declare const process: { env: { NODE_ENV?: string | undefined } };

export { MAX_PARENT_ID_LENGTH };
/** Deepest level a tree lays out; a row at this level never opens. */
export const MAX_TREE_DEPTH = 256;

/** Tree options of `useDataGridServerRows`: pass both or neither. A tree also needs an empty `spec.groupBy`, and `tree={treeData}` on the grid. */
export type UseDataGridServerRowsTreeOptions<TData> =
  | {
      /** The parent row id of a row; `null`, `undefined`, or `""` is a root. The grid files every row under the list it came in, and warns once in development when this names another parent. */
      getParentId: (row: TData, index: number) => string | null | undefined;
      /**
       * Whether a row can open: `false` or `undefined` is a leaf, `true` opens with one placeholder row until its children land,
       * and a number is the child count that sizes the placeholder rows. Reflect the current spec: a parent that a filter empties is a leaf.
       */
      hasChildren: (row: TData) => boolean | number | undefined;
    }
  | { getParentId?: undefined; hasChildren?: undefined };

/** Whether the options lay the rows out as a tree; read once per hook, so the choice holds for its life. */
export const treeEnabled = (options: { hasChildren?: unknown; getParentId?: unknown }) => options.hasChildren !== undefined && options.getParentId !== undefined;

export function treeListFor<TData>(store: GroupStore<TData>, parentId: string): RowsList<TData> {
  const id = treeListId(parentId);
  const found = store.lists.get(id);
  if (found?.kind === "rows") return found;
  const list: RowsList<TData> = { id, path: [], parentId, kind: "rows", count: null, entries: [], blocks: new Map(), conflicts: 0 };
  store.lists.set(id, list);
  return list;
}

/** Placeholder rows of a parent from its `hasChildren` answer: 0 for a leaf. */
export function childHint(answer: unknown): number {
  if (answer === true) return 1;
  if (typeof answer !== "number" || Number.isNaN(answer)) return 0;
  return Math.min(Math.max(0, Math.floor(answer)), MAX_ROW_COUNT);
}

export type TreeLayoutOptions<TData> = {
  isOpen: ServerOpenTest;
  statusOf: (listId: string) => "loading" | "failed" | undefined;
  /** The sequence number of the latest failure of a list; 0 for none. */
  failureOf?: ((listId: string) => number) | undefined;
  hasChildren: (row: TData) => unknown;
  /** While a filter or search is set, every parent opens: the server answered it for a matching descendant. */
  openAll: boolean;
  topWindow?: { start: number; end: number } | undefined;
  cap?: number | undefined;
  onCapped?: (() => void) | undefined;
  warn: (kind: string, message: string) => void;
};

type Frame<TData> = { list: RowsList<TData>; offset: number; end: number; parentRow: number; id: string | null; first: number; size: number; refused: number };

/** Lays the open tree lists out as view rows, depth first without recursion; a row already on its own path is left out. */
export function layoutTreeView<TData>(store: TreeStore<TData>, options: TreeLayoutOptions<TData>): GroupView<TData> & { tree: ServerTreeLayout } {
  const { isOpen, statusOf, openAll, topWindow, cap = MAX_ROW_COUNT, onCapped, warn } = options;
  const { idOf } = store.tree;
  const view: GroupView<TData> = { data: [], slots: [], owners: [], offsets: [], leafCount: 0, holes: 0 };
  const level: number[] = [];
  const posInSet: number[] = [];
  const setSize: number[] = [];
  const expandable: number[] = [];
  const expanded: number[] = [];
  const parentViewRow: number[] = [];
  const childCount: number[] = [];
  const status: ("loading" | "failed" | undefined)[] = [];
  const failure: number[] = [];
  const top = store.lists.get("");
  view.leafCount = top?.count ?? 0;
  const ancestors = new Set<string>();
  const placed = new Set<string>();
  const stack: Frame<TData>[] = [];
  if (top?.count) {
    const first = topWindow?.start ?? 0;
    const end = topWindow ? Math.min(top.count, topWindow.end) : top.count;
    stack.push({ list: top, offset: first, end, parentRow: -1, id: null, first, size: Math.max(0, end - first), refused: 0 });
  }
  const refusedUnder = new Map<number, number>();
  let capped = false;
  for (let frame = stack.at(-1); frame !== undefined; frame = stack.at(-1)) {
    if (frame.offset >= frame.end) {
      stack.pop();
      if (frame.id !== null) ancestors.delete(frame.id);
      continue;
    }
    if (view.data.length >= cap) {
      capped = true;
      break;
    }
    const { list } = frame;
    const offset = frame.offset++;
    const row = list.entries[offset];
    const id = row === undefined ? null : idOf(row, offset);
    if (id !== null && (ancestors.has(id) || placed.has(id))) {
      frame.refused++;
      refusedUnder.set(frame.parentRow, (refusedUnder.get(frame.parentRow) ?? 0) + 1);
      if (process.env.NODE_ENV === "production") continue;
      if (ancestors.has(id)) warn("tree-cycle", `the row ${JSON.stringify(id.slice(0, 64))} came back in the list of its own descendant; the grid leaves it out. Make each answer hold the children of the requested parent only`);
      else warn("tree-duplicate", `the row ${JSON.stringify(id.slice(0, 64))} came back under a second parent; the grid shows it under the first one only. Give each row one parent`);
      continue;
    }
    if (id !== null) placed.add(id);
    const viewRow = view.data.length;
    view.data.push(row);
    view.owners.push(list);
    view.offsets.push(offset);
    level.push(stack.length);
    posInSet.push(offset + 1 - frame.first - frame.refused);
    setSize.push(frame.size);
    parentViewRow.push(frame.parentRow);
    if (row === undefined || id === null) {
      view.holes++;
      expandable.push(0);
      expanded.push(0);
      childCount.push(0);
      status.push(undefined);
      failure.push(0);
      continue;
    }
    const childList = store.lists.get(treeListId(id));
    const hint = childList?.count ?? hintOf(options, row, warn);
    const count = Math.abs(hint);
    const opens = count > 0 && openable(id, stack.length, warn);
    const shown = opens ? statusOf(treeListId(id)) : undefined;
    const open = opens && (openAll || isOpen(id, stack.length, row)) && !(shown === "failed" && !childList?.blocks.size);
    expandable.push(opens ? 1 : 0);
    expanded.push(open ? 1 : 0);
    childCount.push(hint < 0 ? -1 : count);
    status.push(shown);
    failure.push(shown === "failed" ? (options.failureOf?.(treeListId(id)) ?? 0) : 0);
    if (!open) continue;
    const children = childList ?? treeListFor(store, id);
    ancestors.add(id);
    stack.push({ list: children, offset: 0, end: count, parentRow: viewRow, id, first: 0, size: count, refused: 0 });
  }
  if (capped) onCapped?.();
  // A refusal is known only when its frame reaches it: a sibling's subtree can place the row first.
  if (refusedUnder.size > 0)
    parentViewRow.forEach((parent, row) => {
      const size = setSize[row];
      if (size !== undefined) setSize[row] = size - (refusedUnder.get(parent) ?? 0);
    });
  const tree: ServerTreeLayout = {
    level: Int32Array.from(level),
    posInSet: Int32Array.from(posInSet),
    setSize: Int32Array.from(setSize),
    expandable: Uint8Array.from(expandable),
    expanded: Uint8Array.from(expanded),
    parentViewRow: Int32Array.from(parentViewRow),
    childCount: Int32Array.from(childCount),
    status,
    failure: Int32Array.from(failure),
  };
  return { ...view, tree };
}

/** The placeholder rows of a parent whose list has not landed; negative while `hasChildren` gave no count. */
function hintOf<TData>(options: TreeLayoutOptions<TData>, row: TData, warn: TreeLayoutOptions<TData>["warn"]): number {
  try {
    const answer = options.hasChildren(row);
    if (process.env.NODE_ENV !== "production" && isThenable(answer)) warn("has-children-promise", "hasChildren returned a promise, so the row shows as a leaf. Return a boolean or a count synchronously, for example from a field that the server sends with the row");
    return answer === true ? -1 : childHint(answer);
  } catch (error) {
    reportCallbackErrorOnce(warn, "hasChildren", "hasChildren threw, so the row shows as a leaf:", error, "[data-grid-server]");
    return 0;
  }
}

function openable(id: string, depth: number, warn: TreeLayoutOptions<unknown>["warn"]): boolean {
  if (id.length > MAX_PARENT_ID_LENGTH) {
    if (process.env.NODE_ENV !== "production") warn("tree-id-length", `a parent row id is longer than ${MAX_PARENT_ID_LENGTH} characters, so the row shows as a leaf. Keep the row ids of parents at ${MAX_PARENT_ID_LENGTH} characters or fewer`);
    return false;
  }
  if (depth >= MAX_TREE_DEPTH) {
    if (process.env.NODE_ENV !== "production") warn("tree-depth", `the tree is deeper than ${MAX_TREE_DEPTH} levels, so the rows at that level show as leaves. Keep the tree at ${MAX_TREE_DEPTH} levels or fewer`);
    return false;
  }
  return true;
}

/** The lists a settled save reloads: each written row's list, and both parents' lists and their holders on a parent change. */
export function treeSaveLists<TData>(changes: readonly DataChange<TData>[], index: ReadonlyMap<string, { list: GroupList<TData> }>, parentOf: (row: TData, rowId: string) => string | null): Set<string> | "all" {
  const lists = new Set<string>();
  const holder = (rowId: string) => index.get(rowId)?.list.id;
  for (const change of changes) {
    for (const op of change.ops) {
      if (op.type !== "update") return "all";
      const at = index.get(op.rowId);
      if (!at) return "all";
      lists.add(at.list.id);
      const before = at.list.parentId ?? null;
      const after = parentOf(op.row, op.rowId);
      if (after === before) continue;
      for (const parent of [before, after]) {
        lists.add(parent === null ? "" : treeListId(parent));
        const above = parent === null ? undefined : holder(parent);
        if (above !== undefined) lists.add(above);
      }
    }
  }
  return lists;
}

type Failures = Map<string, { listId: string }>;

const parentOfList = (listId: string): string | null => (listId.startsWith("tree:") ? listId.slice(5) : null);

/** Whether a group or tree parent is open. A reader that knows only the row id gets the default the last layout of that row gave. */
export type ServerOpenTest = (rowId: string, level?: number, row?: unknown) => boolean;

/**
 * The open test of `expanded` for the server lists. A laid row passes its level and row, and records its default in `defaults`;
 * a reader without them reads it there, and a row never laid out reads as closed by default.
 */
export function serverOpenTest(expanded: ExpandedState, rule?: ExpandedRule, defaults: Map<string, boolean> = new Map()): ServerOpenTest {
  const ids = new Set(expanded.ids);
  if (expanded.mode === "collapsed" || expanded.mode === "expanded") {
    const open = expandedTest(expanded);
    return (rowId) => open(rowId, 1);
  }
  const byDefault = expandedTest({ ...expanded, ids: [] }, rule);
  return (rowId, level, row) => {
    if (level !== undefined) defaults.set(rowId, byDefault(rowId, level, row));
    return ids.has(rowId) !== (defaults.get(rowId) ?? false);
  };
}

const flipped = (expanded: ExpandedState, parents: readonly string[]): ExpandedState => {
  const ids = new Set(expanded.ids);
  for (const id of parents) if (!ids.delete(id)) ids.add(id);
  return { ...expanded, ids: [...ids] };
};

/** `expanded` with the parent of a failed tree list closed, so the parent shows collapsed until a retry opens it. */
export function closeFailedParent(expanded: ExpandedState, listId: string, isOpen: ServerOpenTest = serverOpenTest(expanded)): ExpandedState | null {
  const parent = parentOfList(listId);
  return parent !== null && isOpen(parent) ? flipped(expanded, [parent]) : null;
}

/** `expanded` with the parent of every failed tree list open again: a retry asks for those lists. */
export function reopenFailedParents(expanded: ExpandedState, failed: Failures, isOpen: ServerOpenTest = serverOpenTest(expanded)): ExpandedState | null {
  const parents = [...new Set([...failed.values()].flatMap(({ listId }) => parentOfList(listId) ?? []))].filter((id) => !isOpen(id));
  return parents.length === 0 ? null : flipped(expanded, parents);
}

/** Drops the failures of the tree lists whose parent is open: opening a failed parent retries its list. */
export function clearOpenFailures(failed: Failures, isOpen: ServerOpenTest): void {
  for (const [key, { listId }] of failed) {
    const parent = parentOfList(listId);
    if (parent !== null && isOpen(parent)) failed.delete(key);
  }
}

/** Whether the spec holds every tree parent open: the server answers a filter or a search with the path to each match. */
export const specHoldsParentsOpen = (spec: { filters: readonly FilterNode[]; searchText?: string | undefined }) => hasActiveFilters(spec.filters) || (spec.searchText ?? "").trim() !== "";

/** The end of a list from the lengths its blocks answered without a total: the first short block ends it, else one row past the last full block. */
export function countFromAnswers(answered: ReadonlyMap<number, number>, size: number): number {
  let firstShort = Infinity;
  let shortLength = 0;
  let lastFull = -1;
  for (const [block, length] of answered) {
    if (length >= size) lastFull = Math.max(lastFull, block);
    else if (block < firstShort) {
      firstShort = block;
      shortLength = length;
    }
  }
  return firstShort === Infinity ? (lastFull + 1) * size + 1 : firstShort * size + shortLength;
}

/** Resets a list for a refresh: the answers of the blocks that are not asked again are stale, so they no longer set its end. */
export function startRefresh<TData>(list: GroupList<TData>, keep: ReadonlyMap<string, unknown>): void {
  list.conflicts = 0;
  const { answered } = list;
  if (!answered) return;
  for (const block of Array.from(answered.keys())) if (!keep.has(`${list.id}|${block}`) || !list.blocks.has(block)) answered.delete(block);
}

type TreeAnswer<TData> = { block: number; rows: readonly (TData | undefined)[]; total: number | undefined; stamp: number; keep: (existing: TData, offset: number) => boolean; warn: (kind: string, message: string) => void };

/** Lands a block of a tree list; without `total` the count follows {@link countFromAnswers}, so the landing order never matters. */
export function landTreeAnswer<TData>(store: GroupStore<TData>, list: GroupList<TData>, answer: TreeAnswer<TData>): void {
  const { block, rows, total, stamp, keep, warn } = answer;
  let count = total;
  if (count === undefined) {
    if (process.env.NODE_ENV !== "production") warn("tree-count", "fetchRows answered a tree list without totalRowCount, so the grid counts only the rows it received. Send totalRowCount with every tree answer");
    list.answered ??= new Map();
    list.answered.set(block, rows.length);
    count = countFromAnswers(list.answered, store.blockSize);
  } else list.answered = undefined;
  landRows(store, list, block, rows, count, stamp, keep);
  // A block past the end holds no row, so it must not count as loaded. The first block of an empty list counts, or the grid asks for it forever.
  if (block > 0 && block * store.blockSize >= count) list.blocks.delete(block);
}

/** Clears an open parent kept from an evicted block of another list when it lands in `list`, so its subtree shows once. */
export function clearKeptElsewhere<TData>(store: TreeStore<TData>, list: RowsList<TData>, rows: readonly (TData | undefined)[], start: number): void {
  const { idOf } = store.tree;
  const moved = new Set(rows.flatMap((row, index) => (row !== undefined && store.lists.has(treeListId(idOf(row, start + index))) ? [idOf(row, start + index)] : [])));
  if (moved.size === 0) return;
  for (const other of store.lists.values()) {
    if (other === list) continue;
    other.entries.forEach((row, offset) => {
      if (row !== undefined && !other.blocks.has(blockOf(offset, store.blockSize)) && moved.has(idOf(row, offset))) other.entries[offset] = undefined;
    });
  }
}

/** Drops the other blocks of `list` when a landed row sits at another offset there; `"failed"` on a second shift since the last reload. */
export function checkTreeShift<TData>(store: TreeStore<TData>, list: RowsList<TData>, block: number, rows: readonly (TData | undefined)[]): "ok" | "failed" {
  const { blockSize: size } = store;
  const { idOf } = store.tree;
  const start = block * size;
  const landed = new Map<string, number>();
  rows.forEach((row, index) => row !== undefined && landed.set(idOf(row, start + index), start + index));
  const elsewhere = new Map<string, number>();
  for (const other of list.blocks.keys()) {
    if (other === block) continue;
    for (let offset = other * size; offset < Math.min((other + 1) * size, list.entries.length); offset++) {
      const row = list.entries[offset];
      const id = row === undefined ? undefined : idOf(row, offset);
      if (id !== undefined && landed.has(id)) elsewhere.set(id, offset);
    }
  }
  // An open parent kept from an evicted block is stale once its id lands at another offset.
  for (let offset = 0; offset < list.entries.length; offset++) {
    const row = list.entries[offset];
    if (row === undefined || list.blocks.has(blockOf(offset, size))) continue;
    const at = landed.get(idOf(row, offset));
    if (at !== undefined && at !== offset) list.entries[offset] = undefined;
  }
  const shifted = [...landed].some(([id, at]) => elsewhere.has(id) && elsewhere.get(id) !== at);
  if (!shifted) return "ok";
  if (list.conflicts >= 1) return "failed";
  list.conflicts++;
  list.entries = [];
  list.blocks = new Map();
  return "ok";
}

/** Drops the child lists of closed parents that never loaded a block or held no row; reopening asks for them again. */
export function dropClosedEmptyLists<TData>(store: GroupStore<TData>, inFlight: (listId: string) => boolean): void {
  for (const list of store.lists.values()) if (list.parentId !== undefined && (list.blocks.size === 0 || list.count === 0) && !store.tree?.isOpen(list.parentId) && !inFlight(list.id)) store.lists.delete(list.id);
}

/** The sequence number of the latest failure of each list in `failed`, as a lookup. */
export function latestFailures(failed: ReadonlyMap<string, { listId: string; seq: number }>): (listId: string) => number {
  const latest = new Map<string, number>();
  for (const { listId, seq } of failed.values()) latest.set(listId, Math.max(latest.get(listId) ?? 0, seq));
  return (listId) => latest.get(listId) ?? 0;
}
