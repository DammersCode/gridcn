"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { serverSpecKey, type DataChange, type RowRange, type ServerSpec } from "@/registry/default/blocks/data-grid/data-grid";
import { COLLAPSED, hasActiveFilters, holeRowId, normalizeExpanded, pivotSorts, type ExpandedRuleCtx, type ExpandedState, type ServerGroupLayout } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { isolatedRule, openTestOf, type OpenDefaults } from "./open-rule";
import { layoutView, treeListId } from "./group-lists";
import { DEFAULT_PAGE_SIZES } from "@/registry/default/blocks/data-grid-pagination/pagination-math";
import { isGroupsAnswer, pageWindowOf, seedGroupStore, useGroupPager, type GroupPagesConfig } from "./group-pages";
import { activeRequestSpec, type FetchReason } from "./read-answer";
import { useRefreshGuard } from "./refresh-guard";
import { useSaveRefresh, type SaveRefreshReportOf } from "./save-refresh";
import { clearOpenFailures, dropClosedEmptyLists, treeEnabled, type UseDataGridServerRowsTreeOptions } from "./tree-lists";
import { EMPTY_TREE } from "./tree-blocks";
import type { UseDataGridServerRowsScrollProviderProps, UseDataGridServerRowsScrollResult } from "./scroll-types";
import { isolate, useControlled, useMountedPlugins, useRegisteredWiring, useReshape, useRevalidation, withoutPivot, type ServerPivotOptions, type ServerSpecState } from "./server-state";
import { blockSizeOf, createEngine, emptyView, MAX_PIVOT_BLOCK_SIZE, pivotOf, type Engine, type GroupApi, type GroupBlocksOptions, type GroupEnv, type GroupSource, type LiveGroups, type ViewState } from "./group-engine";
import { groupApiOf } from "./group-refresh";
import type { UseDataGridServerRowsRootProps } from "./use-data-grid-server-rows";
// file-local declaration, so the literal below typechecks in consumers without @types/node
declare const process: { env: { NODE_ENV?: string | undefined } };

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
  const ids = spec.pivot?.columnIds ?? NO_GROUPS;
  const groupBy = spec.groupBy ?? NO_GROUPS;
  const [only] = ids;
  if (ids.length !== 1 || only === undefined || groupBy.length < 1 || groupBy.length > MAX_PIVOT_LEVELS || !spec.aggregates?.length || groupBy.includes(only)) return null;
  return only;
}

/** The spec a request carries: under pivot only the `groupBy` and pivot sorts, and no `pivot` that cannot be sent. */
function requestSpecOf(spec: ServerSpec, pivot: string | null): ServerSpec {
  if (pivot === null) return spec.pivot ? withoutPivot(spec) : spec;
  const sorts = pivotSorts(spec.sorts, spec.groupBy ?? NO_GROUPS, [pivot]);
  return sorts === spec.sorts ? spec : { ...spec, sorts };
}

/** Whether the options opt in to grouping; read once per hook, so the choice holds for its life. */
export function groupsEnabled(options: { spec?: { groupBy?: unknown } | undefined; defaultSpec?: unknown; expanded?: unknown; defaultExpanded?: unknown; onExpandedChange?: unknown; hasChildren?: unknown; getParentId?: unknown }): boolean {
  const seed = options.defaultSpec;
  const seeded = typeof seed === "object" && seed !== null && "groupBy" in seed && seed.groupBy !== undefined;
  return options.spec?.groupBy !== undefined || seeded || options.expanded !== undefined || options.defaultExpanded !== undefined || options.onExpandedChange !== undefined || treeEnabled(options);
}

/**
 * The group engine of scroll mode: one list per open group, loaded by offset in blocks. The core lays the group rows out from the
 * `groupLayout` this hook builds, and `data` holds one entry per view row. Group requests carry offsets, never a cursor.
 */
export function useGroupBlocks<TData, TCursor = never>(options: GroupBlocksOptions<TData, TCursor>, specState: ServerSpecState, active: boolean, source: GroupSource<TData, TCursor>) {
  const pagesIn = source.pages;
  const { spec, onSortStateChange, onFilterStateChange, onFilterJoinChange, onSearchTextChange, onGroupByChange, pivot: pivotSpec, onPivotChange } = specState;
  const groupBy = spec.groupBy ?? NO_GROUPS;
  const [treeMode] = useState(() => treeEnabled(options));
  const treeStore = treeMode && groupBy.length === 0;
  const pivot = pivotColumnOf(spec);
  // Under pivot a page is one block, so the pager, the window, and the requests all count pages of the clamped size.
  const pivotSizes = useMemo(() => pivotPageSizes(pagesIn?.pageSizeOptions), [pagesIn?.pageSizeOptions]);
  const pages = pagesIn && pivot !== null ? pivotPagesOf(pagesIn, pivotSizes) : pagesIn;
  const requestSpec = useMemo(() => activeRequestSpec(requestSpecOf(spec, pivot)), [spec, pivot]);
  // Without pivot an aggregate change reloads the group rows in place; under pivot the aggregates are the values of the held set.
  const requestKey = serverSpecKey(pivot === null ? { ...requestSpec, aggregates: undefined } : requestSpec);
  const engineKey = pages ? `${requestKey}|${pages.pageSize}` : requestKey;
  const aggregateKey = JSON.stringify(spec.aggregates ?? []);
  const [rawExpanded, setExpanded] = useControlled(options.expanded, () => options.defaultExpanded ?? (options.isExpandedByDefault ? ({ mode: "rule", ids: [] } satisfies ExpandedState) : COLLAPSED), options.onExpandedChange, "onExpandedChange");
  const expanded = useMemo(() => (normalizeExpanded(rawExpanded).mode === "expanded" ? COLLAPSED : normalizeExpanded(rawExpanded)), [rawExpanded]);
  const [{ rule, adopt: adoptRule }] = useState(() => isolatedRule(options.isExpandedByDefault));
  useLayoutEffect(() => adoptRule(options.isExpandedByDefault));
  const [defaults] = useState((): OpenDefaults => ({ key: "", map: new Map() }));
  const [seed] = useState(() => (active && isGroupsAnswer(options.initialAnswer) ? { answer: options.initialAnswer, key: engineKey } : null));
  const [view, setView] = useState<ViewState<TData>>(() => {
    const store = seed && seedGroupStore<TData>(seed.answer, groupBy, blockSizeOf(options, pages, pivot), (pages?.page ?? 1) - 1, spec.aggregates ?? [], pivot ?? undefined);
    return store ? { ...layoutView(store, openTestOf(defaults, rule, expanded), () => undefined, pageWindowOf(pages)), loading: false, groupCount: store.lists.get("")?.count ?? null, ...pivotOf(store) } : emptyView();
  });
  const [error, setError] = useState<unknown>(null);
  const guard = useRefreshGuard({ trackUnacknowledged: true, gridStores: specState.gridStores, onSearchByWordChange: specState.onSearchByWordChange, onGridFilters: specState.onGridFilters });
  const { plugins: guardPlugins, setSettleListener, setReshapeListener } = guard;
  const { pager, plugins: pagerPlugins } = useGroupPager(pages, view.groupCount, treeStore ? "roots" : "groups");
  const seedRef = useRef(seed);

  const pivotHold = view.pivotHold;
  const isOpen = useMemo(() => openTestOf(defaults, rule, expanded), [defaults, rule, expanded]);
  const live = useRef<LiveGroups<TData, TCursor>>({ options, source, spec, requestSpec, pivot, pivotHold, expanded, isOpen, groupBy, active, pages, engineKey, treeStore, setExpanded });
  useLayoutEffect(() => {
    live.current = { options, source, spec, requestSpec, pivot, pivotHold, expanded, isOpen, groupBy, active, pages, engineKey, treeStore, setExpanded };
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
  const loading = view.loading;
  const apiRef = useRef<GroupApi<TData>>({ seedStore: noop, pump: noop, pumpSoon: noopFlag, publish: noop, reset: noop, refreshFor: noopReason, refreshForSaves: noopReport<TData>, staleGroupBlocks: noop, retry: noopRetry, applyUpdates: noopChange<TData>, evictRange: noopRange });
  const { request: requestReshape, cancel: cancelReshape } = useReshape({ delay: active ? options.reshapeDelayMs : false, ordered: spec.sorts.length > 0 || hasActiveFilters(spec.filters), run: () => apiRef.current.refreshFor("refresh"), busy: loading, resetKey: requestKey, warn });
  const restartClock = useRevalidation({ interval: active ? options.revalidateIntervalMs : undefined, onTick: () => apiRef.current.refreshFor("refresh"), busy: loading, resetKey: requestKey });

  const env: GroupEnv<TData, TCursor> = { getEngine, live, apiRef, seedRef, setView, setError, guard, specState, defaults, rule, warn, requestReshape, cancelReshape, restartClock };
  useLayoutEffect(() => {
    apiRef.current = groupApiOf(env);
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
  }, [engineKey, active, getEngine]);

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
    // The layout records the default of each laid parent, which the readers below need after a change of mode or depth.
    apiRef.current.publish();
    const failures = getEngine().failed.size;
    clearOpenFailures(getEngine().failed, live.current.isOpen);
    const { store: shown, flight } = getEngine();
    if (shown?.tree) dropClosedEmptyLists(shown, (listId) => [...flight.values()].some((entry) => entry.list.id === listId));
    if (getEngine().failed.size !== failures) apiRef.current.publish();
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
      apiRef.current.applyUpdates(change, next);
      const onChange = live.current.options.onDataChange;
      if (onChange) isolate("onDataChange", () => onChange(next, change));
    },
    [],
  );

  const refreshAfterSave = useCallback((report: SaveRefreshReportOf<TData>) => apiRef.current.refreshForSaves(report), []);
  const { onSave, wrapSave } = useSaveRefresh({ onSave: options.onSave, refreshAfterSave: options.refreshAfterSave }, refreshAfterSave);
  const paged = pages !== undefined;
  const ownPlugins = useMemo(() => (paged ? [...guardPlugins, ...pagerPlugins] : guardPlugins), [paged, guardPlugins, pagerPlugins]);
  const plugins = useMountedPlugins(ownPlugins, options.plugins);
  const getRowId = useCallback((row: TData, index: number) => (row === undefined ? holeRowId(index) : live.current.options.getRowId(row, index)), []);
  const pivotable = (spec.aggregates?.length ?? 0) > 0 && groupBy.length <= MAX_PIVOT_LEVELS;
  const treeShown = treeMode && (view.laidFor ?? groupBy).length === 0;
  const groupLayout = useMemo<ServerGroupLayout>(() => ({ rows: view.slots, leafCount: view.leafCount, ...(view.pivotHold?.layout ? { pivot: view.pivotHold.layout } : null), ...(pivotable ? null : { pivotable: false as const }), ...(treeShown ? { tree: { ...(view.tree ?? EMPTY_TREE), retry: retryTreeList } } : null) }), [view, pivotable, treeShown, retryTreeList]);

  const providerProps = useMemo<UseDataGridServerRowsScrollProviderProps<TData>>(
    () => ({
      data: view.data as readonly TData[], // group rows and unloaded rows are `undefined`; getRowId gives them hole ids
      getRowId,
      onDataChange,
      ...(onSave ? { onSave } : {}),
      onRenderedRowsChange,
      sortMode: "server",
      filterMode: "server",
      sortState: spec.sorts as UseDataGridServerRowsScrollProviderProps<TData>["sortState"], // the result type keeps a mutable array for compatibility; the grid never writes it
      onSortStateChange,
      filterState: spec.filters as UseDataGridServerRowsScrollProviderProps<TData>["filterState"], // the result type keeps a mutable array for compatibility; the grid never writes it
      onFilterStateChange,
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
    [view, getRowId, onDataChange, onSave, onRenderedRowsChange, spec, onSortStateChange, onFilterStateChange, onFilterJoinChange, onSearchTextChange, plugins, groupBy, onGroupByChange, pivotSpec, onPivotChange, expanded, setExpanded, rule, groupLayout, treeShown, options.getParentId],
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
function noopReport<TData>(_report: SaveRefreshReportOf<TData>) {}
function noopChange<TData>(_change: DataChange<TData>, _next?: readonly TData[]) {}
const noopRange = (_range: RowRange) => {};
const noopRetry = (_listId?: string) => {};
