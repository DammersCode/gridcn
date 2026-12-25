import type { Dispatch, SetStateAction } from "react";
import type { DataChange, RowRange, ServerSpec } from "@/registry/default/blocks/data-grid/data-grid";
import type { ExpandedState } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { openTestOf, type OpenDefaults } from "./open-rule";
import { blockOf, createGroupStore, evictBlock, evictPivotCells, isTreeStore, landGroups, landPivotGroups, landRows, layoutView, listFor, type GroupList, type GroupStore, type GroupView, type PivotHold, type RowsList } from "./group-lists";
import { pageWindowOf, seedGroupStore, type GroupPagesConfig } from "./group-pages";
import { assertRowIdsNotReserved, readGroupsAnswer } from "./read-groups-answer";
import { MAX_ROW_COUNT, readAnswer, type FetchReason, type ServerFetchAnswer, type ServerRowsPageRequest, type ServerRowsRequest, type WithRowId } from "./read-answer";
import { unionIds, type useRefreshGuard } from "./refresh-guard";
import type { SaveRefreshReportOf } from "./save-refresh";
import { closeFailedParent, layoutTreeView, specHoldsParentsOpen, latestFailures } from "./tree-lists";
import { checkTreeAnswer, landTreeBlock } from "./tree-blocks";
import type { UseDataGridServerRowsScrollOptions } from "./scroll-blocks";
import { DEFAULT_BLOCK_SIZE, DEFAULT_OVERSCAN, positiveInteger } from "./scroll-core";
import { isolate, reportLoadFailure, scheduleFrame, type ServerSpecState } from "./server-state";
import type { UseDataGridServerRowsGroupOptions } from "./use-group-blocks";
// file-local declaration, so the literal below typechecks in consumers without @types/node
declare const process: { env: { NODE_ENV?: string | undefined } };

const DEFAULT_CONCURRENT = 6;
const MAX_CONCURRENT = 16;
const DEFAULT_LOAD_DELAY_MS = 100;
const DEFAULT_MAX_LOADED_ROWS = 10_000;
export const MAX_PIVOT_BLOCK_SIZE = 200;

type Ref<T> = { current: T };
type Flight<TData> = { list: GroupList<TData>; block: number; controller: AbortController; ids: ReadonlySet<string> | null; mark: number };
type Failure = { listId: string; error: unknown; seq: number };
export type Engine<TData> = {
  store: GroupStore<TData> | null; view: ViewState<TData> | null; window: RowRange | null; reason: FetchReason; tick: number; holding: boolean;
  flight: Map<string, Flight<TData>>; failed: Map<string, Failure>; stale: Set<string>; warned: Set<string>;
  idIndex: Map<string, { list: RowsList<TData>; offset: number }> | null; landed: { list: GroupList<TData>; start: number; end: number }[];
  cancelFrame: (() => void) | null; pumpTimer: ReturnType<typeof setTimeout> | null;
  /** The open parents after the closes that failures sent since `expanded` last changed, so two failures in one tick both close. */
  closing: ExpandedState | null;
  /** Rows a user wrote while the view was held; the answers asked for before the write keep the written values. */
  heldEdits: Set<string>;
  /** Local copies of rows that were saving when the store was dropped; an answer asked for before the save settles keeps them. */
  displaced: Map<string, TData>;
};
export function createEngine<TData>(): Engine<TData> {
  return { store: null, view: null, flight: new Map(), failed: new Map(), stale: new Set(), window: null, reason: "load", tick: 0, idIndex: null, landed: [], cancelFrame: null, pumpTimer: null, warned: new Set(), holding: false, closing: null, heldEdits: new Set(), displaced: new Map() };
}
/** `laidFor` is the `groupBy` of the layout, so a held view keeps the group columns it shows. */
export type ViewState<TData> = Omit<GroupView<TData>, "data"> & { data: readonly (TData | undefined)[]; loading: boolean; groupCount: number | null; pivotHold?: PivotHold | undefined; laidFor?: readonly string[] | undefined; held?: true | undefined };

// One frozen empty array, so a layout with no rows keeps the reference the grid already holds.
const NO_ROWS: readonly never[] = Object.freeze([]);
export const emptyView = <TData,>(): ViewState<TData> => ({ data: NO_ROWS, slots: [], owners: [], offsets: [], leafCount: 0, holes: 0, loading: false, groupCount: null });

export const pivotOf = <TData,>(store: GroupStore<TData>) => (store.pivot?.layout ? { pivotHold: store.pivot } : null);

const sameRows = (a: readonly unknown[], b: readonly unknown[]): boolean => a.length === b.length && a.every((row, index) => row === b[index]);

export const blockSizeOf = (options: { blockSize?: number | undefined }, pages: GroupPagesConfig | undefined, pivot: string | null) => {
  const size = pages?.pageSize ?? positiveInteger(options.blockSize, DEFAULT_BLOCK_SIZE, 1);
  return pivot !== null ? Math.min(size, MAX_PIVOT_BLOCK_SIZE) : size;
};

/** What the group engine reads of the scroll or pages options; `fetchRows` comes in `GroupSource`. */
export type GroupBlocksOptions<TData, TCursor> = WithRowId<Omit<UseDataGridServerRowsScrollOptions<TData, TCursor>, "mode" | "fetchRows"> & UseDataGridServerRowsGroupOptions, TData>;
/** The fetch of the group engine; with `pages` every request carries the page address. */
export type GroupSource<TData, TCursor> =
  | { fetchRows: (request: ServerRowsRequest<TCursor>) => Promise<ServerFetchAnswer<TData, TCursor>>; pages?: undefined }
  | { fetchRows: (request: ServerRowsPageRequest<TCursor>) => Promise<ServerFetchAnswer<TData, TCursor>>; pages: GroupPagesConfig };

/** The latest props of the hook, read by the engine at call time. */
export type LiveGroups<TData, TCursor> = {
  options: GroupBlocksOptions<TData, TCursor>; source: GroupSource<TData, TCursor>; spec: ServerSpec; requestSpec: ServerSpec; pivot: string | null; pivotHold: PivotHold | undefined;
  expanded: ExpandedState; isOpen: ReturnType<typeof openTestOf>; groupBy: readonly string[]; active: boolean; pages: GroupPagesConfig | undefined; engineKey: string; treeStore: boolean; setExpanded: (next: ExpandedState) => void;
};

/** The steps the hook's effects and callbacks call; each commit installs the steps of its render. */
export type GroupApi<TData> = {
  seedStore: () => void; pump: () => void; pumpSoon: (immediate: boolean) => void; publish: () => void; reset: () => void; refreshFor: (reason: FetchReason) => void;
  refreshForSaves: (report: SaveRefreshReportOf<TData>) => void; staleGroupBlocks: () => void; retry: (listId?: string) => void; applyUpdates: (change: DataChange<TData>, next?: readonly TData[]) => void; evictRange: (range: RowRange) => void;
};

/** One render's hook state: refs, setters, refresh guard and timers. Every step of a render reads the same one. */
export type GroupEnv<TData, TCursor> = {
  getEngine: () => Engine<TData>;
  live: Ref<LiveGroups<TData, TCursor>>;
  apiRef: Ref<GroupApi<TData>>;
  seedRef: Ref<{ answer: unknown; key: string } | null>;
  setView: Dispatch<SetStateAction<ViewState<TData>>>;
  setError: Dispatch<SetStateAction<unknown>>;
  guard: ReturnType<typeof useRefreshGuard>;
  specState: ServerSpecState;
  defaults: OpenDefaults;
  rule: Parameters<typeof openTestOf>[1];
  warn: (kind: string, message: string) => void;
  requestReshape: (when: "soon") => void;
  cancelReshape: () => void;
  restartClock: () => void;
};

/** The pages config with the page cut to the group count of the live store; `view.groupCount` lags one render. */
function livePages<TData, TCursor>(env: GroupEnv<TData, TCursor>, store: GroupStore<TData>) {
  const { pages: paging } = env.live.current;
  const count = store.lists.get("")?.count;
  // An empty tree has page 1 only: the block of a later page never counts as loaded, so the grid asks for it forever.
  if (paging && count === 0 && store.tree) return { ...paging, page: 1 };
  return paging && count ? { ...paging, page: Math.min(paging.page, Math.ceil(count / paging.pageSize)) } : paging;
}
const blockSize = <TData, TCursor>(env: GroupEnv<TData, TCursor>) => blockSizeOf(env.live.current.options, env.live.current.pages, env.live.current.pivot);
const overscan = <TData, TCursor>(env: GroupEnv<TData, TCursor>) => positiveInteger(env.live.current.options.overscan, DEFAULT_OVERSCAN, 0);
export const idOf = <TData, TCursor>(env: GroupEnv<TData, TCursor>, row: TData, index: number) => env.live.current.options.getRowId(row, index);

// a fetch can reject with undefined, which still counts as an error
export const syncError = <TData, TCursor>(env: GroupEnv<TData, TCursor>) => env.setError(([...env.getEngine().failed.values()].at(-1) ?? { error: null }).error);

const hold = <TData, TCursor>(env: GroupEnv<TData, TCursor>, loading: boolean) => env.setView((prev) => (prev.loading === loading && prev.held ? prev : { ...prev, loading, held: true }));

/** Whether a block under the rendered rows still waits for its answer; a failed block counts as answered. */
function unsettled<TData, TCursor>(env: GroupEnv<TData, TCursor>, store: GroupStore<TData>) {
  const engine = env.getEngine();
  return [...wantedBlocks(env, store)].some(([key, entry]) => engine.flight.has(key) || (!entry.list.blocks.has(entry.block) && !engine.failed.has(key)));
}

export function publish<TData, TCursor>(env: GroupEnv<TData, TCursor>, emitted?: readonly TData[]) {
  const store = env.getEngine().store;
  if (!store && env.getEngine().holding) return hold(env, true);
  if (!store) {
    env.getEngine().view = null;
    const { active: on, pivot: columnId } = env.live.current;
    env.setView((prev) => {
      const hold = on && columnId !== null && env.live.current.options.enableHold !== false ? prev.pivotHold : undefined;
      if (prev.data.length === 0 && prev.slots.length === 0 && !prev.loading && prev.groupCount === null && prev.pivotHold === hold) return prev;
      return hold ? { ...emptyView<TData>(), pivotHold: hold } : emptyView<TData>();
    });
    return;
  }
  const states = new Map<string, "loading" | "failed">();
  for (const { listId } of env.getEngine().failed.values()) states.set(listId, "failed");
  for (const { list } of env.getEngine().flight.values()) if (!states.has(list.id)) states.set(list.id, "loading");
  const onCapped = () => {
    if (process.env.NODE_ENV !== "production") env.warn("view-cap", `the open groups hold more than ${MAX_ROW_COUNT} view rows; the view stops at ${MAX_ROW_COUNT}. Collapse a group or add a filter`);
  };
  const { spec: shownSpec, isOpen, options: { hasChildren = () => false } } = env.live.current;
  const statusOf = (id: string) => states.get(id);
  const laid = isTreeStore(store) ? layoutTreeView(store, { isOpen, statusOf, failureOf: latestFailures(env.getEngine().failed), hasChildren, openAll: specHoldsParentsOpen(shownSpec), topWindow: pageWindowOf(livePages(env, store)), onCapped, warn: env.warn }) : layoutView(store, isOpen, statusOf, pageWindowOf(livePages(env, store)), { onCapped });
  const engine = env.getEngine();
  // Group rows are `undefined`, so a landing that only fills groups keeps the array and the grid sees no data change.
  const shown = engine.view?.data ?? NO_ROWS;
  // The grid's own array keeps a late copy of it out of the grid.
  const data = sameRows(shown, laid.data) ? shown : emitted && sameRows(emitted, laid.data) ? emitted : laid.data;
  const next = { ...laid, data, loading: engine.flight.size > 0, groupCount: store.lists.get("")?.count ?? null, ...pivotOf(store), laidFor: store.groupBy } satisfies ViewState<TData>;
  engine.view = next;
  // The old view stays until the rows under the window answer; a failed top block keeps it next to the error bar.
  const waiting = engine.holding && unsettled(env, store);
  if (waiting || (engine.holding && !store.lists.get("")?.blocks.size)) hold(env, waiting);
  else {
    engine.holding = false;
    engine.heldEdits.clear();
    env.setView(next);
  }
  const { onLoaded } = env.live.current.options;
  for (const { list, start, end } of env.getEngine().landed.splice(0)) {
    const first = firstViewRow(next, list, start);
    if (first !== -1 && onLoaded) isolate("onLoaded", () => onLoaded({ start: first, end: first + (end - start) }));
  }
}
export function schedulePublish<TData, TCursor>(env: GroupEnv<TData, TCursor>) {
  if (env.getEngine().cancelFrame !== null) return;
  env.getEngine().cancelFrame = scheduleFrame(() => {
    env.getEngine().cancelFrame = null;
    publish(env);
    pump(env);
  });
}

export function abortAll<TData, TCursor>(env: GroupEnv<TData, TCursor>) {
  for (const { controller } of env.getEngine().flight.values()) controller.abort();
  env.getEngine().flight.clear();
}

function fail<TData, TCursor>(env: GroupEnv<TData, TCursor>, key: string, list: GroupList<TData>, cause: unknown) {
  const error = cause ?? new Error("fetchRows rejected");
  env.getEngine().failed.set(key, { listId: list.id, error, seq: ++env.getEngine().tick });
  const shown = env.getEngine().closing ?? env.live.current.expanded;
  const closed = list.blocks.size === 0 ? closeFailedParent(shown, list.id, openTestOf(env.defaults, env.rule, shown)) : null;
  if (closed) {
    env.getEngine().closing = closed;
    env.live.current.setExpanded(closed);
  }
  syncError(env);
  reportLoadFailure(env.specState.gridStores, env.live.current.options.onError, error, () => env.apiRef.current.retry());
  schedulePublish(env);
}

function evictOverCap<TData, TCursor>(env: GroupEnv<TData, TCursor>, store: GroupStore<TData>) {
  const cap = env.live.current.options.maxLoadedRows;
  const limit = typeof cap === "number" && !Number.isNaN(cap) ? Math.max(cap, store.blockSize) : DEFAULT_MAX_LOADED_ROWS;
  const loaded: { list: RowsList<TData>; block: number; stamp: number }[] = [];
  for (const list of store.lists.values()) if (list.kind === "rows") for (const entry of list.blocks) loaded.push({ list, block: entry[0], stamp: entry[1] });
  let rows = loaded.length * store.blockSize;
  if (rows <= limit) return;
  const protectedIds = env.guard.evictionProtected();
  loaded.sort((a, b) => a.stamp - b.stamp);
  const shown = store.tree ? wantedBlocks(env, store) : null;
  for (const { list, block, stamp } of loaded) {
    if (rows <= limit || stamp >= env.getEngine().tick - 1) break;
    const start = block * store.blockSize;
    const held = protectedIds && list.entries.slice(start, start + store.blockSize).some((row) => row !== undefined && protectedIds.has(idOf(env, row, start)));
    // A tree shows several lists in view at once; evicting one of them would refetch it in a loop.
    if (held || shown?.has(`${list.id}|${block}`)) continue;
    evictBlock(store, list, block);
    rows -= store.blockSize;
    env.getEngine().idIndex = null;
  }
}

/** Writes a validated answer into its list; returns the failure instead of throwing, so `land` keeps one try block. */
function writeAnswer<TData, TCursor>(env: GroupEnv<TData, TCursor>, store: GroupStore<TData>, flight: Flight<TData>, answer: unknown, range: RowRange): Error | null {
  const { list } = flight;
  const stamp = ++env.getEngine().tick;
  if (list.kind === "groups") {
    const { pivot: columnId, spec: { aggregates = [] } } = env.live.current;
    const read = readGroupsAnswer(answer, range, { topLevel: list.id === "", aggregates }, env.warn);
    const landed = store.pivot && columnId !== null ? landPivotGroups(store, list, flight.block, answer, read, { columnId, values: aggregates }, stamp, env.warn) : landGroups(store, list, flight.block, read.groups, read.groupCount, stamp);
    if (landed === "failed") return new TypeError("fetchRows answered groups that shifted twice since the last reload; make the group order total");
    if (list.id === "" && read.totalRowCount !== undefined) store.leafCount = read.totalRowCount;
    return null;
  }
  const rowId = (row: TData, index: number) => idOf(env, row, index);
  const read = readAnswer<TData, TCursor>(answer, range, env.warn, rowId);
  assertRowIdsNotReserved(read.rows.flatMap((row, index) => (row === undefined ? [] : [rowId(row, range.start + index)])));
  const { heldEdits } = env.getEngine();
  const { savedSince, protectedRows, overlayPushed } = env.guard;
  const guarded = unionIds(unionIds(unionIds(flight.ids, savedSince(flight.mark)), protectedRows()), heldEdits.size > 0 ? heldEdits : null);
  const count = typeof read.totalRowCount === "number" ? read.totalRowCount : undefined;
  const shifted = isTreeStore(store) ? checkTreeAnswer(store, list, flight.block, read.rows, range.start) : null;
  if (shifted) return shifted;
  const { displaced } = env.getEngine();
  const pushed = overlayPushed(read.rows, flight.mark, range.start, rowId);
  const rows = displaced.size === 0 || guarded === null ? pushed : pushed.map((row, index) => (row !== undefined && guarded.has(rowId(row, range.start + index)) ? (displaced.get(rowId(row, range.start + index)) ?? row) : row));
  const keep = (existing: TData, offset: number) => guarded?.has(rowId(existing, offset)) === true;
  if (store.tree) landTreeBlock(store, list, { block: flight.block, rows, start: range.start, total: count, stamp, keep, warn: env.warn, getParentId: env.live.current.options.getParentId });
  else landRows(store, list, flight.block, rows, count, stamp, keep);
  if (env.getEngine().flight.size === 0) for (const id of displaced.keys()) if (!protectedRows()?.has(id) && !heldEdits.has(id)) displaced.delete(id);
  return null;
}

function land<TData, TCursor>(env: GroupEnv<TData, TCursor>, flight: Flight<TData>, answer: unknown, range: RowRange) {
  const key = `${flight.list.id}|${flight.block}`;
  env.getEngine().flight.delete(key);
  env.getEngine().stale.delete(key);
  const store = env.getEngine().store;
  if (!store) return;
  const { list } = flight;
  let failure: unknown;
  try {
    failure = writeAnswer(env, store, flight, answer, range);
  } catch (error) {
    failure = error;
  }
  if (failure !== null) {
    fail(env, key, list, failure);
    return;
  }
  env.getEngine().failed.delete(key);
  syncError(env);
  env.getEngine().idIndex = null;
  env.getEngine().landed.push({ list, start: range.start, end: range.start + (range.end - range.start) });
  evictOverCap(env, store);
  if (store.pivot) {
    const wanted = wantedBlocks(env, store);
    evictPivotCells(store, (listId, block) => wanted.has(`${listId}|${block}`));
  }
  env.guard.pruneSaves([...env.getEngine().flight.values()].reduce<number | null>((oldest, { mark }) => (oldest === null || mark < oldest ? mark : oldest), null));
  schedulePublish(env);
}

function fetchBlock<TData, TCursor>(env: GroupEnv<TData, TCursor>, list: GroupList<TData>, block: number) {
  const key = `${list.id}|${block}`;
  const size = blockSize(env);
  const start = block * size;
  // A tree list asks for a whole block: a write that moved a row in grows the list past its last count.
  const range = { start, end: list.count === null || env.getEngine().store?.tree ? start + size : Math.max(start, Math.min(start + size, list.count)) };
  const controller = new AbortController();
  const flight: Flight<TData> = { list, block, controller, ids: env.guard.savingRows(), mark: env.guard.saveMark() };
  env.getEngine().flight.set(key, flight);
  const where = env.getEngine().store?.tree ? { tree: { parentId: list.parentId ?? null } } : { groupPath: list.path, childKind: list.kind };
  const base: ServerRowsRequest<TCursor> = { spec: env.live.current.requestSpec, ...range, cursor: undefined, reason: env.getEngine().reason, signal: controller.signal, ...where };
  const { source: fetcher } = env.live.current;
  const settled = () => env.getEngine().flight.get(key)?.controller === controller && !controller.signal.aborted;
  new Promise<unknown>((resolve) => resolve(fetcher.pages ? fetcher.fetchRows({ ...base, page: block + 1, pageSize: size }) : fetcher.fetchRows(base))).then(
    (answer) => settled() && land(env, flight, answer, range),
    (error: unknown) => {
      if (!settled()) return;
      env.getEngine().flight.delete(key);
      fail(env, key, list, error);
    },
  );
}

/** Blocks under the rendered rows plus overscan, nearest to the middle first. */
export function wantedBlocks<TData, TCursor>(env: GroupEnv<TData, TCursor>, store: GroupStore<TData>) {
  const found = new Map<string, { list: GroupList<TData>; block: number; distance: number }>();
  const top = listFor(store, [], null);
  const topBlock = (livePages(env, store)?.page ?? 1) - 1;
  found.set(`|${topBlock}`, { list: top, block: topBlock, distance: -1 });
  const { window: range, view: laid } = env.getEngine();
  if (!range || !laid) return found;
  const middle = (range.start + range.end) / 2;
  const from = Math.max(0, range.start - overscan(env));
  const to = Math.min(laid.data.length, range.end + overscan(env));
  for (let row = from; row < to; row++) {
    const list = laid.owners[row];
    const offset = laid.offsets[row];
    if (list === undefined || offset === undefined) continue;
    const block = blockOf(offset, store.blockSize);
    const key = `${list.id}|${block}`;
    if (!found.has(key)) found.set(key, { list, block, distance: Math.abs(row - middle) });
  }
  return found;
}

function newStore<TData, TCursor>(env: GroupEnv<TData, TCursor>) {
  const { live } = env;
  const { groupBy: by, pages: paging, engineKey: key, pivot: columnId, pivotHold: shown } = live.current;
  const pending = env.seedRef.current;
  // The view still shows the held set of the first seed; re-seeding keeps it, so its identity holds across mount and StrictMode.
  const seeded = pending?.key === key ? seedGroupStore<TData>(pending.answer, by, blockSize(env), (paging?.page ?? 1) - 1, live.current.spec.aggregates ?? [], columnId ?? undefined, shown, env.warn) : null;
  if (seeded) return seeded;
  const rowId = (row: TData, index: number) => idOf(env, row, index);
  const store = createGroupStore<TData>(by, blockSize(env), columnId !== null, live.current.treeStore ? { idOf: rowId, isOpen: (id, level, row) => specHoldsParentsOpen(live.current.spec) || live.current.isOpen(id, level, row) } : undefined);
  // The shown held set stays until the first answer of the new spec lands, so the header never flips to the source columns.
  if (store.pivot && shown?.layout && live.current.options.enableHold !== false) store.pivot = { ...shown, pending: true };
  return store;
}

export function seedStore<TData, TCursor>(env: GroupEnv<TData, TCursor>) {
  if (env.seedRef.current?.key === env.live.current.engineKey) env.getEngine().store = newStore(env);
}

export function pump<TData, TCursor>(env: GroupEnv<TData, TCursor>) {
  if (!env.live.current.active) return;
  const store = env.getEngine().store ?? newStore(env);
  env.getEngine().store = store;
  const wanted = wantedBlocks(env, store);
  let aborted = false;
  for (const [key, flight] of env.getEngine().flight) {
    if (wanted.has(key)) continue;
    flight.controller.abort();
    env.getEngine().flight.delete(key);
    aborted = true;
  }
  const limit = Math.min(positiveInteger(env.live.current.options.maxConcurrentFetches, DEFAULT_CONCURRENT, 1), MAX_CONCURRENT);
  const due = [...wanted]
    .filter(([key, { list, block }]) => !env.getEngine().flight.has(key) && !env.getEngine().failed.has(key) && (!list.blocks.has(block) || env.getEngine().stale.has(key)))
    .sort((a, b) => a[1].distance - b[1].distance);
  for (const entry of wanted.values()) if (entry.list.blocks.has(entry.block)) entry.list.blocks.set(entry.block, ++env.getEngine().tick);
  let started = false;
  for (const [, entry] of due) {
    if (env.getEngine().flight.size >= limit) break;
    fetchBlock(env, entry.list, entry.block);
    started = true;
  }
  // A tree parent shows its list loading, so an aborted list publishes too.
  if (started || (aborted && store.tree)) schedulePublish(env);
}

export function pumpSoon<TData, TCursor>(env: GroupEnv<TData, TCursor>, immediate: boolean) {
  const delay = positiveInteger(env.live.current.options.loadDelayMs, DEFAULT_LOAD_DELAY_MS, 0);
  const engine = env.getEngine();
  if (engine.pumpTimer !== null) clearTimeout(engine.pumpTimer);
  engine.pumpTimer = null;
  if (immediate || delay === 0) pump(env);
  else engine.pumpTimer = setTimeout(() => ((engine.pumpTimer = null), pump(env)), delay);
}

function firstViewRow<TData>(view: Pick<GroupView<TData>, "owners" | "offsets">, list: GroupList<TData>, offset: number): number {
  for (let row = 0; row < view.owners.length; row++) if (view.owners[row] === list && view.offsets[row] === offset) return row;
  return -1;
}
