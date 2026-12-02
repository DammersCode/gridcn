"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { serverSpecKey, type DataChange, type RowRange, type ServerSpec } from "@/registry/default/blocks/data-grid/data-grid";
import { COLLAPSED, RULE, holeRowId, normalizeExpanded, pivotSorts, reportCallbackErrorOnce, type ExpandedRule, type ExpandedRuleCtx, type ExpandedState, type ServerGroupLayout } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { blockOf, createGroupStore, evictBlock, evictPivotCells, isTreeStore, landGroups, landPivotGroups, landRows, layoutView, listFor, treeListId, type GroupList, type GroupStore, type GroupView, type PivotHold } from "./group-lists";
import { DEFAULT_PAGE_SIZES } from "@/registry/default/blocks/data-grid-pagination/pagination-math";
import { isGroupsAnswer, pageWindowOf, seedGroupStore, useGroupPager, type GroupPagesConfig } from "./group-pages";
import { assertRowIdsNotReserved, readGroupsAnswer } from "./read-groups-answer";
import { MAX_ROW_COUNT, readAnswer, type FetchReason, type ServerRowsRequest, type WithRowId } from "./read-answer";
import { unionIds, useRefreshGuard } from "./refresh-guard";
import { groupListsAbove, groupSaveScope } from "./group-save-scope";
import { useSaveRefresh, type SaveRefreshPolicy, type SaveRefreshReport } from "./save-refresh";
import { clearOpenFailures, closeFailedParent, dropClosedEmptyLists, layoutTreeView, specHoldsParentsOpen, latestFailures, serverOpenTest, startRefresh, reopenFailedParents, treeEnabled, treeSaveLists, type UseDataGridServerRowsTreeOptions } from "./tree-lists";
import { checkTreeAnswer, EMPTY_TREE, landTreeBlock } from "./tree-blocks";
import type { UseDataGridServerRowsScrollOptions } from "./scroll-blocks";
import { DEFAULT_BLOCK_SIZE, DEFAULT_OVERSCAN, positiveInteger } from "./scroll-core";
import type { UseDataGridServerRowsScrollProviderProps, UseDataGridServerRowsScrollResult } from "./scroll-types";
import { isolate, reportLoadFailure, scheduleFrame, useControlled, useMountedPlugins, useRegisteredWiring, useReshape, useRevalidation, withoutPivot, type ServerPivotOptions, type ServerSpecState } from "./server-state";
import type { UseDataGridServerRowsRootProps } from "./use-data-grid-server-rows";
// file-local declaration, so the literal below typechecks in consumers without @types/node
declare const process: { env: { NODE_ENV?: string | undefined } };

const DEFAULT_CONCURRENT = 6;
const MAX_CONCURRENT = 16;
const DEFAULT_LOAD_DELAY_MS = 100;
const DEFAULT_MAX_LOADED_ROWS = 10_000;
const MAX_PIVOT_BLOCK_SIZE = 200;
const MAX_PIVOT_LEVELS = 4;
const NO_GROUPS: readonly string[] = [];

/** The open groups of a grouped server source, and the open parents of a tree. */
export type UseDataGridServerRowsGroupOptions<TData = unknown> = {
  /**
   * Controls the open groups or tree parents; pair it with `onExpandedChange`. Mode `"expanded"` reads as `"collapsed"`, because it would
   * ask for every list. Modes `"depth"` and `"rule"` ask only for the lists of the open rows in the rendered rows.
   */
  expanded?: ExpandedState | undefined;
  /** Seeds the open groups once. Default: mode `"rule"` with `isExpandedByDefault`, else every group closed. */
  defaultExpanded?: ExpandedState | undefined;
  onExpandedChange?: ((next: ExpandedState) => void) | undefined;
  /** Whether a group or tree parent opens by default under mode `"rule"`; only `true` opens it. `row` is `undefined` for a group. Read when the rows are laid out, so a new function alone lays nothing out again. */
  isExpandedByDefault?: ((ctx: ExpandedRuleCtx<TData>) => boolean) | undefined;
} & ServerPivotOptions &
  UseDataGridServerRowsTreeOptions<TData>;

type Flight = { list: GroupList<never>; block: number; controller: AbortController; ids: ReadonlySet<string> | null; mark: number };
type Failure = { listId: string; error: unknown; seq: number };
function createEngine<TData>() {
  return {
    store: null as GroupStore<TData> | null,
    view: null as ViewState<TData> | null,
    flight: new Map<string, Flight>(),
    failed: new Map<string, Failure>(),
    stale: new Set<string>(),
    window: null as RowRange | null,
    reason: "load" as FetchReason,
    tick: 0,
    idIndex: null as Map<string, { list: GroupList<TData>; offset: number }> | null,
    landed: [] as { list: GroupList<TData>; start: number; end: number }[],
    cancelFrame: null as (() => void) | null,
    pumpTimer: null as ReturnType<typeof setTimeout> | null,
    warned: new Set<string>(),
    holding: false,
    /** The open parents after the closes that failures sent since `expanded` last changed, so two failures in one tick both close. */
    closing: null as ExpandedState | null,
    /** Rows a user wrote while the view was held; the answers asked for before the write keep the written values. */
    heldEdits: new Set<string>(),
    /** Local copies of rows that were saving when the store was dropped; an answer asked for before the save settles keeps them. */
    displaced: new Map<string, unknown>(),
  };
}
type Engine<TData> = ReturnType<typeof createEngine<TData>>;
/** `laidFor` is the `groupBy` of the layout, so a held view keeps the group columns it shows. */
type ViewState<TData> = GroupView<TData> & { loading: boolean; groupCount: number | null; pivotHold?: PivotHold | undefined; laidFor?: readonly string[] | undefined; held?: true | undefined };

// One frozen empty array, so a layout with no rows keeps the reference the grid already holds.
const NO_ROWS = Object.freeze([]) as never[];
const emptyView = <TData,>(): ViewState<TData> => ({ data: NO_ROWS, slots: [], owners: [], offsets: [], leafCount: 0, holes: 0, loading: false, groupCount: null });

const pivotOf = <TData,>(store: GroupStore<TData>) => (store.pivot?.layout ? { pivotHold: store.pivot } : null);

const sameRows = (a: readonly unknown[], b: readonly unknown[]): boolean => a.length === b.length && a.every((row, index) => row === b[index]);

const blockSizeOf = (options: { blockSize?: number | undefined }, pages: GroupPagesConfig | undefined, pivot: string | null) => {
  const size = pages?.pageSize ?? positiveInteger(options.blockSize, DEFAULT_BLOCK_SIZE, 1);
  return pivot !== null ? Math.min(size, MAX_PIVOT_BLOCK_SIZE) : size;
};

/** The pages under pivot: the pager offers only sizes up to the pivot block cap, and a larger size drops to the largest one it offers. */
function pivotPagesOf(pages: GroupPagesConfig, pageSizeOptions: readonly number[]): GroupPagesConfig {
  return { ...pages, pageSizeOptions, pageSize: pages.pageSize <= MAX_PIVOT_BLOCK_SIZE ? pages.pageSize : pageSizeOptions.reduce((a, b) => Math.max(a, b)) };
}

function pivotPageSizes(options: readonly number[] = DEFAULT_PAGE_SIZES): readonly number[] {
  const fitting = options.filter((size) => size <= MAX_PIVOT_BLOCK_SIZE);
  return fitting.length > 0 ? fitting : [MAX_PIVOT_BLOCK_SIZE];
}

/** The pivot column when `spec.pivot` can be sent: 1 pivot column outside 1 to 4 `groupBy` columns, and at least 1 aggregate. */
function pivotColumnOf(spec: ServerSpec): string | null {
  const ids = spec.pivot?.columnIds;
  const levels = spec.groupBy?.length ?? 0;
  if (ids?.length !== 1 || levels < 1 || levels > MAX_PIVOT_LEVELS || !spec.aggregates?.length || spec.groupBy!.includes(ids[0]!)) return null;
  return ids[0]!;
}

/** The spec a request carries: under pivot only the `groupBy` and pivot sorts, and no `pivot` that cannot be sent. */
function requestSpecOf(spec: ServerSpec, pivot: string | null): ServerSpec {
  if (pivot === null) return spec.pivot ? withoutPivot(spec) : spec;
  const sorts = pivotSorts(spec.sorts, spec.groupBy!, [pivot]);
  return sorts === spec.sorts ? spec : { ...spec, sorts };
}

/** Whether the options opt in to grouping; read once per hook, so the choice holds for its life. */
type OpenDefaults = { key: string; map: Map<string, boolean> };

/** The server open test of `expanded`; the recorded defaults hold while the mode and the depth stay. */
function openTestOf(defaults: OpenDefaults, rule: ExpandedRule, expanded: ExpandedState) {
  const key = expanded.mode === "depth" ? `depth ${expanded.depth}` : expanded.mode;
  if (defaults.key !== key) {
    defaults.key = key;
    defaults.map = new Map();
  }
  return serverOpenTest(expanded, rule, defaults.map);
}

/** One rule function for the life of the hook: it calls the latest `isExpandedByDefault`, and a throw or a promise keeps the row closed. */
function isolatedRule(read: () => ExpandedRule | undefined): ExpandedRule {
  const scope = {};
  let warned = false;
  return (ctx) => {
    const rule = read();
    if (!rule) return false;
    try {
      const open = rule(ctx) as unknown;
      if (process.env.NODE_ENV !== "production" && !warned && typeof (open as PromiseLike<unknown> | null)?.then === "function") {
        warned = true;
        console.warn("[data-grid-server] isExpandedByDefault returned a promise, so the row stays closed. Return true or false directly.");
      }
      return open === true;
    } catch (error) {
      reportCallbackErrorOnce(scope, "isExpandedByDefault", "isExpandedByDefault of useDataGridServerRows threw, so the row stays closed:", error);
      return false;
    }
  };
}

export function groupsEnabled(options: { spec?: { groupBy?: unknown } | undefined; defaultSpec?: unknown; expanded?: unknown; defaultExpanded?: unknown; onExpandedChange?: unknown; hasChildren?: unknown; getParentId?: unknown }): boolean {
  const seed = options.defaultSpec;
  const seeded = typeof seed === "object" && seed !== null && (seed as { groupBy?: unknown }).groupBy !== undefined;
  return options.spec?.groupBy !== undefined || seeded || options.expanded !== undefined || options.defaultExpanded !== undefined || options.onExpandedChange !== undefined || treeEnabled(options);
}

/**
 * The group engine of scroll mode: one list per open group, loaded by offset in blocks. The core lays the group rows out from the
 * `groupLayout` this hook builds, and `data` holds one entry per view row. Group requests carry offsets, never a cursor.
 */
export function useGroupBlocks<TData, TCursor = never>(
  options: WithRowId<UseDataGridServerRowsScrollOptions<TData, TCursor> & UseDataGridServerRowsGroupOptions, TData>,
  specState: ServerSpecState,
  active: boolean,
  pagesIn?: GroupPagesConfig,
) {
  const { spec, onSortChange, onFilterChange, onFilterJoinChange, onSearchTextChange, onGroupByChange, pivot: pivotSpec, onPivotChange } = specState;
  const groupBy = spec.groupBy ?? NO_GROUPS;
  const [treeMode] = useState(() => treeEnabled(options));
  const treeStore = treeMode && groupBy.length === 0;
  const pivot = pivotColumnOf(spec);
  // Under pivot a page is one block, so the pager, the window, and the requests all count pages of the clamped size.
  const pivotSizes = useMemo(() => pivotPageSizes(pagesIn?.pageSizeOptions), [pagesIn?.pageSizeOptions]);
  const pages = pagesIn && pivot !== null ? pivotPagesOf(pagesIn, pivotSizes) : pagesIn;
  const requestSpec = useMemo(() => requestSpecOf(spec, pivot), [spec, pivot]);
  // Without pivot an aggregate change reloads the group rows in place; under pivot the aggregates are the values of the held set.
  const requestKey = serverSpecKey(pivot === null ? { ...requestSpec, aggregates: undefined } : requestSpec);
  const engineKey = pages ? `${requestKey}|${pages.pageSize}` : requestKey;
  const aggregateKey = JSON.stringify(spec.aggregates ?? []);
  const [rawExpanded, setExpanded] = useControlled(options.expanded, () => options.defaultExpanded ?? (options.isExpandedByDefault ? RULE : COLLAPSED), options.onExpandedChange, "onExpandedChange");
  const expanded = useMemo(() => (normalizeExpanded(rawExpanded).mode === "expanded" ? COLLAPSED : normalizeExpanded(rawExpanded)), [rawExpanded]);
  const ruleOption = useRef(options.isExpandedByDefault as ExpandedRule | undefined);
  useLayoutEffect(() => {
    ruleOption.current = options.isExpandedByDefault as ExpandedRule | undefined;
  });
  const [rule] = useState(() => isolatedRule(() => ruleOption.current));
  const [defaults] = useState((): OpenDefaults => ({ key: "", map: new Map() }));
  const [seed] = useState(() => (active && isGroupsAnswer(options.initialAnswer) ? { answer: options.initialAnswer, key: engineKey } : null));
  const [view, setView] = useState<ViewState<TData>>(() => {
    const store = seed && seedGroupStore<TData>(seed.answer, groupBy, blockSizeOf(options, pages, pivot), (pages?.page ?? 1) - 1, spec.aggregates ?? [], pivot ?? undefined);
    return store ? { ...layoutView(store, openTestOf(defaults, rule, expanded), () => undefined, pageWindowOf(pages)), loading: false, groupCount: store.lists.get("")?.count ?? null, ...pivotOf(store) } : emptyView();
  });
  const [error, setError] = useState<unknown>(null);
  const { plugins: guardPlugins, protectedRows, savingRows, saveMark, savedSince, pruneSaves, overlayPushed, updateRowOf, setSettleListener, setReshapeListener, evictionProtected } = useRefreshGuard({ trackUnacknowledged: true, gridStores: specState.gridStores });
  const { pager, plugins: pagerPlugins } = useGroupPager(pages, view.groupCount, treeStore ? "roots" : "groups");
  const seedRef = useRef(seed);

  const pivotHold = view.pivotHold;
  const isOpen = useMemo(() => openTestOf(defaults, rule, expanded), [defaults, rule, expanded]);
  const live = useRef({ options, spec, requestSpec, pivot, pivotHold, expanded, isOpen, groupBy, active, pages, engineKey, treeStore, setExpanded });
  useLayoutEffect(() => {
    live.current = { options, spec, requestSpec, pivot, pivotHold, expanded, isOpen, groupBy, active, pages, engineKey, treeStore, setExpanded };
  });
  const engineRef = useRef<Engine<TData> | null>(null);
  const getEngine = useCallback((): Engine<TData> => {
    if (engineRef.current === null) engineRef.current = createEngine<TData>();
    return engineRef.current;
  }, []);

  const warn = useCallback(
    (kind: string, message: string) => {
      if (process.env.NODE_ENV === "production" || getEngine().warned.has(kind)) return;
      getEngine().warned.add(kind);
      console.warn(`[data-grid-server] ${message}`);
    },
    [getEngine],
  );
  /** The pages config with the page cut to the group count of the live store; `view.groupCount` lags one render. */
  const livePages = (store: GroupStore<TData>) => {
    const { pages: paging } = live.current;
    const count = store.lists.get("")?.count;
    return paging && count ? { ...paging, page: Math.min(paging.page, Math.ceil(count / paging.pageSize)) } : paging;
  };
  const blockSize = () => blockSizeOf(live.current.options, live.current.pages, live.current.pivot);
  const overscan = () => positiveInteger(live.current.options.overscan, DEFAULT_OVERSCAN, 0);
  const idOf = (row: TData, index: number) => live.current.options.getRowId(row, index);

  const syncError = () => setError(getEngine().failed.size > 0 ? [...getEngine().failed.values()].at(-1)!.error : null);

  const hold = (loading: boolean) => setView((prev) => (prev.loading === loading && prev.held ? prev : { ...prev, loading, held: true }));

  /** Whether a block under the rendered rows still waits for its answer; a failed block counts as answered. */
  const unsettled = (store: GroupStore<TData>) => {
    const engine = getEngine();
    return [...wantedBlocks(store)].some(([key, entry]) => engine.flight.has(key) || (!entry.list.blocks.has(entry.block) && !engine.failed.has(key)));
  };

  const publish = (emitted?: readonly unknown[]) => {
    const store = getEngine().store;
    if (!store && getEngine().holding) return hold(true);
    if (!store) {
      getEngine().view = null;
      const { active: on, pivot: columnId } = live.current;
      setView((prev) => {
        const hold = on && columnId !== null && live.current.options.enableHold !== false ? prev.pivotHold : undefined;
        if (prev.data.length === 0 && prev.slots.length === 0 && !prev.loading && prev.groupCount === null && prev.pivotHold === hold) return prev;
        return hold ? { ...emptyView<TData>(), pivotHold: hold } : emptyView<TData>();
      });
      return;
    }
    const states = new Map<string, "loading" | "failed">();
    for (const { listId } of getEngine().failed.values()) states.set(listId, "failed");
    for (const { list } of getEngine().flight.values()) if (!states.has(list.id)) states.set(list.id, "loading");
    const onCapped = () => {
      if (process.env.NODE_ENV !== "production") warn("view-cap", `the open groups hold more than ${MAX_ROW_COUNT} view rows; the view stops at ${MAX_ROW_COUNT}. Collapse a group or add a filter`);
    };
    const { spec: shownSpec, isOpen, options: { hasChildren = () => false } } = live.current;
    const statusOf = (id: string) => states.get(id);
    const laid = isTreeStore(store) ? layoutTreeView(store, { isOpen, statusOf, failureOf: latestFailures(getEngine().failed), hasChildren, openAll: specHoldsParentsOpen(shownSpec), topWindow: pageWindowOf(livePages(store)), onCapped, warn }) : layoutView(store, isOpen, statusOf, pageWindowOf(livePages(store)), { onCapped });
    const engine = getEngine();
    // Group rows are `undefined`, so a landing that only fills groups keeps the array and the grid sees no data change.
    const shown = engine.view?.data ?? NO_ROWS;
    // The grid's own array keeps a late copy of it out of the grid.
    const data = sameRows(shown, laid.data) ? shown : emitted && sameRows(emitted, laid.data) ? (emitted as typeof laid.data) : laid.data;
    const next = { ...laid, data, loading: engine.flight.size > 0, groupCount: store.lists.get("")?.count ?? null, ...pivotOf(store), laidFor: store.groupBy } satisfies ViewState<TData>;
    engine.view = next;
    // The old view stays until the rows under the window answer; a failed top block keeps it next to the error bar.
    const waiting = engine.holding && unsettled(store);
    if (waiting || (engine.holding && !store.lists.get("")?.blocks.size)) hold(waiting);
    else {
      engine.holding = false;
      engine.heldEdits.clear();
      setView(next);
    }
    const { onLoaded } = live.current.options;
    for (const { list, start, end } of getEngine().landed.splice(0)) {
      const first = firstViewRow(next, list, start);
      if (first !== -1 && onLoaded) isolate("onLoaded", () => onLoaded({ start: first, end: first + (end - start) }));
    }
  };
  const schedulePublish = () => {
    if (getEngine().cancelFrame !== null) return;
    getEngine().cancelFrame = scheduleFrame(() => {
      getEngine().cancelFrame = null;
      publish();
      pump();
    });
  };

  const abortAll = () => {
    for (const { controller } of getEngine().flight.values()) controller.abort();
    getEngine().flight.clear();
  };

  const fail = (key: string, list: GroupList<TData>, cause: unknown) => {
    const error = cause ?? new Error("fetchRows rejected");
    getEngine().failed.set(key, { listId: list.id, error, seq: ++getEngine().tick });
    const shown = getEngine().closing ?? live.current.expanded;
    const closed = list.blocks.size === 0 ? closeFailedParent(shown, list.id, openTestOf(defaults, rule, shown)) : null;
    if (closed) {
      getEngine().closing = closed;
      live.current.setExpanded(closed);
    }
    syncError();
    reportLoadFailure(specState.gridStores, live.current.options.onError, error, () => apiRef.current.retry());
    schedulePublish();
  };

  const evictOverCap = (store: GroupStore<TData>) => {
    const cap = live.current.options.maxLoadedRows;
    const limit = typeof cap === "number" && !Number.isNaN(cap) ? Math.max(cap, store.blockSize) : DEFAULT_MAX_LOADED_ROWS;
    const loaded: { list: GroupList<TData>; block: number; stamp: number }[] = [];
    for (const list of store.lists.values()) if (list.kind === "rows") for (const entry of list.blocks) loaded.push({ list, block: entry[0], stamp: entry[1] });
    let rows = loaded.length * store.blockSize;
    if (rows <= limit) return;
    const protectedIds = evictionProtected();
    loaded.sort((a, b) => a.stamp - b.stamp);
    const shown = store.tree ? wantedBlocks(store) : null;
    for (const { list, block, stamp } of loaded) {
      if (rows <= limit || stamp >= getEngine().tick - 1) break;
      const start = block * store.blockSize;
      const held = protectedIds && list.entries.slice(start, start + store.blockSize).some((row) => row !== undefined && protectedIds.has(idOf(row as TData, start)));
      // A tree shows several lists in view at once; evicting one of them would refetch it in a loop.
      if (held || shown?.has(`${list.id}|${block}`)) continue;
      evictBlock(store, list, block);
      rows -= store.blockSize;
      getEngine().idIndex = null;
    }
  };

  /** Writes a validated answer into its list; returns the failure instead of throwing, so `land` keeps one try block. */
  const writeAnswer = (store: GroupStore<TData>, list: GroupList<TData>, flight: Flight, answer: unknown, range: RowRange): Error | null => {
    const stamp = ++getEngine().tick;
    if (list.kind === "groups") {
      const { pivot: columnId, spec: { aggregates = [] } } = live.current;
      const read = readGroupsAnswer(answer, range, { topLevel: list.id === "", aggregates }, warn);
      const landed = store.pivot && columnId !== null ? landPivotGroups(store, list, flight.block, answer, read, { columnId, values: aggregates }, stamp, warn) : landGroups(store, list, flight.block, read.groups, read.groupCount, stamp);
      if (landed === "failed") return new TypeError("fetchRows answered groups that shifted twice since the last reload; make the group order total");
      if (list.id === "" && read.totalRowCount !== undefined) store.leafCount = read.totalRowCount;
      return null;
    }
    const read = readAnswer<TData, TCursor>(answer, range, warn, idOf);
    assertRowIdsNotReserved(read.rows.flatMap((row, index) => (row === undefined ? [] : [idOf(row, range.start + index)])));
    const { heldEdits } = getEngine();
    const guarded = unionIds(unionIds(unionIds(flight.ids, savedSince(flight.mark)), protectedRows()), heldEdits.size > 0 ? heldEdits : null);
    const count = typeof read.totalRowCount === "number" ? read.totalRowCount : undefined;
    const shifted = isTreeStore(store) ? checkTreeAnswer(store, list, flight.block, read.rows, range.start) : null;
    if (shifted) return shifted;
    const { displaced } = getEngine();
    const pushed = overlayPushed(read.rows as TData[], flight.mark, range.start, idOf);
    const rows = displaced.size === 0 || guarded === null ? pushed : pushed.map((row, index) => (row !== undefined && guarded.has(idOf(row, range.start + index)) ? ((displaced.get(idOf(row, range.start + index)) as TData | undefined) ?? row) : row));
    const keep = (existing: TData, offset: number) => guarded?.has(idOf(existing, offset)) === true;
    if (store.tree) landTreeBlock(store, list, { block: flight.block, rows, start: range.start, total: count, stamp, keep, warn, getParentId: live.current.options.getParentId });
    else landRows(store, list, flight.block, rows, count, stamp, keep);
    if (getEngine().flight.size === 0) for (const id of displaced.keys()) if (!protectedRows()?.has(id) && !heldEdits.has(id)) displaced.delete(id);
    return null;
  };

  const land = (key: string, flight: Flight, answer: unknown, range: RowRange) => {
    const store = getEngine().store!;
    const list = flight.list as unknown as GroupList<TData>;
    getEngine().flight.delete(key);
    getEngine().stale.delete(key);
    let failure: unknown = null;
    try {
      failure = writeAnswer(store, list, flight, answer, range);
    } catch (error) {
      failure = error;
    }
    if (failure !== null) {
      fail(key, list, failure);
      return;
    }
    getEngine().failed.delete(key);
    syncError();
    getEngine().idIndex = null;
    getEngine().landed.push({ list, start: range.start, end: range.start + (range.end - range.start) });
    evictOverCap(store);
    if (store.pivot) {
      const wanted = wantedBlocks(store);
      evictPivotCells(store, (listId, block) => wanted.has(`${listId}|${block}`));
    }
    pruneSaves([...getEngine().flight.values()].reduce<number | null>((oldest, { mark }) => (oldest === null || mark < oldest ? mark : oldest), null));
    schedulePublish();
  };

  const fetchBlock = (list: GroupList<TData>, block: number) => {
    const key = `${list.id}|${block}`;
    const size = blockSize();
    const start = block * size;
    // A tree list asks for a whole block: a write that moved a row in grows the list past its last count.
    const range = { start, end: list.count === null || getEngine().store?.tree ? start + size : Math.max(start, Math.min(start + size, list.count)) };
    const controller = new AbortController();
    const flight: Flight = { list: list as unknown as GroupList<never>, block, controller, ids: savingRows(), mark: saveMark() };
    getEngine().flight.set(key, flight);
    const where = getEngine().store?.tree ? { tree: { parentId: list.parentId ?? null } } : { groupPath: list.path, childKind: list.kind };
    const base: ServerRowsRequest<TCursor> = { spec: live.current.requestSpec, ...range, cursor: undefined, reason: getEngine().reason, signal: controller.signal, ...where };
    const request = live.current.pages ? { ...base, page: block + 1, pageSize: size } : base;
    const settled = () => getEngine().flight.get(key)?.controller === controller && !controller.signal.aborted;
    new Promise<unknown>((resolve) => resolve(live.current.options.fetchRows(request))).then(
      (answer) => settled() && land(key, flight, answer, range),
      (error: unknown) => {
        if (!settled()) return;
        getEngine().flight.delete(key);
        fail(key, list, error);
      },
    );
  };

  /** Blocks under the rendered rows plus overscan, nearest to the middle first. */
  const wantedBlocks = (store: GroupStore<TData>) => {
    const found = new Map<string, { list: GroupList<TData>; block: number; distance: number }>();
    const top = listFor(store, [], null);
    const topBlock = (livePages(store)?.page ?? 1) - 1;
    found.set(`|${topBlock}`, { list: top, block: topBlock, distance: -1 });
    const { window: range, view: laid } = getEngine();
    if (!range || !laid) return found;
    const middle = (range.start + range.end) / 2;
    const from = Math.max(0, range.start - overscan());
    const to = Math.min(laid.data.length, range.end + overscan());
    for (let row = from; row < to; row++) {
      const list = laid.owners[row]!;
      const block = blockOf(laid.offsets[row]!, store.blockSize);
      const key = `${list.id}|${block}`;
      if (!found.has(key)) found.set(key, { list, block, distance: Math.abs(row - middle) });
    }
    return found;
  };

  const newStore = () => {
    const { groupBy: by, pages: paging, engineKey: key, pivot: columnId, pivotHold: shown } = live.current;
    const pending = seedRef.current;
    // The view still shows the held set of the first seed; re-seeding keeps it, so its identity holds across mount and StrictMode.
    const seeded = pending?.key === key ? seedGroupStore<TData>(pending.answer, by, blockSize(), (paging?.page ?? 1) - 1, live.current.spec.aggregates ?? [], columnId ?? undefined, shown, warn) : null;
    if (seeded) return seeded;
    const store = createGroupStore<TData>(by, blockSize(), columnId !== null, live.current.treeStore ? { idOf, isOpen: (id, level, row) => specHoldsParentsOpen(live.current.spec) || live.current.isOpen(id, level, row) } : undefined);
    // The shown held set stays until the first answer of the new spec lands, so the header never flips to the source columns.
    if (store.pivot && shown?.layout && live.current.options.enableHold !== false) store.pivot = { ...shown, pending: true };
    return store;
  };

  const seedStore = () => {
    if (seedRef.current?.key === live.current.engineKey) getEngine().store = newStore();
  };

  const pump = () => {
    if (!live.current.active) return;
    const store = getEngine().store ?? newStore();
    getEngine().store = store;
    const wanted = wantedBlocks(store);
    let aborted = false;
    for (const [key, flight] of getEngine().flight) {
      if (wanted.has(key)) continue;
      flight.controller.abort();
      getEngine().flight.delete(key);
      aborted = true;
    }
    const limit = Math.min(positiveInteger(live.current.options.maxConcurrentFetches, DEFAULT_CONCURRENT, 1), MAX_CONCURRENT);
    const due = [...wanted]
      .filter(([key, { list, block }]) => !getEngine().flight.has(key) && !getEngine().failed.has(key) && (!list.blocks.has(block) || getEngine().stale.has(key)))
      .sort((a, b) => a[1].distance - b[1].distance);
    for (const entry of wanted.values()) if (entry.list.blocks.has(entry.block)) entry.list.blocks.set(entry.block, ++getEngine().tick);
    let started = false;
    for (const [, entry] of due) {
      if (getEngine().flight.size >= limit) break;
      fetchBlock(entry.list, entry.block);
      started = true;
    }
    // A tree parent shows its list loading, so an aborted list publishes too.
    if (started || (aborted && store.tree)) schedulePublish();
  };

  const pumpSoon = (immediate: boolean) => {
    const delay = positiveInteger(live.current.options.loadDelayMs, DEFAULT_LOAD_DELAY_MS, 0);
    const engine = getEngine();
    if (engine.pumpTimer !== null) clearTimeout(engine.pumpTimer);
    engine.pumpTimer = null;
    if (immediate || delay === 0) pump();
    else engine.pumpTimer = setTimeout(() => ((engine.pumpTimer = null), pump()), delay);
  };

  const reset = () => {
    const engine = getEngine();
    abortAll();
    if (engine.pumpTimer !== null) clearTimeout(engine.pumpTimer);
    engine.pumpTimer = null;
    engine.cancelFrame?.();
    engine.cancelFrame = null;
    const saving = protectedRows();
    if (engine.store && saving) {
      for (const list of engine.store.lists.values()) {
        if (list.kind !== "rows") continue;
        list.entries.forEach((row, offset) => row !== undefined && saving.has(idOf(row as TData, offset)) && engine.displaced.set(idOf(row as TData, offset), row));
      }
    }
    engine.store = null;
    engine.view = null;
    engine.idIndex = null;
    engine.failed.clear();
    engine.stale.clear();
    engine.landed = [];
    engine.reason = "load";
    pruneSaves(null);
    setError(null);
  };

  const staleGroupBlocks = () => {
    const engine = getEngine();
    if (!engine.store) return;
    for (const list of engine.store.lists.values()) if (list.kind === "groups") for (const block of list.blocks.keys()) engine.stale.add(`${list.id}|${block}`);
    pump();
  };

  const refreshForSaves = (report: SaveRefreshReport) => {
    if (!live.current.active) return void specState.refreshElsewhere?.();
    const engine = getEngine();
    const store = engine.store;
    const total = report.saved + report.rejected + report.failed;
    const scope = report.rejected + report.failed > 0 || total > report.changes.length ? "all" : groupSaveScope(report.changes, live.current.spec);
    if (!store || scope === "all") return refreshFor("save");
    if (!store.tree && scope === "none") return;
    const index = engine.idIndex ?? indexRows(store, idOf);
    engine.idIndex = index;
    const lists = store.tree ? treeSaveLists(report.changes as DataChange<TData>[], index, (row, rowId) => live.current.options.getParentId?.(row, index.get(rowId)?.offset ?? 0) || null) : groupListsAbove(scope, index);
    if (lists === "all") return refreshFor("save");
    engine.reason = "save";
    for (const id of lists) for (const block of store.lists.get(id)?.blocks.keys() ?? []) engine.stale.add(`${id}|${block}`);
    pump();
  };

  const loading = view.loading;
  const apiRef = useRef({ seedStore: noop, pump: noop, pumpSoon: noopFlag, publish: noop, reset: noop, refreshFor: noopReason, refreshForSaves: noopReport, staleGroupBlocks: noop, retry: noopRetry, applyUpdates: noopChange, evictRange: noopRange });
  const { request: requestReshape, cancel: cancelReshape } = useReshape({ delay: active ? options.reshapeDelayMs : false, ordered: spec.sorts.length + spec.filters.length > 0, run: () => apiRef.current.refreshFor("refresh"), busy: loading, resetKey: requestKey, warn });
  const restartClock = useRevalidation({ interval: active ? options.revalidateIntervalMs : undefined, onTick: () => apiRef.current.refreshFor("refresh"), busy: loading, resetKey: requestKey });

  const refreshFor = (reason: FetchReason) => {
    // While the flat engine answers the spec, a save settling here refreshes that engine.
    if (!live.current.active) return void specState.refreshElsewhere?.();
    const engine = getEngine();
    cancelReshape();
    restartClock();
    engine.reason = reason;
    abortAll();
    engine.failed.clear();
    engine.stale.clear();
    syncError();
    const store = engine.store;
    if (store) {
      if (store.pivot) store.pivot = { ...store.pivot, pending: true };
      const keep = wantedBlocks(store);
      for (const list of store.lists.values()) {
        startRefresh(list, keep);
        // An empty child list is stale after a refresh, so the parent's hasChildren answer counts again.
        if (store.tree && list.parentId !== undefined && list.count === 0 && store.lists.delete(list.id)) continue;
        for (const block of Array.from(list.blocks.keys())) {
          const key = `${list.id}|${block}`;
          if (list.kind === "groups" || keep.has(key)) engine.stale.add(key);
          else evictBlock(store, list, block);
        }
      }
      engine.idIndex = null;
    }
    pump();
    schedulePublish();
  };

  const retryFailed = (listId?: string) => {
    const engine = getEngine();
    const reopened = listId === undefined ? reopenFailedParents(live.current.expanded, engine.failed, live.current.isOpen) : null;
    if (reopened) live.current.setExpanded(reopened);
    for (const [key, failure] of engine.failed) if (listId === undefined || failure.listId === listId) engine.failed.delete(key);
    syncError();
    engine.reason = "retry";
    pump();
    schedulePublish();
  };

  const evictRange = (range: RowRange) => {
    const engine = getEngine();
    const store = engine.store;
    const laid = engine.view;
    if (!store || !laid) return;
    for (let row = Math.max(0, range.start); row < Math.min(range.end, laid.data.length); row++) {
      const list = laid.owners[row]!;
      if (list.kind === "rows") evictBlock(store, list, blockOf(laid.offsets[row]!, store.blockSize));
    }
    engine.idIndex = null;
    publish();
  };

  /** Writes the updates into the held view, and keeps a user write as the local copy that the answers of the new spec keep. */
  const holdUpdates = (change: DataChange<TData>) => {
    const engine = getEngine();
    const rowOf = updateRowOf(change);
    const updates = new Map(change.ops.flatMap((op) => (op.type === "update" ? [[op.rowId, op] as const] : [])));
    if (updates.size === 0) return;
    if (change.source !== "stream") {
      for (const [id, op] of updates) {
        engine.displaced.set(id, op.row);
        engine.heldEdits.add(id);
      }
    }
    setView((prev) => {
      if (!prev.held) return prev;
      const groupRows = new Set(prev.slots.map((slot) => slot.viewRow));
      const data = prev.data.map((row, index) => {
        const op = row === undefined || groupRows.has(index) ? undefined : updates.get(idOf(row, index));
        return op ? (rowOf ? rowOf(op, row as TData) : op.row) : row;
      });
      return { ...prev, data };
    });
  };

  const applyUpdates = (change: DataChange<TData>, next?: readonly unknown[]) => {
    const engine = getEngine();
    if (engine.holding) holdUpdates(change);
    const store = engine.store;
    if (!store) return;
    const index = engine.idIndex ?? indexRows(store, idOf);
    engine.idIndex = index;
    const rowOf = updateRowOf(change);
    let written = false;
    for (const op of change.ops) {
      if (op.type !== "update") {
        if (process.env.NODE_ENV !== "production") warn("rows-ignored", "an insert, delete, or move reached a grouped source and was ignored; the server places rows while the grid is grouped");
        continue;
      }
      const at = index.get(op.rowId);
      if (!at) continue;
      at.list.entries[at.offset] = rowOf ? rowOf(op, at.list.entries[at.offset] as TData) : op.row;
      written = true;
    }
    if (written) publish(next);
    if (change.source === "stream" && change.ops.some((op) => op.type !== "update")) requestReshape("soon");
  };

  useLayoutEffect(() => {
    apiRef.current = { seedStore, pump, pumpSoon, publish, reset, refreshFor, refreshForSaves, staleGroupBlocks, retry: retryFailed, applyUpdates: applyUpdates as (change: DataChange<never>, next?: readonly unknown[]) => void, evictRange };
  });

  const onRenderedRowsChange = useCallback(
    (range: RowRange) => {
      getEngine().window = range;
      apiRef.current.pumpSoon(false);
      isolate("onRenderedRowsChange", () => live.current.options.onRenderedRowsChange?.(range));
    },
    [getEngine],
  );

  const shownRows = useRef(view.data.length);
  const wasActive = useRef(active);
  useLayoutEffect(() => {
    shownRows.current = view.data.length;
  });

  // A new request key drops every list and fetches the top level again; `expanded` stays, because group ids come from the keys.
  useLayoutEffect(() => {
    if (seedRef.current && seedRef.current.key !== engineKey) seedRef.current = null;
    apiRef.current.reset();
    // A view from an earlier grouped period is not on screen when the engine wakes up, so only a live view is held.
    getEngine().holding = live.current.options.enableHold !== false && shownRows.current > 0 && (!active || wasActive.current);
    wasActive.current = active;
    if (active) apiRef.current.seedStore();
    apiRef.current.publish();
    if (!active) return;
    const timer = setTimeout(() => apiRef.current.pump(), 0);
    return () => {
      clearTimeout(timer);
      apiRef.current.reset();
    };
  }, [engineKey, active]);

  useEffect(() => {
    if (process.env.NODE_ENV !== "production" && (options.hasChildren === undefined) !== (options.getParentId === undefined)) warn("tree-half", "a server tree needs both hasChildren and getParentId; with one of them the rows show flat. Pass both, or neither.");
  }, [options.hasChildren, options.getParentId, warn]);

  useEffect(() => {
    if (process.env.NODE_ENV !== "production" && active && options.source === "sequential") warn("sequential", 'source: "sequential" has no effect while grouped: groups load by offset. Use source: "random" (or omit it) with groupBy.');
  }, [active, options.source, warn]);

  useEffect(() => {
    if (process.env.NODE_ENV === "production" || !active || !spec.pivot || pivot !== null) return;
    if (groupBy.length > MAX_PIVOT_LEVELS) warn("pivot-levels", "spec.pivot takes 1 to 4 groupBy columns; with more, the request carries no pivot");
    else warn("pivot-shape", "spec.pivot needs 1 pivot column outside groupBy and at least 1 aggregate; the request carries no pivot");
  }, [active, spec.pivot, pivot, groupBy, warn]);

  // Aggregates change the group rows only: reload their blocks in place and keep the lists and the scroll position.
  const firstAggregates = useRef(aggregateKey);
  useEffect(() => {
    if (firstAggregates.current === aggregateKey) return;
    firstAggregates.current = aggregateKey;
    if (live.current.pivot === null) apiRef.current.staleGroupBlocks();
  }, [aggregateKey]);

  // A page size that a pivot page cannot hold becomes the size the pager shows, so a controlled size and URL state follow it.
  useLayoutEffect(() => {
    if (active && pagesIn && pages && pages.pageSize !== pagesIn.pageSize) pagesIn.onPageSizeChange?.(pages.pageSize);
  }, [active, pagesIn, pages]);

  // A toggle lays the view out again and asks for the rows the open group shows; a new page keeps the old one until it lands.
  const shownPage = useRef(pages?.page);
  useLayoutEffect(() => {
    if (!getEngine().store) return;
    if (shownPage.current !== pages?.page && shownRows.current > 0 && live.current.options.enableHold !== false) getEngine().holding = true;
    shownPage.current = pages?.page;
    getEngine().closing = null;
    clearOpenFailures(getEngine().failed, live.current.isOpen);
    const { store: shown, flight } = getEngine();
    if (shown?.tree) dropClosedEmptyLists(shown, (listId) => [...flight.values()].some((entry) => entry.list.id === listId));
    apiRef.current.publish();
    apiRef.current.pumpSoon(true);
  }, [expanded, pages?.page, getEngine]);

  const refresh = useCallback(() => apiRef.current.refreshFor("refresh"), []);
  const retry = useCallback(() => apiRef.current.retry(), []);
  const retryTreeList = useCallback((rowId: string) => apiRef.current.retry(treeListId(rowId)), []);
  const reshape = useCallback(() => requestReshape("soon"), [requestReshape]);
  useEffect(() => {
    setReshapeListener(requestReshape);
    return () => setReshapeListener(null);
  }, [setReshapeListener, requestReshape]);
  useEffect(() => {
    setSettleListener(() => {
      if (live.current.options.refreshAfterSave !== false) apiRef.current.refreshFor("save");
    });
    return () => setSettleListener(null);
  }, [setSettleListener]);

  const handledChanges = useRef(new WeakSet<object>());
  const onDataChange = useCallback(
    (next: readonly TData[], change: DataChange<TData>) => {
      if (handledChanges.current.has(change)) return;
      handledChanges.current.add(change);
      apiRef.current.applyUpdates(change as DataChange<never>, next);
      const onChange = live.current.options.onDataChange;
      if (onChange) isolate("onDataChange", () => onChange(next, change));
    },
    [],
  );

  const refreshAfterSave = useCallback((report: SaveRefreshReport) => apiRef.current.refreshForSaves(report), []);
  const { onSave, wrapSave } = useSaveRefresh({ onSave: options.onSave, refreshAfterSave: options.refreshAfterSave as SaveRefreshPolicy | undefined }, refreshAfterSave);
  const paged = pages !== undefined;
  const ownPlugins = useMemo(() => (paged ? [...guardPlugins, ...pagerPlugins] : guardPlugins), [paged, guardPlugins, pagerPlugins]);
  const plugins = useMountedPlugins(ownPlugins, options.plugins);
  const getRowId = useCallback((row: TData, index: number) => (row === undefined ? holeRowId(index) : live.current.options.getRowId(row, index)), []);
  const pivotable = (spec.aggregates?.length ?? 0) > 0 && groupBy.length <= MAX_PIVOT_LEVELS;
  const treeShown = treeMode && (view.laidFor ?? groupBy).length === 0;
  const groupLayout = useMemo<ServerGroupLayout>(() => ({ rows: view.slots, leafCount: view.leafCount, ...(view.pivotHold?.layout ? { pivot: view.pivotHold.layout } : null), ...(pivotable ? null : { pivotable: false as const }), ...(treeShown ? { tree: { ...(view.tree ?? EMPTY_TREE), retry: retryTreeList } } : null) }), [view, pivotable, treeShown, retryTreeList]);

  const providerProps = useMemo<UseDataGridServerRowsScrollProviderProps<TData>>(
    () => ({
      data: view.data as TData[],
      getRowId,
      onDataChange,
      ...(onSave ? { onSave } : {}),
      onRenderedRowsChange,
      sortMode: "server",
      filterMode: "server",
      sortState: spec.sorts as UseDataGridServerRowsScrollProviderProps<TData>["sortState"],
      onSortChange,
      filterState: spec.filters as UseDataGridServerRowsScrollProviderProps<TData>["filterState"],
      onFilterChange,
      filterJoin: spec.filterJoin ?? "and",
      onFilterJoinChange,
      searchText: spec.searchText,
      onSearchTextChange,
      totalRowCount: view.data.length,
      checkedRowsLifetime: "across-filters",
      headerClickBehavior: "sort",
      plugins,
      groupBy: view.laidFor ?? groupBy,
      onGroupByChange,
      pivot: pivotSpec,
      onPivotChange,
      expanded,
      onExpandedChange: setExpanded,
      isExpandedByDefault: rule,
      groupMode: "server",
      ...(view.held ? { serverHeld: true as const } : null),
      groupLayout,
      ...(treeShown ? { getParentId: options.getParentId } : null),
    }),
    [view, getRowId, onDataChange, onSave, onRenderedRowsChange, spec, onSortChange, onFilterChange, onFilterJoinChange, onSearchTextChange, plugins, groupBy, onGroupByChange, pivotSpec, onPivotChange, expanded, setExpanded, rule, groupLayout, treeShown, options.getParentId],
  );
  useRegisteredWiring(providerProps, wrapSave);
  const rootProps = useMemo<UseDataGridServerRowsRootProps>(() => ({ loading, error, onRetry: retry }), [loading, error, retry]);
  const gridProps = useMemo(() => ({ ...providerProps, ...rootProps }), [providerProps, rootProps]);

  const getLoadedRanges = useCallback((): readonly RowRange[] => {
    const ranges: RowRange[] = [];
    const data = getEngine().view?.data ?? [];
    const slots = new Set(getEngine().view?.slots.map((slot) => slot.viewRow));
    data.forEach((row, index) => {
      if (row === undefined && !slots.has(index)) return;
      const last = ranges.at(-1);
      if (last && last.end === index) last.end = index + 1;
      else ranges.push({ start: index, end: index + 1 });
    });
    return ranges;
  }, [getEngine]);
  const evict = useCallback((range: RowRange) => apiRef.current.evictRange(range), []);

  const status = error !== null ? "error" : loading ? "loading" : "ready";
  const result: UseDataGridServerRowsScrollResult<TData> = { gridProps, providerProps, rootProps, spec, totalRowCount: view.leafCount, status, loading, error, retry, refresh, reshape, canRevalidate: () => true, unloadedCount: view.holes, getLoadedRanges, evict };
  const groupProps = useMemo(() => ({ groupBy, onGroupByChange, pivot: pivotSpec, onPivotChange, expanded, onExpandedChange: setExpanded }), [groupBy, onGroupByChange, pivotSpec, onPivotChange, expanded, setExpanded]);
  const answered = !view.loading && view.laidFor !== undefined && view.laidFor.join("\u0000") === groupBy.join("\u0000");
  return { result, groupProps, pager, pagerPlugins, groupCount: view.groupCount, answered };
}

function noop() {}
const noopFlag = (_immediate: boolean) => {};
const noopReason = (_reason: FetchReason) => {};
const noopReport = (_report: SaveRefreshReport) => {};
const noopChange = (_change: DataChange<never>, _next?: readonly unknown[]) => {};
const noopRange = (_range: RowRange) => {};
const noopRetry = (_listId?: string) => {};

function firstViewRow<TData>(view: GroupView<TData>, list: GroupList<TData>, offset: number): number {
  for (let row = 0; row < view.owners.length; row++) if (view.owners[row] === list && view.offsets[row] === offset) return row;
  return -1;
}

function indexRows<TData>(store: GroupStore<TData>, idOf: (row: TData, index: number) => string) {
  const index = new Map<string, { list: GroupList<TData>; offset: number }>();
  for (const list of store.lists.values()) {
    if (list.kind !== "rows") continue;
    list.entries.forEach((row, offset) => {
      if (row !== undefined) index.set(idOf(row as TData, offset), { list, offset });
    });
  }
  return index;
}
