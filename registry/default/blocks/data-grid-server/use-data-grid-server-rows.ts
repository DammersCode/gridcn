"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { EMPTY_SERVER_SPEC, defaultGetRowId, type ExpandedRuleCtx, type ExpandedState, type PivotSpec, type ServerGroupLayout } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { serverSpecKey, type DataChange, type DataGridPlugin, type FilterNode, type GridErrorEvent, type RowRange, type ServerSpec, type SortSpec } from "@/registry/default/blocks/data-grid/data-grid";
import { useDataGridServerPager, type DataGridPaginationControls } from "@/registry/default/blocks/data-grid-pagination/data-grid-pagination";
import { DEFAULT_PAGE_SIZES, usablePageSize } from "@/registry/default/blocks/data-grid-pagination/pagination-math";
import { MAX_ROW_COUNT, type FetchReason, type ReadAnswer, type ServerFetchAnswer, type ServerRowsAnswer, type ServerRowsPageRequest, type WithRowId } from "./read-answer";
import { abortPrefetch, adoptLanded, applyPageChange, initialSettled, refreshOnSettle, landPage, prefetchNext, readInitial, requestPage, shownPage, type CursorChain, type Landed, type PrefetchEntry, type Settled } from "./pages-requests";
import type { ServerGroupsAnswer } from "./read-groups-answer";
import type { UseDataGridServerRowsScrollOptions } from "./scroll-blocks";
import type { UseDataGridServerRowsScrollResult } from "./scroll-types";
import { useScrollRows } from "./use-scroll-rows";
import { groupsEnabled, useGroupBlocks, type UseDataGridServerRowsGroupOptions } from "./use-group-blocks";
import { treeEnabled } from "./tree-lists";
import { pruneIds, useRefreshGuard, type ProtectedRows } from "./refresh-guard";
import { useSaveRefresh, type SaveRefreshOptions, type SaveRefreshPolicy } from "./save-refresh";
import { reportLoadFailure, useControlled, useMountedPlugins, useRegisteredWiring, useReshape, useRevalidation, useServerSpec } from "./server-state";
// file-local declaration, so the literal below typechecks in consumers without @types/node
declare const process: { env: { NODE_ENV?: string | undefined } };

export type { DataSourceState } from "./server-state";
export type { FetchReason, ServerRowsAnswer, ServerRowsPageRequest, ServerRowsRequest } from "./read-answer";
export type { UseDataGridServerRowsScrollOptions, UseDataGridServerRowsScrollProviderProps, UseDataGridServerRowsScrollResult } from "./scroll-blocks";

/** Options of {@link useDataGridServerRows} in pages mode. */
export type UseDataGridServerRowsOptions<TData, TCursor = never> = {
  /** `"pages"` fetches one page per state and drives `pager`. Fixed for the life of the hook. Default `"pages"`. */
  mode?: "pages" | undefined;
  /** Identifies a row. Default: the row's `id` field (a string or number), the same default as `DataGridProvider`; a row without one throws. */
  getRowId?: ((row: TData, index: number) => string) | undefined;
  fetchRows: (request: ServerRowsPageRequest<TCursor>) => Promise<ServerFetchAnswer<TData, TCursor>>;
  /** Rows per page while `pageSize` is not controlled. Default: the first of `pageSizeOptions`. */
  defaultPageSize?: number | undefined;
  /** Controls the page size; pair it with `onPageSizeChange`. */
  pageSize?: number | undefined;
  onPageSizeChange?: ((pageSize: number) => void) | undefined;
  /** Page sizes the footer offers. Default 10, 25, 50, 100. */
  pageSizeOptions?: readonly number[] | undefined;
  /** First page while `page` is not controlled. Default 1. */
  defaultPage?: number | undefined;
  /** Controls the current page; pair it with `onPageChange`. A page that is not a whole number of at least 1 reads as page 1. */
  page?: number | undefined;
  onPageChange?: ((page: number) => void) | undefined;
  /**
   * The sort, filter, and search while `spec` is not controlled. A function runs once on the client after mount, so it can read
   * `localStorage`; it returns the spec or `undefined`. The first request waits for it. An `initialAnswer` is the answer for the empty spec in that case.
   */
  defaultSpec?: Partial<ServerSpec> | (() => Partial<ServerSpec> | undefined) | undefined;
  /** Controls the sort, filter, and search; pair it with `onSpecChange`. */
  spec?: ServerSpec | undefined;
  onSpecChange?: ((spec: ServerSpec) => void) | undefined;
  /**
   * Keeps the old rows on screen after a spec or page change until the answers for the rendered rows land. The grid refuses
   * the writes of user gestures meanwhile. `false` never starts the hold. A flat page keeps its
   * rows until the next page lands, and a grouped or pivoted grid shows the empty state after a spec change. Default `true`.
   */
  enableHold?: boolean | undefined;
  /** Receives a failed request as a `load-failed` event with `retry`, in place of the grid's `onError`. */
  onError?: ((event: GridErrorEvent) => void) | undefined;
  /**
   * Milliseconds between `refresh()` calls the hook runs itself while the page is visible. A tick waits for a request in flight,
   * and every refresh restarts the clock. At least 1000. Off by default.
   */
  revalidateIntervalMs?: number | undefined;
  /**
   * Milliseconds to wait after a push marked a row stale before the hook runs a `refresh()` (a reshape) so the server places the
   * rows again. The first push starts the wait and later pushes join it, so a steady feed reshapes at most once per delay. A
   * reshape that falls due during a request, or while the page is hidden, waits and runs once. At least 250. Default 1000 while the
   * spec has a sort or a filter, and off otherwise; `false` turns it off, and a stale row then waits for `reshape()`, `refresh()`, or a spec change.
   */
  reshapeDelayMs?: number | false | undefined;
  /**
   * Fetches the page after the current one in the background once the current page has landed. The pager shows that page with no
   * request. The prefetch is a plain page request; a failure is silent. A refresh, a revalidation tick, a spec or page size change,
   * a local insert, delete, or move, and the start of a save drop it. A landed page that the pager does not reach within
   * `revalidateIntervalMs` (30 seconds without it) is dropped too. While a save is pending, the prefetch waits. Default `false`.
   */
  prefetchNextPage?: boolean | undefined;
  /** Fires after the rows of a request land, with the range they cover. */
  onLoaded?: ((range: RowRange) => void) | undefined;
  /** Fires after the hook keeps an edit, insert, delete, or revert. A provider `onDataChange` after the spread runs next to the merge. */
  onDataChange?: ((next: readonly TData[], change: DataChange<TData>) => void) | undefined;
  /** Saves a change; spread to the provider through `gridProps.onSave`, where it behaves as the `DataGridProvider` prop of the same name. The hook refreshes after saves settle by `refreshAfterSave`. */
  onSave?: SaveRefreshOptions<TData>["onSave"] | undefined;
  /** When the hook calls `refresh()` after `onSave` settles: `"settled"` once after every save in flight (default), `"each"` after saves settle without waiting for the saves in flight, `false` never, or a function that gets the counts and returns whether to refresh. */
  refreshAfterSave?: SaveRefreshPolicy | undefined;
  /** Plugins the hook mounts after its refresh guard, through `gridProps.plugins`. */
  plugins?: readonly DataGridPlugin<unknown>[] | undefined;
  /**
   * The answer for the first state (`defaultSpec`, `defaultPage`, the first page size), for example from a Server Component.
   * The hook shows it without a request, so the server HTML holds the rows; the next state fetches as usual. It counts as
   * untrusted input like any answer. `onLoaded` does not fire for it.
   */
  initialAnswer?: ServerRowsAnswer<TData, TCursor> | ServerGroupsAnswer | undefined;
};

/** Return value of {@link useDataGridServerRows}. */
export type UseDataGridServerRowsResult<TData> = {
  /** Spread onto `<DataGrid {...server.gridProps} columns={columns} />`. */
  gridProps: UseDataGridServerRowsProviderProps<TData> & UseDataGridServerRowsRootProps;
  /** The part of `gridProps` for `<DataGridProvider>` in a composed layout. */
  providerProps: UseDataGridServerRowsProviderProps<TData>;
  /** The part of `gridProps` for `<DataGridRoot>` in a composed layout: the loading flag and the error state. */
  rootProps: UseDataGridServerRowsRootProps;
  /** The sort, filter, and search text of the current request. */
  spec: ServerSpec;
  /** The row count of the result; `null` when the server sends none. */
  totalRowCount: number | null;
  /** Spread onto `<DataGridPaginationBar {...server.pager} />`. */
  pager: DataGridPaginationControls;
  /** `"error"` wins over `"loading"`. */
  status: "loading" | "error" | "ready";
  /** A request of the current spec is in flight. */
  loading: boolean;
  /** The failure of the current request, or `null`. It clears when a new request starts. */
  error: unknown;
  /** Repeats the request that failed. Does nothing without an error. */
  retry: () => void;
  /**
   * Fetches the current page again and keeps the rows on screen until the answer lands. A row with a pending edit, delete, or in-flight save keeps its local state.
   * A pending insert stays at the end of the page, so the page can exceed `pageSize` until its save settles; when the last pending insert or delete settles, the hook calls it once, unless `refreshAfterSave` is `false`.
   * The hook also calls it after saves settle by `refreshAfterSave`; call it yourself with `refreshAfterSave: false` or a void `onSave`.
   */
  refresh: () => void;
  /** Asks the server to place the pushed rows again: one `refresh()` on the next frame, or after `reshapeDelayMs` when it is set. Calls in one frame join. */
  reshape: () => void;
};

/** Props of {@link UseDataGridServerRowsResult.gridProps} that belong to `DataGridProvider`. */
export type UseDataGridServerRowsProviderProps<TData> = {
  data: readonly TData[];
  getRowId: (row: TData, index: number) => string;
  /** Keeps the rows in step with edits, inserts, deletes, and reverts of a refused save. Send changes to your API from `onSave`. */
  onDataChange: (next: readonly TData[], change: DataChange<TData>) => void;
  /** Present when the hook got an `onSave`. */
  onSave?: SaveRefreshOptions<TData>["onSave"] | undefined;
  sortMode: "server";
  filterMode: "server";
  sortState: SortSpec[];
  onSortStateChange: (next: SortSpec[]) => void;
  filterState: FilterNode[];
  onFilterStateChange: (next: FilterNode[]) => void;
  filterJoin: "and" | "or";
  onFilterJoinChange: (next: "and" | "or") => void;
  searchText: string;
  onSearchTextChange: (next: string) => void;
  /** The row count of the result; `null` when the server sends none. */
  totalRowCount: number | null;
  /** Keeps checks by row id across pages and server sorts and filters. */
  checkedRowsLifetime: "across-filters";
  /** The refresh guard that keeps a refresh from overwriting a row with a pending save or an open edit, then the `plugins` option. */
  plugins: readonly DataGridPlugin<unknown>[];
  /** Sorts on a header click. Override it after the spread. */
  headerClickBehavior: "sort";
  /** @internal Present while the old rows stay on screen across a switch between grouped and flat rows: the grid refuses user gestures that write. */
  serverHeld?: true | undefined;
  /** @internal Present while the source groups: reports the rendered rows so the open groups load their rows. */
  onRenderedRowsChange?: ((range: RowRange) => void) | undefined;
  /** Present while the source groups: the group columns, outermost first. */
  groupBy?: readonly string[] | undefined;
  /** Present while the source groups. */
  onGroupByChange?: ((next: readonly string[]) => void) | undefined;
  /** Present while the source groups: the pivot of the spec, `{ columnIds: [] }` when off. */
  pivot?: PivotSpec | undefined;
  /** Present while the source groups. */
  onPivotChange?: ((next: PivotSpec) => void) | undefined;
  /** Present while the source groups: the open groups. */
  expanded?: ExpandedState | undefined;
  /** Present while the source groups. */
  onExpandedChange?: ((next: ExpandedState) => void) | undefined;
  /** Present while the source groups: one function for the life of the hook that calls the latest `isExpandedByDefault`. */
  isExpandedByDefault?: ((ctx: ExpandedRuleCtx) => boolean) | undefined;
  /** Present while `groupBy` is not empty. */
  groupMode?: "server" | undefined;
  /** Present while `groupBy` is not empty. */
  groupLayout?: ServerGroupLayout | undefined;
};

/** Props of {@link UseDataGridServerRowsResult.gridProps} that belong to `DataGridRoot`. */
export type UseDataGridServerRowsRootProps = {
  loading: boolean;
  error: unknown;
  onRetry: () => void;
};

/**
 * One server data source for the grid. It owns the sort, filter, and search unless you control them, aborts the request a
 * newer state replaces, and keeps the last good rows on screen while the next request runs or after an error. The state is
 * the grid's controlled state, so it works outside the provider and needs no bridge component.
 *
 * `mode: "pages"` (default) fetches one page per state and goes back to page 1 when the spec or the page size changes.
 * An answer with `nextCursor` makes pages a cursor source: the hook keeps the cursor of every page it reached, sends it back
 * as `cursor`, and drops the chain when the spec or the page size changes. Such a pager has no count and no jump past the chain.
 * `mode: "scroll"` fetches fixed-size blocks as the rendered rows move. An answer with `totalRowCount` makes it random access;
 * an answer with `nextCursor`, or with neither, makes it sequential: the loaded rows plus one block of skeletons.
 * The mode is fixed for the life of the hook.
 */
export function useDataGridServerRows<TData, TCursor = never>(options: UseDataGridServerRowsScrollOptions<TData, TCursor> & UseDataGridServerRowsGroupOptions<TData>): UseDataGridServerRowsScrollResult<TData>;
export function useDataGridServerRows<TData, TCursor = never>(options: UseDataGridServerRowsOptions<TData, TCursor> & UseDataGridServerRowsGroupOptions<TData>): UseDataGridServerRowsResult<TData>;
export function useDataGridServerRows<TData, TCursor = never>(options: (UseDataGridServerRowsOptions<TData, TCursor> & UseDataGridServerRowsGroupOptions<TData>) | (UseDataGridServerRowsScrollOptions<TData, TCursor> & UseDataGridServerRowsGroupOptions<TData>)) {
  const firstMode = useRef({ mode: options.mode ?? "pages", warned: false });
  if (process.env.NODE_ENV !== "production" && !firstMode.current.warned && (options.mode ?? "pages") !== firstMode.current.mode) {
    firstMode.current.warned = true;
    console.warn(`[data-grid-server] mode changed from "${firstMode.current.mode}" to "${options.mode ?? "pages"}"; the mode is fixed for the life of the hook, so remount it with a key`);
  }
  const [pagerWatch] = useState(() => new PagerWatch());
  const resolved = options.getRowId ? options : { ...options, getRowId: defaultGetRowId };
  // as: the spread over defaultGetRowId does not narrow getRowId to required, nor resolved to one member of the mode union
  // eslint-disable-next-line react-hooks/rules-of-hooks -- the mode is fixed for the life of the hook, so each render calls the same hooks
  return resolved.mode === "scroll" ? useScrollRows(resolved as WithRowId<UseDataGridServerRowsScrollOptions<TData, TCursor> & UseDataGridServerRowsGroupOptions, TData>) : pagerWatch.attach(usePagesRows(resolved as WithRowId<UseDataGridServerRowsOptions<TData, TCursor> & UseDataGridServerRowsGroupOptions, TData>, pagerWatch));
}

function usePagesRows<TData, TCursor>(options: WithRowId<UseDataGridServerRowsOptions<TData, TCursor> & UseDataGridServerRowsGroupOptions, TData>, pagerWatch: PagerWatch): UseDataGridServerRowsResult<TData> {
  const { pageSizeOptions = DEFAULT_PAGE_SIZES } = options;
  const [rawPageSize, setPageSize] = useControlled(options.pageSize, () => options.defaultPageSize ?? pageSizeOptions[0] ?? DEFAULT_PAGE_SIZES[0], options.onPageSizeChange, "onPageSizeChange");
  const pageSize = usablePageSize(rawPageSize) ?? pageSizeOptions[0] ?? DEFAULT_PAGE_SIZES[0];
  const [rawPage, setPage] = useControlled(options.page, () => options.defaultPage ?? 1, options.onPageChange, "onPageChange");
  const maxPage = Math.max(1, Math.ceil(MAX_ROW_COUNT / Math.max(1, pageSize)));
  const wantedPage = Number.isSafeInteger(rawPage) && rawPage >= 1 ? Math.min(rawPage, maxPage) : 1;
  const noError: unknown = null;
  const live = useRef({ options, spec: EMPTY_SERVER_SPEC, page: wantedPage, pageSize, settledOnce: false, requested: false, error: noError, leftInitial: false });
  const [grouping] = useState(() => groupsEnabled(options));
  const specState = useServerSpec(
    options,
    () => {
      if (live.current.settledOnce) setPage(1);
    },
    grouping,
  );
  const { spec, ready: specReady, onSortStateChange, onFilterStateChange, onFilterJoinChange, onSearchTextChange, gridStores } = specState;
  const [tree] = useState(() => treeEnabled(options));
  const grouped = grouping && (tree || (spec.groupBy?.length ?? 0) > 0);
  const chainKey = `${serverSpecKey(spec)}|${pageSize}`;
  const chain = useRef<CursorChain<TCursor>>({ key: chainKey, cursors: new Map([[1, undefined]]) });
  const [initial] = useState(() => readInitial<TData, TCursor>(options, spec, wantedPage, pageSize));
  const [settled, setSettled] = useState<Settled<TData>>(() => initialSettled(initial, chainKey));
  const cursorSource = settled.chainKey === chainKey && settled.cursorSource;
  const awaitingChain = !cursorSource && settled.cursorSource;
  const page = cursorSource ? Math.min(wantedPage, settled.furthestPage) : awaitingChain ? 1 : wantedPage;
  const [tick, setTick] = useState(0);
  const { plugins: guardPlugins, protectedRows, saveMark, savedSince, pruneSaves, overlayPushed, updateRowOf, savingRows, setSaveStartListener, setSavesSettledListener, setReshapeListener, setSettleListener } = useRefreshGuard({ gridStores: specState.gridStores });
  const retryRef = useRef(() => {});
  const [landed, setLanded] = useState<Landed<TData, TCursor> | null>(null);

  const specKey = serverSpecKey(spec);
  const view = `${specKey}|${page}|${pageSize}`;
  const key = `${view}|${tick}${specReady ? "" : "|seeding"}`;
  const deleted = useRef(new Set<string>());
  const prefetch = useRef<PrefetchEntry | null>(null);
  const openMarks = useRef<{ main: number | null; prefetch: number | null }>({ main: null, prefetch: null });
  const adoptedKey = useRef<string | null>(null);
  const nextReason = useRef<FetchReason>("load");

  const warned = useRef(new Set<string>());
  const warn = useCallback((kind: string, message: string) => {
    if (process.env.NODE_ENV === "production" || warned.current.has(kind)) return;
    warned.current.add(kind);
    console.warn(`[data-grid-server] ${message}`);
  }, []);

  const releaseMarks = useCallback(() => {
    const { main, prefetch: ahead } = openMarks.current;
    pruneSaves(main === null ? ahead : ahead === null ? main : Math.min(main, ahead));
    if (main === null && ahead === null) pruneIds(deleted.current, savingRows());
  }, [pruneSaves, savingRows]);

  const commitLanding = useCallback(
    (read: ReadAnswer<TData, TCursor>, landing: { key: string; view: string; page: number; start: number; guard: ProtectedRows; mark: number }) => landPage({ live, chain, deleted, setSettled, chainKey, savedSince, protectedRows, overlayPushed }, read, landing),
    [savedSince, protectedRows, overlayPushed, chainKey],
  );

  const failRequest = useCallback((requestKey: string, error: unknown) => {
    const failure = error ?? new Error("fetchRows rejected");
    live.current.settledOnce = true;
    // Set before the render, so a retry from the onError microtask is not a no-op.
    live.current.error = failure;
    setSettled((prev) => ({ ...prev, key: requestKey, error: failure }));
    reportLoadFailure(gridStores, live.current.options.onError, failure, () => retryRef.current());
  }, [gridStores]);

  const dropPrefetch = useCallback(() => {
    const entry = prefetch.current;
    if (entry === null) return;
    prefetch.current = null;
    if (entry.expiry !== null) clearTimeout(entry.expiry);
    if (!entry.landed) entry.controller.abort();
    openMarks.current.prefetch = null;
    releaseMarks();
    setLanded(null);
    if (entry.adopted !== null) setTick((n) => n + 1);
  }, [releaseMarks]);

  // A save can move a row to another page, so a page requested before it is stale.
  useEffect(() => {
    setSaveStartListener(dropPrefetch);
    return () => setSaveStartListener(null);
  }, [setSaveStartListener, dropPrefetch]);

  // The prefetch waits for pending saves; it runs again when the last one settles.
  const [savesSettled, setSavesSettled] = useState(0);
  useEffect(() => {
    setSavesSettledListener(() => setSavesSettled((n) => n + 1));
    return () => setSavesSettledListener(null);
  }, [setSavesSettledListener]);

  useEffect(() => {
    if (!specReady || grouped) return;
    return requestPage({ key, view, spec, chainKey, initial, live, chain, deleted, prefetch, openMarks, adoptedKey, nextReason, savingRows, saveMark, releaseMarks, dropPrefetch, commitLanding, failRequest, warn });
    // `key` stands for spec, page, pageSize, and tick.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const prefetchOn = options.prefetchNextPage === true && !grouped;
  const startPrefetch = useCallback(
    () => prefetchNext({ live, chain, prefetch, openMarks, savingRows, saveMark, releaseMarks, dropPrefetch, commitLanding, failRequest, warn, setLanded }),
    [dropPrefetch, savingRows, saveMark, commitLanding, failRequest, releaseMarks, warn],
  );

  const adoptable = landed !== null && landed.view === view && settled.key !== key ? landed : null;
  const shown = shownPage(settled, adoptable, key, view);

  const loading = shown.key !== key;
  const error = shown.key === key ? shown.error : null;
  useLayoutEffect(() => {
    Object.assign(live.current, { options, spec, page, pageSize, error });
  });

  useLayoutEffect(() => {
    adoptLanded({ key, view, live, deleted, prefetch, openMarks, adoptedKey, savingRows, releaseMarks, commitLanding, setLanded }, adoptable);
    // The effect adopts once per landed entry and key.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [adoptable]);

  useEffect(() => {
    if (!prefetchOn || settled.key !== key || settled.error !== null) {
      if (!prefetchOn) dropPrefetch();
      return;
    }
    const hasNext = settled.totalRowCount !== null ? page * pageSize < settled.totalRowCount : settled.hasMore;
    if (!hasNext || page + 1 > maxPage) return;
    const timer = setTimeout(startPrefetch, 0);
    return () => clearTimeout(timer);
    // The effect follows landings, not local edits of the rows.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [prefetchOn, settled.key, settled.error, settled.totalRowCount, settled.hasMore, key, savesSettled]);

  useEffect(() => () => abortPrefetch(prefetch), []);

  const status = error !== null ? "error" : loading ? "loading" : "ready";
  const pagerNeeded = options.page === undefined && settled.key !== "" && (cursorSource ? settled.hasMore : settled.totalRowCount !== null && settled.totalRowCount > pageSize);
  useEffect(() => {
    if (process.env.NODE_ENV !== "production" && pagerNeeded && !pagerWatch.seen) warn("pager", "pages mode has more rows than one page, but nothing read `pager`; spread `server.pager` onto DataGridPaginationBar or control `page`");
  }, [pagerNeeded, pagerWatch, warn]);
  useEffect(() => {
    if (process.env.NODE_ENV !== "production" && grouped && options.prefetchNextPage === true) warn("prefetch-grouped", "`prefetchNextPage` has no effect while `groupBy` is set: a grouped page loads when the pager moves to it");
  }, [grouped, options.prefetchNextPage, warn]);
  useLayoutEffect(() => {
    if (page !== wantedPage) setPage(page);
  }, [page, wantedPage, setPage]);

  const seenSpecKey = useRef(specKey);
  const seenPage = useRef(page);
  useLayoutEffect(() => {
    const pageMoved = seenPage.current !== page;
    seenPage.current = page;
    if (seenSpecKey.current === specKey) return;
    seenSpecKey.current = specKey;
    // A spec the consumer changed from outside (browser back) lands here; a grid change already reset the page.
    if (live.current.settledOnce && !pageMoved && page !== 1) setPage(1);
  }, [specKey, page, setPage]);

  const retry = useCallback(() => {
    if (live.current.error === null) return;
    nextReason.current = "retry";
    setTick((n) => n + 1);
  }, []);
  useLayoutEffect(() => {
    retryRef.current = retry;
  }, [retry]);
  const restartClockRef = useRef<() => void>(() => {});
  const refreshRef = useRef<(reason: FetchReason) => void>(() => {});
  const { request: requestReshape, cancel: cancelReshape } = useReshape({ delay: grouped ? false : options.reshapeDelayMs, ordered: spec.sorts.length + spec.filters.length > 0, run: () => refreshRef.current("refresh"), busy: loading, resetKey: view, warn });
  const reshape = useCallback(() => requestReshape("soon"), [requestReshape]);
  useEffect(() => {
    setReshapeListener(requestReshape);
    return () => setReshapeListener(null);
  }, [setReshapeListener, requestReshape]);
  const refreshGroups = useRef<() => void>(() => {});
  const refreshFor = useCallback(
    (reason: FetchReason) => {
      // While the group engine answers the spec, a save settling here refreshes that engine.
      if (grouped) return void refreshGroups.current();
      cancelReshape();
      restartClockRef.current();
      nextReason.current = reason;
      setTick((n) => n + 1);
    },
    [cancelReshape, grouped],
  );
  const refresh = useCallback(() => refreshFor("refresh"), [refreshFor]);
  const refreshAfterSave = useCallback(() => refreshFor("save"), [refreshFor]);
  useLayoutEffect(() => {
    refreshRef.current = refreshFor;
  }, [refreshFor]);
  const keyRef = useRef(key);
  useLayoutEffect(() => {
    keyRef.current = key;
  }, [key]);
  useEffect(() => refreshOnSettle({ setSettleListener, live, keyRef, refreshRef }), [setSettleListener]);
  const restartClock = useRevalidation({ interval: grouped ? undefined : options.revalidateIntervalMs, onTick: () => refreshRef.current("refresh"), busy: loading, resetKey: specKey });
  useLayoutEffect(() => {
    restartClockRef.current = restartClock;
  }, [restartClock]);

  const handledChanges = useRef(new WeakSet<object>());
  const onDataChange = useCallback(
    (next: readonly TData[], change: DataChange<TData>) => applyPageChange({ handledChanges, deleted, live, setSettled, dropPrefetch, requestReshape, updateRowOf }, next, change),
    [dropPrefetch, requestReshape, updateRowOf],
  );
  const getRowId = useCallback((row: TData, index: number) => live.current.options.getRowId(row, index), []);

  const onPageSizeChange = useCallback(
    (next: number) => {
      setPageSize(next);
      setPage(1);
    },
    [setPageSize, setPage],
  );
  const { pager, gridProps: pagerGridProps } = useDataGridServerPager({
    page,
    pageSize,
    pageSizeOptions,
    totalRowCount: grouped || cursorSource ? null : shown.totalRowCount,
    hasMore: shown.hasMore && !awaitingChain,
    onPageChange: setPage,
    onPageSizeChange,
  });

  const { onSave, wrapSave } = useSaveRefresh(options, refreshAfterSave);

  // A save settles in the engine whose plugins wrote it; the refresh it asks for goes to the engine that answers the spec.
  const groupSpec = useMemo(() => ({ ...specState, refreshElsewhere: () => refreshRef.current("save") }), [specState]);
  const groupPages = useGroupBlocks(options, groupSpec, grouped, { fetchRows: options.fetchRows, pages: { page, pageSize, pageSizeOptions, onPageChange: setPage, onPageSizeChange } });
  useLayoutEffect(() => {
    if (groupPages.groupCount !== null) live.current.settledOnce = true;
    refreshGroups.current = groupPages.result.refresh;
  });
  // oxlint-disable-next-line react/void-use-memo -- tags each new plugin set once; nothing reads a result
  useMemo(() => armPagerRead(groupPages.pagerPlugins, pagerWatch), [groupPages.pagerPlugins, pagerWatch]);

  const pagerGuardPlugins = useMemo(() => {
    // a bare DataGridPaginationBar under this grid reads the pager through the stash plugin
    armPagerRead(pagerGridProps.plugins, pagerWatch);
    return [...guardPlugins, ...pagerGridProps.plugins];
  }, [guardPlugins, pagerGridProps.plugins, pagerWatch]);
  const plugins = useMountedPlugins(pagerGuardPlugins, options.plugins);

  // Across a hand-off between the flat and the group engine, the engine on screen stays until the other one has answered.
  // Both report loading meanwhile, as the flat key carries `groupBy` and the group engine holds its view, and neither takes a user write.
  const [shownGrouped, setShownGrouped] = useState(grouped);
  const arrived = grouped ? groupPages.answered || groupPages.result.error !== null : !loading || error !== null;
  useLayoutEffect(() => {
    if (shownGrouped !== grouped && arrived) setShownGrouped(grouped);
  }, [shownGrouped, grouped, arrived]);
  const waiting = shownGrouped !== grouped && !arrived && options.enableHold !== false;
  const flatWaits = waiting && !shownGrouped;
  const providerProps = useMemo<UseDataGridServerRowsProviderProps<TData>>(
    () => ({
      data: shown.rows,
      getRowId,
      onDataChange,
      ...(onSave ? { onSave } : {}),
      sortMode: "server",
      filterMode: "server",
      sortState: spec.sorts as SortSpec[], // the result type keeps a mutable array for compatibility; the grid never writes it
      onSortStateChange,
      filterState: spec.filters as FilterNode[], // the result type keeps a mutable array for compatibility; the grid never writes it
      onFilterStateChange,
      filterJoin: spec.filterJoin ?? "and",
      onFilterJoinChange,
      searchText: spec.searchText,
      onSearchTextChange,
      totalRowCount: shown.totalRowCount,
      checkedRowsLifetime: "across-filters",
      headerClickBehavior: "sort",
      plugins,
      ...(flatWaits ? { serverHeld: true as const } : null),
    }),
    [flatWaits, shown.rows, shown.totalRowCount, spec, getRowId, onDataChange, onSave, onSortStateChange, onFilterStateChange, onFilterJoinChange, onSearchTextChange, plugins],
  );
  useRegisteredWiring(providerProps, wrapSave);
  const rootProps = useMemo<UseDataGridServerRowsRootProps>(() => ({ loading, error, onRetry: retry }), [loading, error, retry]);
  const gridProps = useMemo(() => ({ ...providerProps, ...rootProps }), [providerProps, rootProps]);

  // A refresh or a retry reaches the engine that answers the spec.
  const control = grouped ? groupPages.result : { retry, refresh, reshape };
  if (waiting ? shownGrouped : grouped) {
    const { gridProps: groupedGrid, providerProps: groupedProvider, rootProps: groupedRoot, totalRowCount, status: groupedStatus, loading: groupedLoading, error: groupedError } = groupPages.result;
    return { gridProps: groupedGrid, providerProps: groupedProvider, rootProps: groupedRoot, spec, totalRowCount, pager: groupPages.pager, status: groupedStatus, loading: groupedLoading, error: groupedError, retry: control.retry, refresh: control.refresh, reshape: control.reshape };
  }
  return { gridProps, providerProps, rootProps, spec, totalRowCount: shown.totalRowCount, pager, status, loading, error, retry: control.retry, refresh: control.refresh, reshape: control.reshape };
}

/** Records whether the consumer read `pager`, so the hook can warn about a pager that nothing reads. */
const PAGER_READ = Symbol.for("gridcn.pager-read");

function armPagerRead(plugins: readonly object[], watch: PagerWatch) {
  for (const plugin of plugins) Object.assign(plugin, { [PAGER_READ]: () => void (watch.seen = true) });
}

class PagerWatch {
  seen = false;

  attach<T extends { pager: DataGridPaginationControls }>(result: T): T {
    const { pager } = result;
    const markSeen = () => {
      this.seen = true;
    };
    return {
      ...result,
      get pager() {
        markSeen();
        return pager;
      },
    };
  }
}

