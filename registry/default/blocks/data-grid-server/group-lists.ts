import { groupIdOf, groupKeyText, type GroupPathSegment, type ServerAggregate, type ServerGroupSlot, type ServerPivotLayout, type ServerTreeLayout } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { at } from "@/registry/default/blocks/data-grid/data-grid-sdk-shared";
import { MAX_ROW_COUNT } from "./read-answer";
import type { ReadGroupsAnswer, ServerGroupRow } from "./read-groups-answer";
import { readPivotAnswer } from "./read-pivot-answer";

/** The children of one group: its groups of the next level, or its rows. The top level has the id `""`; a tree child list has the id `tree:<parentId>`. */
type ListBase = {
  id: string;
  path: readonly GroupPathSegment[];
  /** The parent row of a tree child list. */
  parentId?: string | undefined;
  /** Rows each block of a tree list answered without a total, by block. */
  answered?: Map<number, number> | undefined;
  /** `null` until the server answered the top level. */
  count: number | null;
  /** Loaded block index to the stamp of the latest report that kept it in view. */
  blocks: Map<number, number>;
  /** Key shifts seen since the lists were last reloaded; the second one fails the block. */
  conflicts: number;
};
export type GroupsList = ListBase & { kind: "groups"; entries: (PivotGroupRow | undefined)[] };
export type RowsList<TData> = ListBase & { kind: "rows"; entries: (TData | undefined)[] };
export type GroupList<TData> = GroupsList | RowsList<TData>;

/** A group row of a pivot store, with its pivot cells in held order. */
export type PivotGroupRow = ServerGroupRow & { cells?: Float64Array | undefined };

/** The held set of a pivot store. `pending` makes the next landing set it again. */
export type PivotHold = { layout: ServerPivotLayout | null; ids: readonly string[]; pending: boolean };

/** The row ids and open parents of a tree store: every list holds rows, and an open row shows the list `tree:<row id>`. */
type TreeHold<TData> = { idOf: (row: TData, offset: number) => string; isOpen: (rowId: string, level?: number, row?: unknown) => boolean };

/** Every list of an open or loaded group, by group id. `pivot` is present only under pivot, `tree` only for a tree. */
export type GroupStore<TData> = { groupBy: readonly string[]; blockSize: number; lists: Map<string, GroupList<TData>>; leafCount: number | null; pivot?: PivotHold | undefined; tree?: TreeHold<TData> | undefined };

/** The view rows of the open lists, in order, and where each one lives. */
export type GroupView<TData> = {
  /** One entry per view row; a group row and an unloaded row are `undefined`. */
  data: (TData | undefined)[];
  slots: ServerGroupSlot[];
  /** The list and the offset inside it of every view row. */
  owners: GroupList<TData>[];
  offsets: number[];
  leafCount: number;
  holes: number;
  /** The tree rows of a tree store. */
  tree?: ServerTreeLayout | undefined;
};

/** A store whose lists are tree lists, so every list holds rows. */
export type TreeStore<TData> = Omit<GroupStore<TData>, "lists" | "tree"> & { lists: Map<string, RowsList<TData>>; tree: TreeHold<TData> };

export const isTreeStore = <TData>(store: GroupStore<TData>): store is TreeStore<TData> => store.tree !== undefined;

export function createGroupStore<TData>(groupBy: readonly string[], blockSize: number, pivot: boolean, tree: TreeHold<TData>): TreeStore<TData>;
export function createGroupStore<TData>(groupBy: readonly string[], blockSize: number, pivot?: boolean, tree?: TreeHold<TData>): GroupStore<TData>;
export function createGroupStore<TData>(groupBy: readonly string[], blockSize: number, pivot = false, tree?: TreeHold<TData>): GroupStore<TData> {
  return { groupBy, blockSize, lists: new Map(), leafCount: null, ...(pivot ? { pivot: { layout: null, ids: [], pending: true } } : null), ...(tree ? { tree } : null) };
}

/** The id of the tree list that holds the children of the row `parentId`. */
export const treeListId = (parentId: string) => `tree:${parentId}`;

/** Most pivot cells a store holds: 8,000,000 B of `Float64Array`s, which leaves the group rows room under 16 MB. */
export const MAX_PIVOT_CELLS = 1_000_000;

export const blockOf = (offset: number, blockSize: number) => Math.floor(offset / blockSize);

// A tree store has no groupBy, so its lists are rows lists.
export function listFor<TData>(store: TreeStore<TData>, path: readonly GroupPathSegment[], count: number | null): RowsList<TData>;
export function listFor<TData>(store: GroupStore<TData>, path: readonly GroupPathSegment[], count: number | null): GroupList<TData>;
export function listFor<TData>(store: GroupStore<TData>, path: readonly GroupPathSegment[], count: number | null): GroupList<TData> {
  const id = path.length === 0 ? "" : groupIdOf(path);
  const found = store.lists.get(id);
  if (found) return found;
  const base = { id, path, count, blocks: new Map<number, number>(), conflicts: 0 };
  const list: GroupList<TData> = path.length < store.groupBy.length ? { ...base, kind: "groups", entries: [] } : { ...base, kind: "rows", entries: [] };
  store.lists.set(id, list);
  return list;
}

function setCount<TData>(list: GroupList<TData>, count: number, blockSize: number) {
  list.count = count;
  if (list.entries.length > count) list.entries.length = count;
  for (const block of list.blocks.keys()) if (block * blockSize >= count) list.blocks.delete(block);
}

/** Writes a block of groups. Returns `"shifted"` when a key now sits at another offset than in a loaded block (the others drop), `"failed"` on a second shift. */
export function landGroups<TData>(store: GroupStore<TData>, list: GroupList<TData>, block: number, groups: readonly ServerGroupRow[], groupCount: number, stamp: number): "ok" | "shifted" | "failed" {
  if (list.kind !== "groups") return "failed";
  const size = store.blockSize;
  const start = block * size;
  let landed: Set<string> | undefined;
  const elsewhere = new Map<string, number>();
  for (const other of list.blocks.keys()) {
    if (other === block) continue;
    landed ??= new Set(groups.map((group) => groupKeyText(group.key)));
    for (let offset = other * size; offset < Math.min((other + 1) * size, list.entries.length); offset++) {
      const entry = list.entries[offset];
      const key = entry && groupKeyText(entry.key);
      if (key !== undefined && landed.has(key)) elsewhere.set(key, offset);
    }
  }
  const shifted = groups.some((group, index) => {
    const at = elsewhere.get(groupKeyText(group.key));
    return at !== undefined && at !== start + index;
  });
  if (shifted) {
    if (list.conflicts >= 1) return "failed";
    list.conflicts++;
    list.entries = [];
    list.blocks = new Map();
  }
  setCount(list, groupCount, size);
  groups.forEach((group, index) => {
    if (start + index < groupCount) list.entries[start + index] = group;
    const child = store.lists.get(groupIdOf([...list.path, { columnId: at(store.groupBy, list.path.length), key: group.key }]));
    if (child && child.count !== group.childCount) setCount(child, group.childCount, size);
  });
  list.blocks.set(block, stamp);
  return shifted ? "shifted" : "ok";
}

/** Writes a block of rows. `keep` names an existing row that a pending edit or save protects from the answer. */
export function landRows<TData>(store: GroupStore<TData>, list: GroupList<TData>, block: number, rows: readonly (TData | undefined)[], count: number | undefined, stamp: number, keep: (existing: TData, offset: number) => boolean) {
  if (list.kind !== "rows") return;
  const size = store.blockSize;
  if (count !== undefined) setCount(list, count, size);
  const start = block * size;
  rows.forEach((row, index) => {
    const offset = start + index;
    if (list.count !== null && offset >= list.count) return;
    const existing = list.entries[offset];
    if (existing !== undefined && keep(existing, offset)) return;
    list.entries[offset] = row;
  });
  list.blocks.set(block, stamp);
}

/**
 * Writes a block of pivot groups: maps each group's cells into the held set, then lands the groups. The first top-level landing
 * after `pending` sets the held set. With equal ids it keeps the old object; with other ids every other group block drops,
 * because its cells follow the old order. A child list's keys cover its subtree only, so it never sets the held set.
 */
export function landPivotGroups<TData>(store: GroupStore<TData>, list: GroupList<TData>, block: number, answer: unknown, read: ReadGroupsAnswer, options: { columnId: string; values: readonly ServerAggregate[] }, stamp: number, warn: (kind: string, message: string) => void): "ok" | "shifted" | "failed" {
  const hold = store.pivot;
  if (!hold) return "failed";
  const top = list.id === "";
  const held = top && (hold.pending || !hold.layout) ? undefined : (hold.layout?.columns ?? []);
  const pivot = readPivotAnswer(answer, read.groups.length, held ? { ...options, held } : options, warn);
  const groups: PivotGroupRow[] = read.groups.map((group, index) => ({ ...group, cells: pivot.cells[index] }));
  const landed = landGroups(store, list, block, groups, read.groupCount, stamp);
  if (landed === "failed" || !top) return landed;
  const layout = hold.layout;
  if (layout === null || pivot.ids.length !== hold.ids.length || pivot.ids.some((id, index) => id !== hold.ids[index])) {
    if (layout !== null) for (const other of store.lists.values()) for (const loaded of Array.from(other.blocks.keys())) if (other !== list || loaded !== block) evictBlock(store, other, loaded);
    store.pivot = { layout: { columnId: options.columnId, values: options.values, columns: pivot.columns, omitted: pivot.omitted }, ids: pivot.ids, pending: false };
  } else {
    store.pivot = { layout: pivot.omitted === layout.omitted ? layout : { ...layout, omitted: pivot.omitted }, ids: hold.ids, pending: false };
  }
  return landed;
}

/** Drops the oldest group blocks until the held pivot cells fit `cap`; a block that `keep` names stays. */
export function evictPivotCells<TData>(store: GroupStore<TData>, keep: (listId: string, block: number) => boolean, cap = MAX_PIVOT_CELLS) {
  const size = store.blockSize;
  const loaded: { list: GroupList<TData>; block: number; stamp: number; cells: number }[] = [];
  let total = 0;
  for (const list of store.lists.values()) {
    if (list.kind !== "groups") continue;
    for (const [block, stamp] of list.blocks) {
      let cells = 0;
      for (let offset = block * size; offset < Math.min((block + 1) * size, list.entries.length); offset++) cells += list.entries[offset]?.cells?.length ?? 0;
      total += cells;
      loaded.push({ list, block, stamp, cells });
    }
  }
  if (total <= cap) return;
  loaded.sort((a, b) => a.stamp - b.stamp);
  for (const { list, block, cells } of loaded) {
    if (total <= cap) break;
    if (keep(list.id, block)) continue;
    evictBlock(store, list, block);
    total -= cells;
  }
}

/** Unloads a block; a pivot group or an open tree parent with a child list stays, so its open children keep their view rows. */
export function evictBlock<TData>(store: GroupStore<TData>, list: GroupList<TData>, block: number) {
  if (!list.blocks.delete(block)) return;
  const start = block * store.blockSize;
  const end = Math.min(start + store.blockSize, list.entries.length);
  if (list.kind === "rows") for (let offset = start; offset < end; offset++) list.entries[offset] = treeParentOf(store, list.entries[offset], offset);
  else for (let offset = start; offset < end; offset++) list.entries[offset] = store.pivot ? shellOf(store, list, list.entries[offset]) : undefined;
  // A closed parent's list no longer shows, so its last eviction drops it.
  if (store.tree && list.parentId !== undefined && list.blocks.size === 0 && !store.tree.isOpen(list.parentId)) store.lists.delete(list.id);
}

function treeParentOf<TData>(store: GroupStore<TData>, row: TData | undefined, offset: number): TData | undefined {
  if (!store.tree || row === undefined) return undefined;
  const id = store.tree.idOf(row, offset);
  return store.tree.isOpen(id) && store.lists.has(treeListId(id)) ? row : undefined;
}

function shellOf<TData>(store: GroupStore<TData>, list: GroupList<TData>, group: PivotGroupRow | undefined): PivotGroupRow | undefined {
  if (!group || !store.lists.has(groupIdOf([...list.path, { columnId: at(store.groupBy, list.path.length), key: group.key }]))) return undefined;
  const { cells: _cells, ...shell } = group;
  return shell;
}

// An unchanged group keeps its slot object, so the grid keeps its group node and the row skips its render.
const slotOfEntry = new WeakMap<object, { list: object; id: string; slot: ServerGroupSlot }>();

/** Lays the open lists out as view rows. A child list that is not loaded yet shows as unloaded rows, sized by the `childCount` of its group. `topWindow` cuts the top level to one page of groups. The walk stops at `cap` view rows (default `MAX_ROW_COUNT`) and calls `onCapped` once. Under pivot a group of the innermost level never opens and has `childCount: 0`, so no rows list is laid. */
export function layoutView<TData>(store: GroupStore<TData>, isOpen: (groupId: string, level: number) => boolean, statusOf: (groupId: string) => "loading" | "failed" | undefined, topWindow?: { start: number; end: number }, { cap = MAX_ROW_COUNT, onCapped }: { cap?: number | undefined; onCapped?: (() => void) | undefined } = {}): GroupView<TData> {
  const view: GroupView<TData> = { data: [], slots: [], owners: [], offsets: [], leafCount: store.leafCount ?? 0, holes: 0 };
  const top = store.lists.get("");
  const pivoted = store.pivot !== undefined;
  let capped = false;
  if (top?.count) walk(top);
  if (capped) onCapped?.();
  return view;

  function walk(list: GroupList<TData>) {
    const count = list.count ?? 0;
    const window = list.id === "" ? topWindow : undefined;
    for (let offset = window?.start ?? 0; offset < (window ? Math.min(count, window.end) : count); offset++) {
      if (view.data.length >= cap) {
        capped = true;
        return;
      }
      view.owners.push(list);
      view.offsets.push(offset);
      if (list.kind === "rows") {
        const row = list.entries[offset];
        view.data.push(row);
        if (row === undefined) view.holes++;
        continue;
      }
      const group = list.entries[offset];
      if (group === undefined) {
        view.data.push(undefined);
        view.holes++;
        continue;
      }
      const cached = slotOfEntry.get(group);
      const reused = cached?.list === list ? cached : undefined;
      const path = reused?.slot.path ?? [...list.path, { columnId: at(store.groupBy, list.path.length), key: group.key }];
      const id = reused?.id ?? groupIdOf(path);
      const leaf = pivoted && path.length === store.groupBy.length;
      const open = !leaf && isOpen(id, path.length);
      const status = open ? statusOf(id) : undefined;
      const viewRow = view.data.length;
      const childCount = leaf ? 0 : group.childCount;
      const same = reused !== undefined && reused.slot.viewRow === viewRow && reused.slot.childCount === childCount && reused.slot.status === status;
      if (same && reused.slot.count === group.totalRowCount && reused.slot.label === group.label && reused.slot.aggregates === group.aggregates && reused.slot.pivotCells === group.cells) view.slots.push(reused.slot);
      else {
        const slot: ServerGroupSlot = {
          viewRow,
          path,
          count: group.totalRowCount,
          childCount,
          ...(group.label === undefined ? null : { label: group.label }),
          ...(group.aggregates ? { aggregates: group.aggregates } : null),
          ...(group.cells ? { pivotCells: group.cells } : null),
          ...(status ? { status } : null),
        };
        slotOfEntry.set(group, { list, id, slot });
        view.slots.push(slot);
      }
      view.data.push(undefined);
      if (open) walk(store.lists.get(id) ?? listFor(store, path, group.childCount));
      if (capped) return;
    }
  }
}
