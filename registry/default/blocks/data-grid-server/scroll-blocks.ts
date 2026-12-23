"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { serverSpecKey, type DataChange, type DataGridPlugin, type FilterNode, type GridErrorEvent, type RowRange, type ServerSpec, type SortSpec } from "@/registry/default/blocks/data-grid/data-grid";
import { hasActiveFilters, holeRowId } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { isGroupsAnswer } from "./group-pages";
import type { ServerGroupsAnswer } from "./read-groups-answer";
import type { FetchReason, ServerFetchAnswer, ServerRowsAnswer, ServerRowsRequest, WithRowId } from "./read-answer";
import { useRefreshGuard } from "./refresh-guard";
import { readScrollSeed } from "./scroll-seed";
import { DEFAULT_BLOCK_SIZE, busy, commitOnFrame, positiveInteger, runPumps, type Core, type Guard } from "./scroll-core";
import { useSaveRefresh, type SaveRefreshOptions, type SaveRefreshPolicy } from "./save-refresh";
import { isolate, useMountedPlugins, useRegisteredWiring, useReshape, useRevalidation, type ServerSpecState } from "./server-state";
import type { UseDataGridServerRowsRootProps } from "./use-data-grid-server-rows";
import { coreOf, releaseSettled, warnOnce, type ScrollEngine, type ScrollEnv } from "./scroll-engine";
import { commitPending, dropBlocks, land, releaseHold, unloadSlots } from "./scroll-land";
import { evictRange, leaveKeepRange, reportRange, retryFailed, revalidationAllowed, runFetch, startDueBlocks } from "./scroll-fetch";
import { applyUnloaded, followRowOperations, mergeDataChange, refreshRows, startSpec } from "./scroll-refresh";


/** Options of `useDataGridServerRows` in scroll mode. */
export type UseDataGridServerRowsScrollOptions<TData, TCursor = never> = {
  /** `"scroll"` fetches fixed-size blocks as the rendered rows move. Fixed for the life of the hook. */
  mode: "scroll";
  /** Identifies a row. Default: the row's `id` field (a string or number), the same default as `DataGridProvider`; a row without one throws. Required for a row type without an `id`, or with an optional one. */
  getRowId?: ((row: TData, index: number) => string) | undefined;
  /**
   * How the source is fetched. `"random"` fetches any block by position and needs a `totalRowCount` in every answer (a development
   * warning names an answer without one). `"sequential"` fetches the blocks in order, with a cursor or with offsets and `hasMore`. Default: the first answer picks it, by the rule of `fetchRows`.
   */
  source?: "random" | "sequential" | undefined;
  /**
   * Resolves rows `[start, end)` of the result. The first answer picks the fetch order:
   * - `totalRowCount` and no `nextCursor`: random access. The grid sizes its rows from the count, and a changed count starts the blocks over.
   * - `nextCursor` (with or without a count), or neither: sequential. The grid shows the loaded rows plus one block of skeletons, and
   *   the next block starts when the rendered rows come near the end. `nextCursor` comes back as `cursor`; `nextCursor: null`,
   *   `hasMore: false`, or an empty block ends the source. Without a cursor, `hasMore` defaults to a full block.
   */
  fetchRows: (request: ServerRowsRequest<TCursor>) => Promise<ServerFetchAnswer<TData, TCursor>>;
  /**
   * The sort, filter, and search while `spec` is not controlled. A function runs once on the client after mount, so it can read
   * `localStorage`; it returns the spec or `undefined`. The first request waits for it.
   */
  defaultSpec?: Partial<ServerSpec> | (() => Partial<ServerSpec> | undefined) | undefined;
  /** Controls the sort, filter, and search; pair it with `onSpecChange`. A content change starts the blocks over. */
  spec?: ServerSpec | undefined;
  onSpecChange?: ((spec: ServerSpec) => void) | undefined;
  /**
   * The answer of block 0, rows `[0, blockSize)`, for the first spec (`defaultSpec`, or the empty spec when `defaultSpec` is a function), for example from a Server Component.
   * The hook shows it without a request, so the server HTML holds the rows; the first answer picks random access or a sequential source as `fetchRows` does, and a cursor continues the chain.
   * Rows past `blockSize` are cut. Another first spec drops it and fetches. `refresh()` and a spec change fetch as usual.
   * While the first spec groups, it is the groups answer of the top level (`{ groups, groupCount, totalRowCount }`).
   * It counts as untrusted input like any answer. `onLoaded` does not fire for it.
   */
  initialAnswer?: ServerRowsAnswer<TData, TCursor> | ServerGroupsAnswer | undefined;
  /** Rows per request. Requests align to multiples of it, so small scrolls reuse the same block. Default 50. */
  blockSize?: number | undefined;
  /** Rows fetched beyond the rendered rows on each side. Default 30. */
  overscan?: number | undefined;
  /**
   * Milliseconds a block stays in the wanted range before its request starts. A fast scroll starts no request until it rests.
   * Block 0, `refresh()`, `retry()`, and the refetch after the first answer or a count change skip it. Default 100, at most 2,000; `0` starts at once.
   */
  loadDelayMs?: number | undefined;
  /** Most block requests in flight at once on a random access source. Default 3, at most 16. */
  maxConcurrentFetches?: number | undefined;
  /**
   * Most rows kept loaded. When more are loaded, a random access source unloads the least recently viewed blocks outside the rendered
   * rows plus overscan plus one block, and a sequential source unloads the blocks furthest from the rendered rows and reloads them from
   * their stored cursor. Rows with an open edit, a pending save, or an unsaved change, and the row under the active cell, stay in `data`.
   * A random access source stops counting them as loaded, so the next window fetches their block whole; a sequential source keeps their block.
   * `Infinity` keeps every row. Default 10,000 on both sources; a value below `blockSize` counts as `blockSize`.
   */
  maxLoadedRows?: number | undefined;
  /**
   * Milliseconds between `refresh()` calls the hook runs itself while the page is visible. A tick waits for a request in flight,
   * and every refresh restarts the clock. A sequential source skips a tick while the rendered rows plus `overscan` end beyond 10 blocks.
   * At least 1000. Off by default.
   */
  revalidateIntervalMs?: number | undefined;
  /**
   * Milliseconds to wait after a push marked a row stale before the hook runs a `refresh()` (a reshape) so the server places the
   * rows again. The first push starts the wait and later pushes join it, so a steady feed reshapes at most once per delay. A
   * reshape that falls due during a request, or while the page is hidden, waits and runs once; a sequential source skips it while the
   * rendered rows plus `overscan` end beyond 10 blocks. At least 250. Default 1000 while the spec has a sort or a filter, and off otherwise;
   * `false` turns it off, and a stale row then waits for `reshape()`, `refresh()`, or a spec change.
   */
  reshapeDelayMs?: number | false | undefined;
  /**
   * Keeps the old rows on screen after a spec change until the answers for the rendered rows land. The grid refuses the writes
   * of user gestures meanwhile. `false` never starts the hold. A flat grid shows placeholder rows,
   * and a grouped or pivoted grid shows the empty state and the source columns until the answer lands. Default `true`.
   */
  enableHold?: boolean | undefined;
  /** Receives a failed request as a `load-failed` event with `retry`, in place of the grid's `onError`. */
  onError?: ((event: GridErrorEvent) => void) | undefined;
  /** Fires after the rows of a block land, with the range they cover. The grid shows them on the next frame. */
  onLoaded?: ((range: RowRange) => void) | undefined;
  /** Fires after the hook merged an edit, insert, delete, or revert. A provider `onDataChange` after the spread runs next to the merge. */
  onDataChange?: ((next: readonly TData[], change: DataChange<TData>) => void) | undefined;
  /** Saves a change; spread to the provider through `gridProps.onSave`, where it behaves as the `DataGridProvider` prop of the same name. The hook refreshes after saves settle by `refreshAfterSave`. */
  onSave?: SaveRefreshOptions<TData>["onSave"] | undefined;
  /** When the hook calls `refresh()` after `onSave` settles: `"settled"` once after every save in flight (default), `"each"` after saves settle without waiting for the saves in flight, `false` never, or a function that gets the counts and returns whether to refresh. A sequential source skips the refresh while the rendered rows plus `overscan` end beyond 10 blocks. */
  refreshAfterSave?: SaveRefreshPolicy | undefined;
  /** Plugins the hook mounts after its refresh guard, through `gridProps.plugins`. */
  plugins?: readonly DataGridPlugin<unknown>[] | undefined;
  /** Fires after the hook's own handler of `gridProps.onRenderedRowsChange`, with the rendered rows. */
  onRenderedRowsChange?: ((range: RowRange) => void) | undefined;
};

import type { UseDataGridServerRowsScrollProviderProps, UseDataGridServerRowsScrollResult } from "./scroll-types";
declare const process: { env: { NODE_ENV?: string | undefined } };
export type { UseDataGridServerRowsScrollProviderProps, UseDataGridServerRowsScrollResult } from "./scroll-types";

/** Scroll mode of `useDataGridServerRows`: random access over a counted result, or a sequential chain of blocks. */
export function useScrollBlocks<TData, TCursor = never>(options: WithRowId<UseDataGridServerRowsScrollOptions<TData, TCursor>, TData>, specState: ServerSpecState): UseDataGridServerRowsScrollResult<TData> {
  const { spec, ready: specReady, onSortStateChange, onFilterStateChange, onFilterJoinChange, onSearchTextChange } = specState;
  const { getEngine, guard, rows, count, loadedCount, skeletons, loading, error, held } = useScrollState(options, specState);
  const { plugins: guardPlugins, setSettleListener, setReshapeListener } = guard;
  const warn = useCallback((kind: string, message: string) => warnOnce(getEngine().env, kind, message), [getEngine]);
  const retry = useCallback(() => getEngine().retry(), [getEngine]);
  const evict = useCallback((range: RowRange) => getEngine().evictRange(range), [getEngine]);
  const onRenderedRowsChange = useCallback(
    (range: RowRange) => {
      getEngine().reportRange(range, false);
      isolate("onRenderedRowsChange", () => getEngine().env.live.current.options.onRenderedRowsChange?.(range));
    },
    [getEngine],
  );
  const specKey = serverSpecKey(spec);
  useLayoutEffect(() => {
    if (!specReady) return;
    return getEngine().startSpec(specKey);
    // `specKey` stands for the spec content.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [specKey, specReady]);
  useLayoutEffect(() => void (getEngine().env.live.current.retry = retry), [getEngine, retry]);
  useLayoutEffect(() => getEngine().applyUnloaded(), [rows, getEngine]);
  const ordered = spec.sorts.length > 0 || hasActiveFilters(spec.filters);
  const { reshapeDelayMs, revalidateIntervalMs } = options;
  const { canRevalidate, canRunTimed, requestReshape, reshape, refreshFor, refresh } = useScrollRefresh({ getEngine, warn, specReady, specKey, loading, ordered, reshapeDelayMs, revalidateIntervalMs, setSettleListener, setReshapeListener });
  const getLoadedRanges = useCallback(() => coreOf(getEngine().env).loaded.slice(), [getEngine]);
  const getRowId = useCallback((row: TData, index: number) => (row === undefined ? holeRowId(index) : getEngine().env.live.current.options.getRowId(row, index)), [getEngine]);
  const handledChanges = useRef(new WeakSet<object>());
  const onDataChange = useCallback(
    (next: readonly TData[], change: DataChange<TData>) => {
      if (handledChanges.current.has(change)) return;
      handledChanges.current.add(change);
      mergeDataChange(getEngine(), next, change, { getRowId, requestReshape });
    },
    [getEngine, getRowId, requestReshape],
  );
  const refreshAfterSave = useCallback(() => {
    if (canRunTimed()) refreshFor("save");
  }, [canRunTimed, refreshFor]);
  const { onSave, wrapSave } = useSaveRefresh(options, refreshAfterSave);
  const plugins = useMountedPlugins(guardPlugins, options.plugins);
  const atEnd = useResultEnd(rows, count, loading, held !== null);
  const providerProps = useMemo<UseDataGridServerRowsScrollProviderProps<TData>>(
    () => ({
      data: (held?.rows ?? rows) as readonly TData[], // unloaded rows are `undefined`; getRowId gives them hole ids
      getRowId,
      onDataChange,
      ...(onSave ? { onSave } : {}),
      onRenderedRowsChange,
      sortMode: "server",
      filterMode: "server",
      sortState: spec.sorts as SortSpec[], // the result type keeps a mutable array for compatibility; the grid never writes it
      onSortStateChange,
      filterState: spec.filters as FilterNode[], // the result type keeps a mutable array for compatibility; the grid never writes it
      onFilterStateChange, onFilterJoinChange, filterJoin: spec.filterJoin ?? "and",
      searchText: spec.searchText,
      onSearchTextChange,
      totalRowCount: held ? held.count : count,
      checkedRowsLifetime: "across-filters",
      headerClickBehavior: "sort",
      plugins,
      ...(held ? { serverHeld: true as const } : null),
      ...(atEnd ? null : { atResultEnd: false as const }),
    }),
    [atEnd, held, rows, count, spec, getRowId, onDataChange, onSave, onRenderedRowsChange, onSortStateChange, onFilterStateChange, onFilterJoinChange, onSearchTextChange, plugins],
  );
  useRegisteredWiring(providerProps, wrapSave);
  const rootProps = useMemo<UseDataGridServerRowsRootProps>(() => ({ loading, error, onRetry: retry }), [loading, error, retry]);
  const gridProps = useMemo(() => ({ ...providerProps, ...rootProps }), [providerProps, rootProps]);

  const status = error !== null ? "error" : loading ? "loading" : "ready";
  const unloadedCount = skeletons ?? (count ?? 0) - loadedCount;
  return { gridProps, providerProps, rootProps, spec, totalRowCount: providerProps.totalRowCount, status, loading, error, retry, refresh, reshape, canRevalidate, unloadedCount, getLoadedRanges, evict };
}

/** The engine of scroll mode: the block bookkeeping and its fetch, landing, and eviction steps. */
/** The state, refs, and refresh guard of scroll mode, with the engine that works on them, built on its first use. */
function useScrollState<TData, TCursor>(options: WithRowId<UseDataGridServerRowsScrollOptions<TData, TCursor>, TData>, specState: ServerSpecState) {
  const { spec } = specState;
  const coreRef = useRef<Core<TData> | null>(null);
  const [seed] = useState(() => readScrollSeed(isGroupsAnswer(options.initialAnswer) ? undefined : options.initialAnswer, serverSpecKey(spec), positiveInteger(options.blockSize, DEFAULT_BLOCK_SIZE, 1), options.source));
  const seedRef = useRef(seed);
  const [rows, setRows] = useState<readonly (TData | undefined)[]>(() => seed?.rows ?? []);
  const [count, setCount] = useState<number | null>(() => seed?.count ?? null);
  const [loadedCount, setLoadedCount] = useState(() => seed?.loadedCount ?? 0);
  const [skeletons, setSkeletons] = useState<number | null>(() => seed?.skeletons ?? null);
  const guard = useRefreshGuard({ trackUnacknowledged: true, gridStores: specState.gridStores, onSearchByWordChange: specState.onSearchByWordChange, onGridFilters: specState.onGridFilters });
  const [loading, setLoading] = useState(seed === null);
  const [error, setError] = useState<unknown>(null);
  const [held, setHeld] = useState<{ rows: readonly (TData | undefined)[]; count: number | null } | null>(null);
  const shown = useRef({ rows, count });
  const holding = useRef(false);
  const heldEdits = useRef(new Set<string>());
  const live = useRef({ options, spec, refreshElsewhere: specState.refreshElsewhere, gridStores: specState.gridStores, retry: () => {} });
  useLayoutEffect(() => {
    live.current = { options, spec, refreshElsewhere: specState.refreshElsewhere, gridStores: specState.gridStores, retry: live.current.retry };
  });
  useLayoutEffect(() => {
    shown.current = held ?? { rows, count };
  });
  const seeding = useRef(false);
  const refreshRef = useRef<(reason: FetchReason) => void>(noop);
  // The guard's members keep their identity, so the first render's guard serves the engine for its whole life.
  const guardRef = useRef(guard);
  const engineRef = useRef<ScrollEngine<TData, TCursor> | null>(null);
  const getEngine = useCallback((): ScrollEngine<TData, TCursor> => {
    if (engineRef.current === null) engineRef.current = createScrollEngine<TData, TCursor>({ coreRef, live, holding, heldEdits, seeding, shown, seedRef, refreshRef, guard: guardRef.current, setRows, setCount, setLoadedCount, setSkeletons, setLoading, setError, setHeld });
    return engineRef.current;
  }, []);
  return { getEngine, guard, rows, count, loadedCount, skeletons, loading, error, held };
}

type RefreshInput<TData, TCursor> = {
  getEngine: () => ScrollEngine<TData, TCursor>;
  warn: (kind: string, message: string) => void;
  specReady: boolean;
  specKey: string;
  loading: boolean;
  ordered: boolean;
  reshapeDelayMs: UseDataGridServerRowsScrollOptions<TData, TCursor>["reshapeDelayMs"];
  revalidateIntervalMs: number | undefined;
  setSettleListener: (listener: (() => void) | null) => void;
  setReshapeListener: (listener: ((trigger: "urgent" | "stale") => void) | null) => void;
};

/** The refreshes of scroll mode: `refresh()`, the reshape after pushes, the timed revalidation, and the refresh after saves settle. */
function useScrollRefresh<TData, TCursor>({ getEngine, warn, specReady, specKey, loading, ordered, reshapeDelayMs, revalidateIntervalMs, setSettleListener, setReshapeListener }: RefreshInput<TData, TCursor>) {
  const restartClockRef = useRef<() => void>(noop);
  const canRevalidate = useCallback(() => revalidationAllowed(getEngine()), [getEngine]);
  const canRunTimed = useCallback(() => {
    const ok = canRevalidate();
    if (process.env.NODE_ENV !== "production" && !ok) warn("revalidate-skipped", "a timed refresh was skipped because the rendered rows of a sequential source end beyond 10 blocks; call refresh() yourself, and read canRevalidate() to know when it applies");
    return ok;
  }, [canRevalidate, warn]);
  const runRefresh = useCallback((reason: FetchReason) => getEngine().env.refreshRef.current(reason), [getEngine]);
  const { request: requestReshape, cancel: cancelReshape } = useReshape({ delay: reshapeDelayMs, ordered, run: () => runRefresh("refresh"), busy: loading, canRun: canRunTimed, resetKey: specKey, warn });
  const reshape = useCallback(() => requestReshape("soon"), [requestReshape]);
  useEffect(() => {
    setReshapeListener(requestReshape);
    return () => setReshapeListener(null);
  }, [setReshapeListener, requestReshape]);
  const refreshFor = useCallback((reason: FetchReason) => {
    // While the group engine owns the spec, this engine would send a flat request that carries `groupBy`: a save settling here refreshes that engine.
    if (!specReady) return void getEngine().env.live.current.refreshElsewhere?.();
    cancelReshape();
    restartClockRef.current();
    refreshRows(getEngine(), reason);
  }, [specReady, getEngine, cancelReshape]);
  const refresh = useCallback(() => refreshFor("refresh"), [refreshFor]);
  useLayoutEffect(() => {
    getEngine().env.refreshRef.current = refreshFor;
  }, [getEngine, refreshFor]);
  const restartClock = useRevalidation({ interval: specReady ? revalidateIntervalMs : undefined, onTick: () => runRefresh("refresh"), busy: loading, canTick: canRunTimed, resetKey: specKey });
  useLayoutEffect(() => {
    restartClockRef.current = restartClock;
  }, [restartClock]);
  useEffect(() => {
    const { env } = getEngine();
    const core = coreOf(env);
    setSettleListener(() => {
      if (core.kind !== "sequence" && env.live.current.options.refreshAfterSave !== false) env.refreshRef.current("save");
    });
    return () => {
      setSettleListener(null);
      core.cancelQueuedRefresh?.();
      core.cancelQueuedRefresh = null;
    };
  }, [getEngine, setSettleListener]);
  return { canRevalidate, canRunTimed, requestReshape, reshape, refreshFor, refresh };
}



function createScrollEngine<TData, TCursor>(env: ScrollEnv<TData, TCursor>): ScrollEngine<TData, TCursor> {
  const engine: ScrollEngine<TData, TCursor> = {
    env,
    commit: () => commitPending(env),
    // The first landing commits at once; later ones wait for the next frame, so a burst costs one copy of the rows per frame.
    commitSoon: () =>
      commitOnFrame(coreOf(env), engine.commit, () => {
        const core = coreOf(env);
        releaseSettled(env, core);
        env.setLoading(busy(core));
      }),
    unloadSlots: (ranges: readonly RowRange[], reportAfter = false) => unloadSlots(env, ranges, reportAfter),
    dropBlocks: (size: number) => dropBlocks(env, size),
    land: (range: RowRange, answer: unknown, sentCursor: unknown, guard: Guard) => land(engine, range, answer, { sentCursor, guard }),
    releaseHold: (force = false) => releaseHold(engine, force),
    runFetch: (range: RowRange, cursor?: unknown) => runFetch(engine, range, cursor),
    pump: () => runPumps(coreOf(env), () => startDueBlocks(engine)),
    leaveKeepRange: (keep: RowRange) => leaveKeepRange(engine, keep),
    reportRange: (range: RowRange, immediate: boolean) => reportRange(engine, range, immediate),
    evictRange: (range: RowRange) => evictRange(engine, range),
    retry: () => retryFailed(engine),
    applyUnloaded: () => applyUnloaded(engine),
    startSpec: (specKey: string) => startSpec(engine, specKey),
    followRowOperations: (change: DataChange<TData>) => followRowOperations(env, change),
  };
  return engine;
}


function noop() {}

/** Whether the last row of the result is loaded. Once it was, a load keeps the end: the reload after an insert from the spare row fetches the new last row late. */
function useResultEnd<TData>(rows: readonly (TData | undefined)[], count: number | null, loading: boolean, held: boolean): boolean {
  const tailLoaded = count !== null && (count === 0 || rows[count - 1] !== undefined);
  const [endSeen, setEndSeen] = useState(tailLoaded);
  if (endSeen !== tailLoaded && (tailLoaded || !loading || held)) setEndSeen(tailLoaded);
  return tailLoaded || (endSeen && loading && !held && count !== null);
}
