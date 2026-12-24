"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { EMPTY_SERVER_SPEC, defaultGetRowId, hasActiveFilters, type ExpandedRuleCtx, type ExpandedState, type PivotSpec, type ServerGroupLayout } from "@/registry/default/blocks/data-grid/data-grid-sdk";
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

/** Where the row ids of {@link useDataGridServerRows} come from: `getRowId`, or answers whose rows have a string or number `id` field. */
export type UseDataGridServerRowsIdOptions<TData> = { getRowId: (row: TData, index: number) => string } | { fetchRows: (request: never) => Promise<{ rows: readonly (TData & { id: string | number })[] } | ServerGroupsAnswer> };

/** Options of {@link useDataGridServerRows} in pages mode. */
export type UseDataGridServerRowsOptions<TData, TCursor = never> = {
  /** `"pages"` fetches one page per state and drives `pager`. Fixed for the life of the hook. Default `"pages"`. */
  mode?: "pages" | undefined;
  /** Identifies a row. Default: the row's `id` field (a string or number), the same default as `DataGridProvider`; a row without one throws. Required for a row type without an `id`, or with an optional one. */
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
  /** @internal `false` while a later page follows: the spare row waits for the last page. */
  atResultEnd?: false | undefined;
  /** @internal The page size, so the blank rows of the grid end with the page. */
  serverPageSize?: number | undefined;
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
export function useDataGridServerRows<TData, TCursor = never>(options: UseDataGridServerRowsScrollOptions<TData, TCursor> & UseDataGridServerRowsGroupOptions<TData> & UseDataGridServerRowsIdOptions<TData>): UseDataGridServerRowsScrollResult<TData>;
export function useDataGridServerRows<TData, TCursor = never>(options: UseDataGridServerRowsOptions<TData, TCursor> & UseDataGridServerRowsGroupOptions<TData> & UseDataGridServerRowsIdOptions<TData>): UseDataGridServerRowsResult<TData>;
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

type PagesOptions<TData, TCursor> = WithRowId<UseDataGridServerRowsOptions<TData, TCursor> & UseDataGridServerRowsGroupOptions, TData>;

/** The page a pages source shows: a cursor source stops at the furthest page it reached, and a dropped chain starts at page 1. */
function shownPageOf(settled: Settled<unknown>, chainKey: string, wantedPage: number) {
  const cursorSource = settled.chainKey === chainKey && settled.cursorSource;
  const awaitingChain = !cursorSource && settled.cursorSource;
  const page = cursorSource ? Math.min(wantedPage, settled.furthestPage) : awaitingChain ? 1 : wantedPage;
  return { cursorSource, awaitingChain, page };
}

/** The page and page size, controlled or not, the spec, the cursor chain, and the last settled answer. */
function usePageState<TData, TCursor>(options: PagesOptions<TData, TCursor>) {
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
  const { spec, ready: specReady } = specState;
  const [tree] = useState(() => treeEnabled(options));
  const grouped = grouping && (tree || (spec.groupBy?.length ?? 0) > 0);
  const chainKey = `${serverSpecKey(spec)}|${pageSize}`;
  const chain = useRef<CursorChain<TCursor>>({ key: chainKey, cursors: new Map([[1, undefined]]) });
  const [initial] = useState(() => readInitial<TData, TCursor>(options, spec, wantedPage, pageSize));
  const [settled, setSettled] = useState<Settled<TData>>(() => initialSettled(initial, chainKey));
  const { cursorSource, awaitingChain, page } = shownPageOf(settled, chainKey, wantedPage);
  const [tick, setTick] = useState(0);
  return { options, pageSizeOptions, pageSize, setPageSize, setPage, maxPage, wantedPage, live, specState, spec, specReady, grouped, chainKey, chain, initial, settled, setSettled, cursorSource, awaitingChain, page, tick, setTick };
}

type PageState<TData, TCursor> = ReturnType<typeof usePageState<TData, TCursor>>;

/** The request key of the flat rows, the save guard, and the refs a request, a landing, and a prefetch share. */
function useFlatRequestState<TData, TCursor>({ specState, spec, page, pageSize, tick, specReady }: PageState<TData, TCursor>) {
  const guard = useRefreshGuard({ gridStores: specState.gridStores, onSearchByWordChange: specState.onSearchByWordChange, onGridFilters: specState.onGridFilters });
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
  return { guard, retryRef, landed, setLanded, specKey, view, key, deleted, prefetch, openMarks, adoptedKey, nextReason, warn };
}

type FlatState<TData, TCursor> = PageState<TData, TCursor> & ReturnType<typeof useFlatRequestState<TData, TCursor>>;

/** Requests the flat page of each key, lands it, and drops a prefetch that a save made stale. */
function useFlatRequests<TData, TCursor>(s: FlatState<TData, TCursor>) {
  const { live: liveRef, chain, setSettled, chainKey, specState, guard, retryRef, deleted, prefetch: prefetchRef, openMarks: openMarksRef, setLanded, setTick, specReady, grouped, key, view, spec, initial, adoptedKey, nextReason, warn } = s;
  const { gridStores } = specState;
  const { protectedRows, saveMark, savedSince, pruneSaves, overlayPushed, savingRows, setSaveStartListener, setSavesSettledListener } = guard;
  const releaseMarks = useCallback(() => {
    const { main, prefetch: ahead } = openMarksRef.current;
    pruneSaves(main === null ? ahead : ahead === null ? main : Math.min(main, ahead));
    if (main === null && ahead === null) pruneIds(deleted.current, savingRows());
  }, [pruneSaves, savingRows, openMarksRef, deleted]);

  const commitLanding = useCallback(
    (read: ReadAnswer<TData, TCursor>, landing: { key: string; view: string; page: number; start: number; guard: ProtectedRows; mark: number }) => landPage({ live: liveRef, chain, deleted, setSettled, chainKey, savedSince, protectedRows, overlayPushed }, read, landing),
    [savedSince, protectedRows, overlayPushed, chainKey, liveRef, chain, deleted, setSettled],
  );

  const failRequest = useCallback((requestKey: string, error: unknown) => {
    const failure = error ?? new Error("fetchRows rejected");
    liveRef.current.settledOnce = true;
    // Set before the render, so a retry from the onError microtask is not a no-op.
    liveRef.current.error = failure;
    setSettled((prev) => ({ ...prev, key: requestKey, error: failure }));
    reportLoadFailure(gridStores, liveRef.current.options.onError, failure, () => retryRef.current());
  }, [gridStores, liveRef, setSettled, retryRef]);

  const dropPrefetch = useCallback(() => {
    const entry = prefetchRef.current;
    if (entry === null) return;
    prefetchRef.current = null;
    if (entry.expiry !== null) clearTimeout(entry.expiry);
    if (!entry.landed) entry.controller.abort();
    openMarksRef.current.prefetch = null;
    releaseMarks();
    setLanded(null);
    if (entry.adopted !== null) setTick((n) => n + 1);
  }, [releaseMarks, prefetchRef, openMarksRef, setLanded, setTick]);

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
    return requestPage({ key, view, spec, chainKey, initial, live: liveRef, chain, deleted, prefetch: prefetchRef, openMarks: openMarksRef, adoptedKey, nextReason, savingRows, saveMark, releaseMarks, dropPrefetch, commitLanding, failRequest, warn });
    // `key` stands for spec, page, pageSize, and tick.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return { releaseMarks, commitLanding, failRequest, dropPrefetch, savesSettled };
}

type FlatRequests<TData, TCursor> = FlatState<TData, TCursor> & ReturnType<typeof useFlatRequests<TData, TCursor>>;

/** The page on screen: the settled answer or an adopted prefetch, and the prefetch of the next page. */
function useShownPage<TData, TCursor>(s: FlatRequests<TData, TCursor>) {
  const { options, live: liveRef, chain, prefetch, openMarks, guard, releaseMarks, dropPrefetch, commitLanding, failRequest, warn, setLanded, landed, view, settled, key, deleted, adoptedKey, spec, page, pageSize, maxPage, grouped, savesSettled } = s;
  const { savingRows, saveMark } = guard;
  const prefetchOn = options.prefetchNextPage === true && !grouped;
  const startPrefetch = useCallback(
    () => prefetchNext({ live: liveRef, chain, prefetch, openMarks, savingRows, saveMark, releaseMarks, dropPrefetch, commitLanding, failRequest, warn, setLanded }),
    [dropPrefetch, savingRows, saveMark, commitLanding, failRequest, releaseMarks, warn, liveRef, chain, prefetch, openMarks, setLanded],
  );

  const adoptable = landed !== null && landed.view === view && settled.key !== key ? landed : null;
  const shown = shownPage(settled, adoptable, key, view);

  const loading = shown.key !== key;
  const error = shown.key === key ? shown.error : null;
  useLayoutEffect(() => {
    Object.assign(liveRef.current, { options, spec, page, pageSize, error });
  });

  useLayoutEffect(() => {
    adoptLanded({ key, view, live: liveRef, deleted, prefetch, openMarks, adoptedKey, savingRows, releaseMarks, commitLanding, setLanded }, adoptable);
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

  useEffect(() => () => abortPrefetch(prefetch), [prefetch]);
  return { shown, loading, error };
}

type ShownState<TData, TCursor> = FlatRequests<TData, TCursor> & ReturnType<typeof useShownPage<TData, TCursor>>;

/** Development warnings of the pager and the prefetch, and the page kept in step with the spec and the chain. */
function usePageSync<TData, TCursor>(s: ShownState<TData, TCursor>, pagerWatch: PagerWatch) {
  const { options, settled, cursorSource, pageSize, warn, grouped, page, wantedPage, setPage, specKey, live } = s;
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
  }, [specKey, page, setPage, live]);
}

/** Retry, refresh, and reshape of the flat rows, the revalidation clock, and the refresh after a settled save. */
function usePagesRefresh<TData, TCursor>(s: ShownState<TData, TCursor>) {
  const { options, live, nextReason: nextReasonRef, setTick, retryRef, grouped, spec, loading, view, warn, guard, key, specKey } = s;
  const { setReshapeListener, setSettleListener } = guard;
  const retry = useCallback(() => {
    if (live.current.error === null) return;
    nextReasonRef.current = "retry";
    setTick((n) => n + 1);
  }, [live, nextReasonRef, setTick]);
  useLayoutEffect(() => {
    retryRef.current = retry;
  }, [retry, retryRef]);
  const restartClockRef = useRef<() => void>(() => {});
  const refreshRef = useRef<(reason: FetchReason) => void>(() => {});
  const { request: requestReshape, cancel: cancelReshape } = useReshape({ delay: grouped ? false : options.reshapeDelayMs, ordered: spec.sorts.length > 0 || hasActiveFilters(spec.filters), run: () => refreshRef.current("refresh"), busy: loading, resetKey: view, warn });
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
      nextReasonRef.current = reason;
      setTick((n) => n + 1);
    },
    [cancelReshape, grouped, nextReasonRef, setTick],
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
  useEffect(() => refreshOnSettle({ setSettleListener, live, keyRef, refreshRef }), [setSettleListener, live]);
  const restartClock = useRevalidation({ interval: grouped ? undefined : options.revalidateIntervalMs, onTick: () => refreshRef.current("refresh"), busy: loading, resetKey: specKey });
  useLayoutEffect(() => {
    restartClockRef.current = restartClock;
  }, [restartClock]);
  return { retry, reshape, requestReshape, refreshGroups, refresh, refreshAfterSave, refreshRef };
}

type RefreshState<TData, TCursor> = ShownState<TData, TCursor> & ReturnType<typeof usePagesRefresh<TData, TCursor>>;

/** The flat writes, the pager, the group engine, and the plugins the grid mounts. */
function usePagesPlugins<TData, TCursor>(s: RefreshState<TData, TCursor>, pagerWatch: PagerWatch) {
  const { options, live: liveRef, deleted, setSettled, dropPrefetch, requestReshape, guard, setPageSize, setPage, page, pageSize, pageSizeOptions, grouped, cursorSource, shown, awaitingChain, refreshAfterSave, specState, refreshRef, refreshGroups: refreshGroupsRef } = s;
  const { updateRowOf, plugins: guardPlugins } = guard;
  const handledChanges = useRef(new WeakSet<object>());
  const onDataChange = useCallback(
    (next: readonly TData[], change: DataChange<TData>) => applyPageChange({ handledChanges, deleted, live: liveRef, setSettled, dropPrefetch, requestReshape, updateRowOf }, next, change),
    [dropPrefetch, requestReshape, updateRowOf, deleted, liveRef, setSettled],
  );
  const getRowId = useCallback((row: TData, index: number) => liveRef.current.options.getRowId(row, index), [liveRef]);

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
  const groupSpec = useMemo(() => ({ ...specState, refreshElsewhere: () => refreshRef.current("save") }), [specState, refreshRef]);
  const groupPages = useGroupBlocks(options, groupSpec, grouped, { fetchRows: options.fetchRows, pages: { page, pageSize, pageSizeOptions, onPageChange: setPage, onPageSizeChange } });
  useLayoutEffect(() => {
    if (groupPages.groupCount !== null) liveRef.current.settledOnce = true;
    refreshGroupsRef.current = groupPages.result.refresh;
  });
  // oxlint-disable-next-line react/void-use-memo -- tags each new plugin set once; nothing reads a result
  useMemo(() => armPagerRead(groupPages.pagerPlugins, pagerWatch), [groupPages.pagerPlugins, pagerWatch]);

  const pagerGuardPlugins = useMemo(() => {
    // a bare DataGridPaginationBar under this grid reads the pager through the stash plugin
    armPagerRead(pagerGridProps.plugins, pagerWatch);
    return [...guardPlugins, ...pagerGridProps.plugins];
  }, [guardPlugins, pagerGridProps.plugins, pagerWatch]);
  const plugins = useMountedPlugins(pagerGuardPlugins, options.plugins);
  return { onDataChange, getRowId, pager, onSave, wrapSave, groupPages, plugins };
}

type PluginState<TData, TCursor> = RefreshState<TData, TCursor> & ReturnType<typeof usePagesPlugins<TData, TCursor>>;

/** The provider and root props of the flat rows, held while the group engine takes over or hands back. */
function usePagesGridProps<TData, TCursor>(s: PluginState<TData, TCursor>) {
  const { options, grouped, groupPages, loading, error, shown, view, pageSize, spec, getRowId, onDataChange, onSave, wrapSave, plugins, retry, specState, pager } = s;
  const { onSortStateChange, onFilterStateChange, onFilterJoinChange, onSearchTextChange } = specState;
  // Across a hand-off between the flat and the group engine, the engine on screen stays until the other one has answered.
  // Both report loading meanwhile, as the flat key carries `groupBy` and the group engine holds its view, and neither takes a user write.
  const [shownGrouped, setShownGrouped] = useState(grouped);
  const arrived = grouped ? groupPages.answered || groupPages.result.error !== null : !loading || error !== null;
  useLayoutEffect(() => {
    if (shownGrouped !== grouped && arrived) setShownGrouped(grouped);
  }, [shownGrouped, grouped, arrived]);
  const waiting = shownGrouped !== grouped && !arrived && options.enableHold !== false;
  const flatWaits = waiting && !shownGrouped;
  // the rows of another page or spec stay on screen until the answer lands; a spare row under them would add rows at the wrong place
  const holdsOtherRows = shown.view !== view;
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
      serverPageSize: pageSize,
      ...(pager.hasMore || holdsOtherRows ? { atResultEnd: false as const } : null),
    }),
    [pager.hasMore, holdsOtherRows, pageSize, flatWaits, shown.rows, shown.totalRowCount, spec, getRowId, onDataChange, onSave, onSortStateChange, onFilterStateChange, onFilterJoinChange, onSearchTextChange, plugins],
  );
  useRegisteredWiring(providerProps, wrapSave);
  const rootProps = useMemo<UseDataGridServerRowsRootProps>(() => ({ loading, error, onRetry: retry }), [loading, error, retry]);
  const gridProps = useMemo(() => ({ ...providerProps, ...rootProps }), [providerProps, rootProps]);
  return { waiting, shownGrouped, providerProps, rootProps, gridProps };
}

function usePagesRows<TData, TCursor>(options: PagesOptions<TData, TCursor>, pagerWatch: PagerWatch): UseDataGridServerRowsResult<TData> {
  const pageState = usePageState(options);
  const flat = { ...pageState, ...useFlatRequestState(pageState) };
  const requests = { ...flat, ...useFlatRequests(flat) };
  const shownState = { ...requests, ...useShownPage(requests) };
  usePageSync(shownState, pagerWatch);
  const refreshState = { ...shownState, ...usePagesRefresh(shownState) };
  const pluginState = { ...refreshState, ...usePagesPlugins(refreshState, pagerWatch) };
  const { waiting, shownGrouped, providerProps, rootProps, gridProps } = usePagesGridProps(pluginState);
  const { grouped, groupPages, spec, shown, pager, loading, error, retry, refresh, reshape } = pluginState;
  const status = error !== null ? "error" : loading ? "loading" : "ready";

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

