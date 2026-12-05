"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { serverSpecKey, type DataChange, type DataGridPlugin, type FilterNode, type GridErrorEvent, type RowRange, type ServerSpec, type SortSpec } from "@/registry/default/blocks/data-grid/data-grid";
import { applyChangeWith, holeRowId } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { isGroupsAnswer } from "./group-pages";
import type { ServerGroupsAnswer } from "./read-groups-answer";
import { readAnswer, type FetchReason, type ReadAnswer, type ServerFetchAnswer, type ServerRowsAnswer, type ServerRowsRequest, type WithRowId } from "./read-answer";
import { emittedWhenSame, pruneIds, stashGuardedRows, trackDeletes, unionIds, useRefreshGuard, writeBlocks, type ProtectedRows } from "./refresh-guard";
import { cursorKey, MAX_SEEN_CURSORS, needsNextBlock, skeletonCount, startsSequence, stepSequence } from "./scroll-sequence";
import { chunkAligned, chunkRange, expandRange, mergeRanges, rangeSize, subtractRanges, sumRangeSizes } from "./range-math";
import { DEFAULT_MAX_LOADED_ROWS, MAX_SEQUENTIAL_REVALIDATE_BLOCKS, distanceToCentre, dueWanted, keepRange, rangesIntersect, readFetchLimits, trackWanted, type FetchLimits } from "./fetch-hygiene";
import { readScrollSeed } from "./scroll-seed";
import { DEFAULT_BLOCK_SIZE, DEFAULT_OVERSCAN, abortRequestsExcept, busy, commitOnFrame, createCore, forgetDisplacedWhenIdle, freshSequence, oldestMark, positiveInteger, rangeKey, resetQueues, runPumps, unacknowledgedWithoutSave, type Core, type Guard } from "./scroll-core";
import { evictedBlocksIn, evictSequenceRows, sequenceLoaded, shiftBlocks } from "./sequence-eviction";
import { evictRows, forgetUnloaded, stampLanded, stampViewed, unloadRows } from "./scroll-eviction";
import { useSaveRefresh, type SaveRefreshOptions, type SaveRefreshPolicy } from "./save-refresh";
import { isolate, reportLoadFailure, scheduleFrame, useMountedPlugins, useRegisteredWiring, useReshape, useRevalidation, type ServerSpecState } from "./server-state";
import type { UseDataGridServerRowsRootProps } from "./use-data-grid-server-rows";

/** Options of `useDataGridServerRows` in scroll mode. */
export type UseDataGridServerRowsScrollOptions<TData, TCursor = never> = {
  /** `"scroll"` fetches fixed-size blocks as the rendered rows move. Fixed for the life of the hook. */
  mode: "scroll";
  /** Identifies a row. Default: the row's `id` field (a string or number), the same default as `DataGridProvider`. */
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
  const { spec, ready: specReady, onSortChange, onFilterChange, onFilterJoinChange, onSearchTextChange } = specState;
  const coreRef = useRef<Core<TData> | null>(null);
  const getCore = useCallback((): Core<TData> => {
    if (coreRef.current === null) coreRef.current = createCore<TData>();
    return coreRef.current;
  }, []);
  const [seed] = useState(() => readScrollSeed(isGroupsAnswer(options.initialAnswer) ? undefined : options.initialAnswer, serverSpecKey(spec), positiveInteger(options.blockSize, DEFAULT_BLOCK_SIZE, 1), options.source));
  const seedRef = useRef(seed);
  const [rows, setRows] = useState<readonly (TData | undefined)[]>(() => seed?.rows ?? []);
  const [count, setCount] = useState<number | null>(() => seed?.count ?? null);
  const [loadedCount, setLoadedCount] = useState(() => seed?.loadedCount ?? 0);
  const [skeletons, setSkeletons] = useState<number | null>(() => seed?.skeletons ?? null);
  const { plugins: guardPlugins, protectedRows, savingRows, saveMark, savedSince, pruneSaves, overlayPushed, updateRowOf, setSettleListener, setReshapeListener, forgetStructural, evictionProtected, acknowledge, unacknowledgedRows } = useRefreshGuard({ trackUnacknowledged: true, gridStores: specState.gridStores });
  const [loading, setLoading] = useState(seed === null);
  const [error, setError] = useState<unknown>(null);
  const [held, setHeld] = useState<{ rows: readonly (TData | undefined)[]; count: number | null } | null>(null);
  const shown = useRef({ rows, count });
  const holding = useRef(false);
  // Rows a user wrote while the old rows were held: the answers asked for before the write keep the written values.
  const heldEdits = useRef(new Set<string>());
  // A copy: a commit reads the set later, inside its state update, after the hold may have cleared it.
  const guardedNow = useCallback(() => unionIds(protectedRows(), heldEdits.current.size > 0 ? new Set(heldEdits.current) : null), [protectedRows]);
  const live = useRef({ options, spec, refreshElsewhere: specState.refreshElsewhere, gridStores: specState.gridStores, retry: () => {} });
  useLayoutEffect(() => {
    live.current = { options, spec, refreshElsewhere: specState.refreshElsewhere, gridStores: specState.gridStores, retry: live.current.retry };
  });

  const warn = useCallback(
    (kind: string, message: string) => {
      if (process.env.NODE_ENV === "production" || getCore().warned.has(kind)) return;
      getCore().warned.add(kind);
      console.warn(`[data-grid-server] ${message}`);
    },
    [getCore],
  );
  const blockSize = useCallback(() => positiveInteger(live.current.options.blockSize, DEFAULT_BLOCK_SIZE, 1), []);
  const overscanOf = useCallback(() => positiveInteger(live.current.options.overscan, DEFAULT_OVERSCAN, 0), []);
  const limits = useCallback((): FetchLimits => {
    const read = readFetchLimits(blockSize(), live.current.options);
    if (process.env.NODE_ENV !== "production" && read.maxLoadedRowsInvalid) warn("maxLoadedRows", `maxLoadedRows must be a number of rows or Infinity, so the hook uses ${DEFAULT_MAX_LOADED_ROWS}`);
    return read;
  }, [blockSize, warn]);
  const seeding = useRef(false);
  const notifyLoaded = useCallback((start: number, end: number) => {
    if (seeding.current) return;
    const onLoaded = live.current.options.onLoaded;
    if (end > start && onLoaded) isolate("onLoaded", () => onLoaded({ start, end }));
  }, []);

  const release = useCallback(
    (core: Core<TData>) => {
      forgetDisplacedWhenIdle(core, guardedNow());
      pruneSaves(oldestMark(core));
      if (oldestMark(core) === null) {
        pruneIds(core.deleted, savingRows());
        pruneIds(core.absent, savingRows());
      }
    },
    [pruneSaves, guardedNow, savingRows],
  );

  const protectedFromEviction = useCallback((): ProtectedRows => {
    const mark = oldestMark(getCore());
    return unionIds(evictionProtected(), mark === null ? null : savedSince(mark));
  }, [getCore, evictionProtected, savedSince]);

  const commit = useCallback(() => {
    const core = getCore();
    const pending = core.pending.splice(0);
    if (pending.length === 0) return;
    const batch = pending.map(({ start, rows, guard, mark }) => ({ start, rows: overlayPushed(rows, mark, start, live.current.options.getRowId), guard: unionIds(guard, savedSince(mark)) }));
    const final = pending.at(-1)?.final === true || core.inFlight.size === 0;
    const displaced = core.displaced;
    const memory = { orphans: core.orphans, carried: core.carried };
    const length = core.kind === "sequence" ? core.rowsLength : null;
    const guarded = guardedNow();
    const afterHold = !holding.current;
    // A sequential refresh shrinks `loaded` at its end, before the commit, so it scans the whole dense array.
    const ranges = core.kind === "sequence" ? [{ start: 0, end: Number.MAX_SAFE_INTEGER }] : core.stale.length > 0 ? mergeRanges([...core.loaded, ...core.stale]) : core.loaded;
    const idOf = live.current.options.getRowId;
    const unacknowledged = unacknowledgedWithoutSave(unacknowledgedRows(), savingRows());
    if (unacknowledged !== null) {
      for (const { start, rows, guard } of batch) {
        const guardedHere = unionIds(guard, guarded);
        rows.forEach((row, index) => {
          if (row === undefined) return;
          const id = idOf(row, start + index);
          if (unacknowledged.has(id) && !guardedHere?.has(id)) acknowledge(id);
        });
      }
    }
    const size = blockSize();
    const cap = limits().maxLoadedRows;
    const loadedNow = core.stale.length > 0 ? mergeRanges([...core.loaded, ...core.stale]) : core.loaded;
    const keep = core.keep;
    const evicting = core.kind === "random" && keep !== null && Number.isFinite(cap) && sumRangeSizes(loadedNow) > cap;
    const sequentialEvicting = core.kind === "sequence" && !core.seq.refresh && keep !== null && Number.isFinite(cap) && sumRangeSizes(core.loaded) > cap;
    const wasEvicted = sequentialEvicting ? core.seq.blocks.map((block) => block.evicted) : [];
    const loadedTotal = sumRangeSizes(core.loaded);
    setRows((prev) => {
      const base = length === null ? prev : Object.assign(prev.slice(), { length });
      const written = writeBlocks(base, batch, guarded, displaced, ranges, idOf, memory, final);
      // The first commit after the hold wrote the held writes; later answers replace those rows as usual.
      if (afterHold) heldEdits.current.clear();
      for (const slot of written.cleared) core.cleared.add(slot);
      for (const slot of written.restored) core.restored.add(slot);
      if (sequentialEvicting) return evictSequenceRows(core, written.rows, { wasEvicted, loadedTotal, keep, cap, protectedIds: protectedFromEviction(), idOf });
      return evicting ? evictRows(core, written.rows, { loaded: loadedNow, keep, size, cap, protectedIds: protectedFromEviction(), idOf }) : written.rows;
    });
  }, [getCore, guardedNow, savingRows, savedSince, overlayPushed, unacknowledgedRows, acknowledge, blockSize, limits, protectedFromEviction]);

  const unloadSlots = useCallback(
    (ranges: readonly RowRange[], reportAfter = false) => {
      const core = getCore();
      core.empty = core.empty.flatMap((empty) => subtractRanges(empty, ranges));
      const held = mergeRanges([...core.loaded, ...core.stale]);
      const targets = ranges.flatMap((range) => held.map((slice) => ({ start: Math.max(range.start, slice.start), end: Math.min(range.end, slice.end) })).filter((overlap) => overlap.end > overlap.start));
      if (targets.length === 0) return;
      const idOf = live.current.options.getRowId;
      setRows((prev) => {
        const unloaded = unloadRows(prev, targets, protectedFromEviction(), idOf);
        forgetUnloaded(core, unloaded.cleared, unloaded.kept);
        if (reportAfter) core.reportAfterUnload = true;
        return unloaded.rows;
      });
    },
    [getCore, protectedFromEviction],
  );

  // The first landing commits at once; later ones wait for the next frame, so a burst costs one copy of the rows per frame.
  const commitSoon = useCallback(
    () =>
      commitOnFrame(getCore(), commit, () => {
        const core = getCore();
        release(core);
        setLoading(busy(core));
      }),
    [getCore, commit, release],
  );

  const abortRequests = useCallback(() => {
    const core = getCore();
    for (const { controller } of core.inFlight.values()) controller.abort();
    core.inFlight.clear();
  }, [getCore]);

  const dropBlocks = useCallback(
    (size: number) => {
      const core = getCore();
      const hadRows = core.loaded.length > 0 || core.stale.length > 0 || core.pending.length > 0;
      abortRequests();
      resetQueues(core);
      core.viewed.clear();
      core.keep = null;
      core.evictedBlocks.clear();
      core.kind = "unknown";
      core.seq = freshSequence();
      setSkeletons(null);
      core.loaded = [];
      core.failed.clear();
      core.pending.length = 0;
      pruneSaves(null);
      forgetStructural();
      core.cancelQueuedRefresh?.();
      core.cancelQueuedRefresh = null;
      core.displaced = new Map();
      core.stale = [];
      core.empty = [];
      core.absent = new Set(savingRows() ?? []);
      core.cleared.clear();
      core.cancelFrame?.();
      core.cancelFrame = null;
      if (core.rowsLength !== size || hadRows) setRows(new Array<TData | undefined>(size));
      core.rowsLength = size;
      setLoadedCount(0);
    },
    [getCore, abortRequests, pruneSaves, savingRows, forgetStructural],
  );

  const windowRef = useRef<(range: RowRange) => void>(noop);

  const runFetchRef = useRef<(range: RowRange, cursor?: unknown) => void>(noop);
  const pumpRef = useRef<() => void>(noop);

  const landSequence = useCallback(
    (range: RowRange, read: ReadAnswer<TData, unknown>, sentCursor: unknown, guard: Guard) => {
      const core = getCore();
      const seq = core.seq;
      const size = blockSize();
      core.ready = true;
      core.kind = "sequence";
      if (typeof read.totalRowCount === "number") seq.sentCount = read.totalRowCount;
      else if (read.totalRowCount === null) seq.sentCount = null;
      const refresh = seq.refresh;
      const at = refresh ? refresh.local : seq.length;
      const idOf = live.current.options.getRowId;
      const serverLength = Math.min(read.rows.length, range.end - range.start);
      const guarded = refresh ? null : unionIds(unionIds(guard.ids, savedSince(guard.mark)), guardedNow());
      const incoming: TData[] = [];
      read.rows.slice(0, serverLength).forEach((row, index) => {
        if (row === undefined) return;
        const id = idOf(row, range.start + index);
        if (core.deleted.has(id)) return;
        // A guarded row keeps its local copy in place; while the old rows are held the new rows hold none, so it lands.
        if (guarded !== null && guarded.has(id) && !core.absent.has(id) && !core.displaced.has(id) && !holding.current) return;
        incoming.push(row);
      });
      if (core.absent.size > 0) read.rows.forEach((row, index) => row !== undefined && core.absent.delete(idOf(row, range.start + index)));
      const written = incoming.length;
      const position = at + written;
      const serverPosition = range.start + serverLength;
      const step = stepSequence({ read, sentCursor, loaded: serverPosition, count: seq.sentCount, seenCursors: seq.seen });
      if (step.warning) warn(step.warning.kind, step.warning.message);
      for (const [key, failure] of core.failed) {
        if (failure.range.start === range.start) core.failed.delete(key);
      }
      if (core.failed.size === 0) setError(null);
      seq.cursor = step.cursor;
      const returned = cursorKey(step.cursor);
      if (returned !== null && seq.seen.size < MAX_SEEN_CURSORS) seq.seen.add(returned);
      core.pending.push({ start: at, rows: incoming, guard: guard.ids, mark: guard.mark });
      if (written > 0) seq.blocks.push({ local: at, length: written, server: range.start, serverEnd: range.end, cursor: sentCursor, evicted: false });
      if (refresh && !step.ended && position < refresh.keepUntil) {
        core.rowsLength = Math.max(core.rowsLength, position);
        commitSoon();
        notifyLoaded(at, position);
        refresh.local = position;
        runFetchRef.current({ start: serverPosition, end: serverPosition + size }, step.cursor);
        return;
      }
      seq.refresh = null;
      seq.ended = step.ended;
      seq.length = position;
      seq.offset = serverPosition;
      core.loaded = sequenceLoaded(position, seq.blocks);
      const tail = skeletonCount({ loaded: serverPosition, blockSize: size, count: seq.sentCount, ended: step.ended });
      if (refresh) core.pending.push({ start: position, rows: new Array<TData | undefined>(tail).fill(undefined), guard: null, mark: guard.mark });
      core.rowsLength = position + tail;
      setLoadedCount(sumRangeSizes(core.loaded));
      setSkeletons(tail);
      setCount(seq.sentCount ?? (step.ended ? position : null));
      commitSoon();
      notifyLoaded(at, position);
    },
    [getCore, warn, commitSoon, blockSize, notifyLoaded, guardedNow, savedSince],
  );

  const landReload = useCallback(
    (range: RowRange, read: ReadAnswer<TData, unknown>, guard: Guard): boolean => {
      const core = getCore();
      const block = core.seq.blocks.find((candidate) => candidate.evicted && candidate.server === range.start);
      if (!block) return false;
      const idOf = live.current.options.getRowId;
      const guarded = unionIds(unionIds(guard.ids, savedSince(guard.mark)), protectedRows());
      const rows = new Array<TData | undefined>(block.length);
      read.rows.slice(0, block.length).forEach((row, index) => {
        const id = row === undefined ? undefined : idOf(row, range.start + index);
        if (id !== undefined && !core.deleted.has(id) && !guarded?.has(id)) rows[index] = row;
      });
      block.evicted = false;
      core.loaded = sequenceLoaded(core.seq.length, core.seq.blocks);
      core.pending.push({ start: block.local, rows, guard: guard.ids, mark: guard.mark });
      setLoadedCount(sumRangeSizes(core.loaded));
      commitSoon();
      notifyLoaded(block.local, block.local + block.length);
      return true;
    },
    [getCore, commitSoon, notifyLoaded, protectedRows, savedSince],
  );

  const land = useCallback(
    (range: RowRange, answer: unknown, sentCursor: unknown, guard: Guard) => {
      const core = getCore();
      const read = readAnswer<TData, unknown>(answer, range, warn, live.current.options.getRowId);
      if (core.kind === "unknown") {
        const declared = live.current.options.source;
        core.kind = declared === "sequential" ? "sequence" : declared === "random" ? "random" : startsSequence(read) ? "sequence" : "random";
      }
      if (core.kind === "sequence") {
        if (!landReload(range, read, guard)) landSequence(range, read, sentCursor, guard);
        return;
      }
      if (live.current.options.source === "random" && typeof read.totalRowCount !== "number") {
        if (process.env.NODE_ENV !== "production") warn("random-count", 'source is "random" but fetchRows answered without a totalRowCount; the rows end at this block. Answer the count with every block');
      }
      const first = !core.ready;
      const nextCount = typeof read.totalRowCount === "number" ? read.totalRowCount : (core.count ?? range.start + read.rows.length);
      const refire = first || nextCount !== core.count;
      let keep: { displaced: Map<string, TData>; orphans: Map<string, { row: TData; slot: number }>; guarded: ProtectedRows; ranges: RowRange[] } | null = null;
      if (!first && nextCount !== core.count) {
        abortRequestsExcept(core, range);
        resetQueues(core);
        core.viewed.clear();
        core.keep = null;
        keep = { displaced: new Map(), orphans: core.orphans, guarded: unionIds(unionIds(guard.ids, savedSince(guard.mark)), protectedRows()), ranges: mergeRanges([...core.loaded, ...core.stale]) };
        core.loaded = [];
        core.failed.clear();
        core.pending.length = 0;
        forgetStructural();
        core.cancelQueuedRefresh?.();
        core.cancelQueuedRefresh = null;
        core.displaced = keep.displaced;
        core.stale = [];
        core.empty = [];
        core.cleared.clear();
        core.cancelFrame?.();
        core.cancelFrame = null;
      }
      if (first) core.ready = true;
      if (core.rowsLength !== nextCount || (!first && nextCount !== core.count)) {
        const idOf = live.current.options.getRowId;
        setRows((prev) => {
          if (keep !== null && keep.guarded !== null) stashGuardedRows(prev, keep.ranges, keep.guarded, keep.displaced, idOf, keep.orphans);
          return new Array<TData | undefined>(nextCount);
        });
        core.rowsLength = nextCount;
      } else {
        setRows((prev) => (prev.length === nextCount ? prev : Object.assign(prev.slice(0, nextCount), { length: nextCount })));
      }
      core.count = nextCount;
      setCount(nextCount);
      if (refire) setLoadedCount(0);

      const expected = Math.min(range.end, nextCount) - range.start;
      const written = Math.max(0, Math.min(read.rows.length, expected));
      if (read.rows.length < expected) {
        if (process.env.NODE_ENV !== "production") warn("short", `fetchRows returned ${read.rows.length} rows for rows [${range.start}, ${Math.min(range.end, nextCount)}); only those rows count as loaded and the rest stay unloaded`);
      }
      for (const [key, failure] of core.failed) {
        if (failure.range.start < range.start + written && range.start < failure.range.end) core.failed.delete(key);
      }
      if (core.failed.size === 0) setError(null);
      if (written > 0) {
        const idOf = live.current.options.getRowId;
        const blank: RowRange[] = [];
        const rows = read.rows.slice(0, written).map((row, index) => {
          if (row !== undefined && !core.deleted.has(idOf(row, range.start + index))) return row;
          blank.push({ start: range.start + index, end: range.start + index + 1 });
          return undefined;
        });
        const answered = { start: range.start, end: range.start + written };
        core.loaded = mergeRanges([...core.loaded, ...subtractRanges(answered, blank)]);
        core.empty = mergeRanges([...core.empty.flatMap((empty) => subtractRanges(empty, [answered])), ...blank]);
        core.stale = core.stale.flatMap((stale) => subtractRanges(stale, [answered]));
        setLoadedCount(sumRangeSizes(core.loaded));
        stampLanded(core, range.start, written, blockSize(), limits().maxLoadedRows);
        core.pending.push({ start: range.start, rows, guard: guard.ids, mark: guard.mark, final: core.inFlight.size <= 1 });
        commitSoon();
        notifyLoaded(range.start, range.start + written);
      }
      if (refire && core.lastWindow) windowRef.current(core.lastWindow);
    },
    [getCore, warn, commitSoon, landSequence, landReload, notifyLoaded, protectedRows, savedSince, forgetStructural, blockSize, limits],
  );

  /** Ends the hold once the answers of the new spec cover the rendered rows, or at once with `force`. */
  const releaseHold = useCallback(
    (force = false) => {
      if (!holding.current) return;
      const core = getCore();
      const window = core.lastWindow;
      const end = core.rowsLength;
      // Fewer rows than the scroll position: the grid shows the last rows, so those are the rows the hold waits for.
      const visible = window === null ? null : window.end <= end ? window : { start: Math.max(0, end - (window.end - window.start)), end };
      const rest = force || visible === null ? [] : subtractRanges(visible, [...core.loaded, ...core.empty]);
      if (visible !== null && rest.some((range) => range.end > range.start)) {
        if (visible !== window) windowRef.current(visible);
        return;
      }
      // Rows that wait for the next frame commit now, so the frame that drops the held rows shows them.
      commit();
      holding.current = false;
      setHeld(null);
    },
    [getCore, commit],
  );

  const runFetch = useCallback(
    (range: RowRange, cursor?: unknown) => {
      const core = getCore();
      const key = rangeKey(range);
      if (core.inFlight.has(key)) return;
      const controller = new AbortController();
      const guard: Guard = { ids: savingRows(), mark: saveMark() };
      core.inFlight.set(key, { range, controller, guard, landed: false });
      setLoading(true);
      const settle = () => {
        if (core.inFlight.get(key)?.controller !== controller) return;
        core.inFlight.delete(key);
        release(core);
        // Rows still waiting for the next frame count as loading, so "ready" means the rows are on screen.
        setLoading(busy(core));
        pumpRef.current();
        if (core.inFlight.size === 0 && core.owed.length === 0 && !core.seq.refresh) core.reason = "load";
      };
      const fail = (cause: unknown) => {
        if (controller.signal.aborted) return;
        const failure = cause ?? new Error("fetchRows rejected");
        core.failed.set(key, { range, cursor, error: failure });
        setError(failure);
        reportLoadFailure(live.current.gridStores, live.current.options.onError, failure, () => live.current.retry());
      };
      // the core keeps cursors untyped; each one is the app's own TCursor from an earlier answer
      const request: ServerRowsRequest<TCursor> = { spec: live.current.spec, start: range.start, end: range.end, cursor: cursor as TCursor | undefined, reason: core.reason, signal: controller.signal };
      let landed = false;
      // A landed sequential block re-checks the rendered window once its request has settled, so the chain goes on while the window stays near the end.
      const afterSettle = () => {
        settle();
        if (landed && !controller.signal.aborted && core.kind === "sequence" && core.lastWindow) windowRef.current(core.lastWindow);
      };
      try {
        live.current.options
          .fetchRows(request)
          .then((answer) => {
            if (controller.signal.aborted) return;
            const entry = core.inFlight.get(key);
            if (entry?.controller === controller) entry.landed = true;
            land(range, answer, cursor, guard);
            landed = true;
            releaseHold();
          })
          .catch(fail)
          .finally(afterSettle);
      } catch (cause) {
        fail(cause);
        settle();
      }
    },
    [getCore, land, savingRows, saveMark, release, releaseHold],
  );
  useLayoutEffect(() => {
    runFetchRef.current = runFetch;
  }, [runFetch]);

  const startDueBlocks = useCallback(() => {
    const core = getCore();
    if (core.delayTimer !== null) clearTimeout(core.delayTimer);
    core.delayTimer = null;
    if (!core.ready) return;
    const size = blockSize();
    const { loadDelayMs, maxConcurrentFetches } = limits();
    const centre = core.lastWindow ? (core.lastWindow.start + core.lastWindow.end) / 2 : 0;
    const armTimer = (nextAt: number | null) => {
      if (nextAt === null) return;
      core.delayTimer = setTimeout(() => {
        core.delayTimer = null;
        pumpRef.current();
      }, Math.max(0, nextAt - Date.now()));
    };
    if (core.kind === "sequence") {
      const { seq } = core;
      const reloads = dueWanted(core.reloads, { now: Date.now(), delay: loadDelayMs, centre, limit: maxConcurrentFetches - core.inFlight.size });
      for (const { start } of reloads.due) {
        core.reloads.delete(start);
        const block = seq.blocks.find((candidate) => candidate.evicted && candidate.server === start);
        if (block) runFetch({ start, end: block.serverEnd }, block.cursor);
      }
      if (seq.ended || seq.refresh || core.inFlight.size > 0 || !core.lastWindow || !needsNextBlock(core.lastWindow, seq.length, overscanOf())) {
        core.wanted.clear();
        armTimer(reloads.nextAt);
        return;
      }
      const { due, nextAt } = dueWanted(core.wanted, { now: Date.now(), delay: loadDelayMs, centre, limit: 1 });
      if (due.length > 0) {
        core.wanted.clear();
        runFetch({ start: seq.offset, end: seq.offset + size }, seq.cursor);
      } else armTimer(nextAt === null || (reloads.nextAt !== null && reloads.nextAt < nextAt) ? reloads.nextAt : nextAt);
      return;
    }
    if (core.kind !== "random" || core.count === null) return;
    while (core.inFlight.size < maxConcurrentFetches && core.owed.length > 0) {
      const [first] = core.owed;
      if (first === undefined) break;
      let nearest = 0;
      let best = distanceToCentre(first, centre);
      core.owed.forEach((block, index) => {
        const distance = distanceToCentre(block, centre);
        if (distance < best) {
          best = distance;
          nearest = index;
        }
      });
      const [next] = core.owed.splice(nearest, 1);
      if (next !== undefined) runFetch(next);
    }
    if (core.owed.length > 0) return;
    const free = maxConcurrentFetches - core.inFlight.size;
    const { due } = dueWanted(core.wanted, { now: Date.now(), delay: loadDelayMs, centre, limit: free });
    for (const block of due) {
      core.wanted.delete(block.start);
      runFetch(block);
    }
    armTimer(dueWanted(core.wanted, { now: Date.now(), delay: loadDelayMs, centre, limit: 0 }).nextAt);
  }, [getCore, blockSize, limits, overscanOf, runFetch]);

  const pump = useCallback(() => runPumps(getCore(), startDueBlocks), [getCore, startDueBlocks]);
  useLayoutEffect(() => {
    pumpRef.current = pump;
  }, [pump]);

  const leaveKeepRange = useCallback(
    (keep: RowRange) => {
      const core = getCore();
      const left: RowRange[] = [];
      for (const [key, entry] of core.inFlight) {
        if (entry.landed || rangesIntersect(entry.range, keep)) continue;
        entry.controller.abort();
        core.inFlight.delete(key);
        left.push(entry.range);
      }
      const owedInside = core.owed.filter((block) => rangesIntersect(block, keep));
      left.push(...core.owed.filter((block) => !owedInside.includes(block)));
      core.owed = owedInside;
      let forgotten = false;
      for (const [key, failure] of core.failed) {
        if (rangesIntersect(failure.range, keep)) continue;
        core.failed.delete(key);
        forgotten = true;
      }
      if (forgotten && core.failed.size === 0) setError(null);
      if (left.length === 0) return;
      setLoading(busy(core));
      unloadSlots(left, true);
    },
    [getCore, unloadSlots],
  );

  // `immediate` skips the load delay: the user did not move for it.
  const reportRange = useCallback(
    (range: RowRange, immediate: boolean) => {
      const core = getCore();
      core.lastWindow = range;
      if (core.ready && core.kind === "sequence") {
        const { seq } = core;
        if (!seq.ended && !seq.refresh && core.inFlight.size === 0 && needsNextBlock(range, seq.length, overscanOf())) {
          const { loadDelayMs } = limits();
          trackWanted(core.wanted, [{ start: seq.offset, end: seq.offset + blockSize() }], immediate ? Date.now() - loadDelayMs : Date.now());
        } else core.wanted.clear();
        const size = blockSize();
        const wantedRange = expandRange(range, { overscan: overscanOf(), blockSize: size, total: seq.length });
        core.keep = keepRange(wantedRange, size, seq.length);
        const reloads = seq.refresh ? [] : evictedBlocksIn(seq.blocks, wantedRange).map((block) => ({ start: block.server, end: block.serverEnd }));
        trackWanted(core.reloads, reloads, immediate ? Date.now() - limits().loadDelayMs : Date.now());
        pump();
        return;
      }
      if (!core.ready || core.count === null) return;
      const size = blockSize();
      const wantedRange = expandRange(range, { overscan: overscanOf(), blockSize: size, total: core.count });
      if (rangeSize(wantedRange) === 0) return;
      const { loadDelayMs, maxLoadedRows } = limits();
      const keep = keepRange(wantedRange, size, core.count);
      core.keep = keep;
      if (Number.isFinite(maxLoadedRows)) stampViewed(core, keep, size, maxLoadedRows);
      leaveKeepRange(keep);
      const covered = [...core.loaded, ...core.empty, ...Array.from(core.inFlight.values(), (entry) => entry.range), ...core.owed];
      const uncovered = subtractRanges(wantedRange, covered).flatMap((gap) => chunkAligned(gap, size));
      trackWanted(core.wanted, uncovered, immediate ? Date.now() - loadDelayMs : Date.now());
      pump();
    },
    [getCore, overscanOf, blockSize, limits, leaveKeepRange, pump],
  );
  const onRenderedRowsChange = useCallback(
    (range: RowRange) => {
      reportRange(range, false);
      isolate("onRenderedRowsChange", () => live.current.options.onRenderedRowsChange?.(range));
    },
    [reportRange],
  );
  useLayoutEffect(() => {
    windowRef.current = (range) => reportRange(range, true);
  }, [reportRange]);

  const specKey = serverSpecKey(spec);
  useLayoutEffect(() => {
    shown.current = held ?? { rows, count };
  });
  useLayoutEffect(() => {
    if (!specReady) return;
    const core = getCore();
    // The rows on screen stay, busy and read-only, until the answers under the rendered rows land; an error keeps them next to the error bar.
    const hold = live.current.options.enableHold !== false && (holding.current || core.loaded.length > 0 || core.stale.length > 0);
    const onScreen = mergeRanges([...core.loaded, ...core.stale]);
    if (hold) {
      holding.current = true;
      setHeld(shown.current);
    }
    const wasSequence = core.kind === "sequence";
    dropBlocks(wasSequence ? 0 : (core.count ?? 0));
    // A row still saving keeps its local value: the answer was asked for before the save settles.
    const guarded = guardedNow();
    if (hold && guarded !== null) stashGuardedRows(shown.current.rows, onScreen.length > 0 ? onScreen : [{ start: 0, end: shown.current.rows.length }], guarded, core.displaced, live.current.options.getRowId, new Map());
    if (wasSequence) {
      core.count = null;
      setCount(null);
    }
    core.ready = false;
    setError(null);
    const seeded = seedRef.current;
    if (seeded !== null && seeded.specKey !== specKey) seedRef.current = null;
    if (seedRef.current !== null) {
      const { answer, cut } = seedRef.current;
      if (process.env.NODE_ENV !== "production" && cut) warn("seed-long", `initialAnswer holds more than blockSize (${blockSize()}) rows; only the first block is used`);
      seeding.current = true;
      land({ start: 0, end: blockSize() }, answer, undefined, { ids: savingRows(), mark: saveMark() });
      seeding.current = false;
      releaseHold(true);
      return () => {
        resetQueues(core);
        abortRequests();
        core.cancelFrame?.();
        core.cancelFrame = null;
      };
    }
    setLoading(true);
    // The first request waits a tick, so a StrictMode remount and a spec restored in a mount effect replace it before it leaves.
    const timer = setTimeout(() => runFetch({ start: 0, end: blockSize() }), 0);
    return () => {
      clearTimeout(timer);
      resetQueues(core);
      abortRequests();
      core.cancelFrame?.();
      core.cancelFrame = null;
    };
    // `specKey` stands for the spec content.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [specKey, specReady]);

  const evictRange = useCallback(
    (range: RowRange) => {
      const core = getCore();
      if (core.kind === "sequence") return;
      const target = { start: Math.max(0, range.start), end: Math.min(core.count ?? 0, range.end) };
      if (target.end <= target.start) return;
      commit();
      let aborted = false;
      for (const [key, entry] of core.inFlight) {
        if (!rangesIntersect(entry.range, target)) continue;
        entry.controller.abort();
        core.inFlight.delete(key);
        aborted = true;
      }
      core.owed = core.owed.filter((block) => !rangesIntersect(block, target));
      if (aborted) {
        setLoading(busy(core));
        pumpRef.current();
      }
      unloadSlots([target]);
    },
    [getCore, commit, unloadSlots],
  );
  const evict = evictRange;

  const retry = useCallback(() => {
    const core = getCore();
    if (core.failed.size === 0) return;
    const failures = Array.from(core.failed.values());
    core.failed.clear();
    core.reason = "retry";
    setError(null);
    if (core.kind === "random" && core.ready) {
      for (const { range } of failures) if (!core.owed.some((block) => rangeKey(block) === rangeKey(range))) core.owed.push(range);
      setLoading(true);
      pumpRef.current();
      return;
    }
    for (const { range, cursor } of failures) runFetch(range, cursor);
  }, [getCore, runFetch]);
  useLayoutEffect(() => void (live.current.retry = retry), [retry]);

  // A protected row that left its old slot must not leave the slot marked loaded; the next window fetches it again.
  useLayoutEffect(() => {
    const core = getCore();
    if (core.unloaded) {
      core.unloaded = false;
      for (const index of core.evictedBlocks) core.viewed.delete(index);
      core.evictedBlocks.clear();
      setLoadedCount(sumRangeSizes(core.loaded));
      if (core.reportAfterUnload) {
        core.reportAfterUnload = false;
        if (core.lastWindow) windowRef.current(core.lastWindow);
      }
    }
    if (core.restored.size > 0) {
      core.stale = mergeRanges([...core.stale, ...Array.from(core.restored, (slot) => ({ start: slot, end: slot + 1 }))]);
      core.restored.clear();
    }
    if (core.cleared.size === 0) return;
    const slots = Array.from(core.cleared);
    core.cleared.clear();
    if (core.kind === "sequence") return;
    core.loaded = mergeRanges(slots.reduce<RowRange[]>((kept, slot) => kept.flatMap((range) => subtractRanges(range, [{ start: slot, end: slot + 1 }])), core.loaded));
    setLoadedCount(sumRangeSizes(core.loaded));
    if (core.lastWindow) windowRef.current(core.lastWindow);
  }, [rows, getCore]);

  const restartClockRef = useRef<() => void>(noop);
  const refreshRef = useRef<(reason: FetchReason) => void>(noop);
  const canRevalidate = useCallback(() => {
    const core = getCore();
    if (core.kind !== "sequence") return true;
    const size = blockSize();
    return Math.ceil(Math.max(size, (core.lastWindow?.end ?? 0) + overscanOf()) / size) <= MAX_SEQUENTIAL_REVALIDATE_BLOCKS;
  }, [getCore, blockSize, overscanOf]);
  const canRunTimed = useCallback(() => {
    const ok = canRevalidate();
    if (process.env.NODE_ENV !== "production" && !ok) warn("revalidate-skipped", "a timed refresh was skipped because the rendered rows of a sequential source end beyond 10 blocks; call refresh() yourself, and read canRevalidate() to know when it applies");
    return ok;
  }, [canRevalidate, warn]);
  const { request: requestReshape, cancel: cancelReshape } = useReshape({ delay: options.reshapeDelayMs, ordered: spec.sorts.length + spec.filters.length > 0, run: () => refreshRef.current("refresh"), busy: loading, canRun: canRunTimed, resetKey: specKey, warn });
  const reshape = useCallback(() => requestReshape("soon"), [requestReshape]);
  useEffect(() => {
    setReshapeListener(requestReshape);
    return () => setReshapeListener(null);
  }, [setReshapeListener, requestReshape]);
  const refreshFor = useCallback((reason: FetchReason) => {
    // While the group engine owns the spec, this engine would send a flat request that carries `groupBy`: a save settling here refreshes that engine.
    if (!specReady) return void live.current.refreshElsewhere?.();
    cancelReshape();
    restartClockRef.current();
    const core = getCore();
    core.reason = reason;
    if (!core.ready || (core.kind !== "sequence" && core.count === null)) {
      // A first block requested under another block size would land next to this one.
      abortRequests();
      core.failed.clear();
      setError(null);
      runFetch({ start: 0, end: blockSize() });
      return;
    }
    commit();
    const size = blockSize();
    if (core.kind === "sequence") {
      abortRequests();
      resetQueues(core);
      core.failed.clear();
      setError(null);
      core.seq.seen = new Set();
      core.seq.blocks = [];
      core.seq.refresh = { keepUntil: Math.max(size, (core.lastWindow?.end ?? 0) + overscanOf()), local: 0 };
      runFetch({ start: 0, end: size });
      return;
    }
    const total = core.count;
    if (total === null) return;
    const keep = core.lastWindow ? expandRange(core.lastWindow, { overscan: overscanOf(), blockSize: size, total }) : { start: 0, end: Math.min(size, total) };
    abortRequests();
    resetQueues(core);
    core.failed.clear();
    core.empty = [];
    setError(null);
    for (const outside of subtractRanges({ start: 0, end: total }, [keep])) evictRange(outside);
    core.owed = chunkRange(keep, size);
    setLoading(core.owed.length > 0);
    pumpRef.current();
  }, [specReady, getCore, runFetch, evictRange, abortRequests, blockSize, overscanOf, commit, cancelReshape]);
  const refresh = useCallback(() => refreshFor("refresh"), [refreshFor]);

  useLayoutEffect(() => {
    refreshRef.current = refreshFor;
  }, [refreshFor]);

  const restartClock = useRevalidation({ interval: specReady ? options.revalidateIntervalMs : undefined, onTick: () => refreshRef.current("refresh"), busy: loading, canTick: canRunTimed, resetKey: specKey });
  useLayoutEffect(() => {
    restartClockRef.current = restartClock;
  }, [restartClock]);

  useEffect(() => {
    const core = getCore();
    setSettleListener(() => {
      if (core.kind !== "sequence" && live.current.options.refreshAfterSave !== false) refreshRef.current("save");
    });
    return () => {
      setSettleListener(null);
      core.cancelQueuedRefresh?.();
      core.cancelQueuedRefresh = null;
    };
  }, [getCore, setSettleListener]);

  const getLoadedRanges = useCallback(() => getCore().loaded.slice(), [getCore]);

  const getRowId = useCallback((row: TData, index: number) => (row === undefined ? holeRowId(index) : live.current.options.getRowId(row, index)), []);

  // An insert or delete moves the end of the loaded rows; the next block starts after it.
  const followRowOperations = useCallback(
    (change: DataChange<TData>) => {
      const core = getCore();
      const { seq } = core;
      let delta = 0;
      for (const op of change.ops) {
        if (op.type === "insert" || op.type === "delete") seq.blocks = shiftBlocks(seq.blocks, op.index, op.type === "insert" ? 1 : -1);
        delta += op.type === "insert" ? 1 : op.type === "delete" ? -1 : 0;
      }
      if (delta === 0) return;
      seq.length = Math.max(0, seq.length + delta);
      seq.offset = Math.max(0, seq.offset + delta);
      core.rowsLength = Math.max(0, core.rowsLength + delta);
      core.loaded = sequenceLoaded(seq.length, seq.blocks);
      setLoadedCount(sumRangeSizes(core.loaded));
      if (seq.ended && seq.sentCount === null) setCount(seq.length);
    },
    [getCore],
  );

  const handledChanges = useRef(new WeakSet<object>());
  const onDataChange = useCallback(
    (next: readonly TData[], change: DataChange<TData>) => {
      if (handledChanges.current.has(change)) return;
      handledChanges.current.add(change);
      const core = getCore();
      commit();
      // `next` is the grid's snapshot and can predate rows a landed block wrote; replaying the operations on the latest rows keeps them.
      // holes are `undefined`, and getRowId gives them a hole id, so the change applies over them as rows
      const replay = (prev: readonly (TData | undefined)[]) => (change.ops.length > 0 ? emittedWhenSame<TData | undefined>(applyChangeWith(prev as readonly TData[], change, getRowId, { rowOfUpdate: updateRowOf(change) }), next) : next.slice());
      // A write during the hold changes the held rows only: their indexes mean nothing in the rows of the new spec. A push reaches the
      // answer through the refresh guard; a user write is kept as the local copy of its row, and the answers of the new spec keep it.
      if (holding.current) {
        if (change.source !== "stream") {
          for (const op of change.ops) {
            if (op.type !== "update") continue;
            core.displaced.set(op.rowId, op.row);
            heldEdits.current.add(op.rowId);
          }
        }
        setHeld((prev) => {
          if (prev === null) return prev;
          const rows = replay(prev.rows);
          return { rows, count: prev.count === null ? null : prev.count + rows.length - prev.rows.length };
        });
      } else {
        setRows((prev) => {
          if (process.env.NODE_ENV !== "production" && !core.warned.has("dropped")) warnDroppedEdit(prev, change, live.current.options.getRowId, warn);
          return replay(prev);
        });
        if (core.kind === "sequence") followRowOperations(change);
      }
      trackDeletes(core.deleted, change);
      if (core.kind !== "sequence" && core.ready && change.ops.some((op) => op.type !== "update")) {
        // A local insert, delete, or move shifts rows away from the positions the loaded ranges name; the refresh loads the rendered ones again.
        const inserted = change.ops.filter((op) => op.type === "insert").length;
        core.stale = mergeRanges([...core.stale, ...core.loaded].map((range) => ({ start: range.start, end: range.end + inserted })));
        core.loaded = [];
        setLoadedCount(0);
        // A burst of row operations refreshes once, on the next frame. A push goes through the reshape rule instead.
        if (change.source === "stream") requestReshape("soon");
        else if (core.cancelQueuedRefresh === null) {
          core.cancelQueuedRefresh = scheduleFrame(() => {
            core.cancelQueuedRefresh = null;
            refreshRef.current("refresh");
          });
        }
      } else if (core.kind === "sequence" && change.source === "stream" && change.ops.some((op) => op.type !== "update")) {
        requestReshape("soon");
      }
      const onDataChange = live.current.options.onDataChange;
      if (onDataChange) isolate("onDataChange", () => onDataChange(next, change));
    },
    [getCore, commit, getRowId, warn, followRowOperations, requestReshape, updateRowOf],
  );

  const refreshAfterSave = useCallback(() => {
    if (canRunTimed()) refreshFor("save");
  }, [canRunTimed, refreshFor]);
  const { onSave, wrapSave } = useSaveRefresh(options, refreshAfterSave);

  const plugins = useMountedPlugins(guardPlugins, options.plugins);
  const providerProps = useMemo<UseDataGridServerRowsScrollProviderProps<TData>>(
    () => ({
      // unloaded rows are `undefined`; getRowId gives them hole ids
      data: (held?.rows ?? rows) as readonly TData[],
      getRowId,
      onDataChange,
      ...(onSave ? { onSave } : {}),
      onRenderedRowsChange,
      sortMode: "server",
      filterMode: "server",
      // the result type keeps a mutable array for compatibility; the grid never writes it
      sortState: spec.sorts as SortSpec[],
      onSortChange,
      // the result type keeps a mutable array for compatibility; the grid never writes it
      filterState: spec.filters as FilterNode[],
      onFilterChange, onFilterJoinChange, filterJoin: spec.filterJoin ?? "and",
      searchText: spec.searchText,
      onSearchTextChange,
      totalRowCount: held ? held.count : count,
      checkedRowsLifetime: "across-filters",
      headerClickBehavior: "sort",
      plugins,
      ...(held ? { serverHeld: true as const } : null),
    }),
    [held, rows, count, spec, getRowId, onDataChange, onSave, onRenderedRowsChange, onSortChange, onFilterChange, onFilterJoinChange, onSearchTextChange, plugins],
  );
  useRegisteredWiring(providerProps, wrapSave);
  const rootProps = useMemo<UseDataGridServerRowsRootProps>(() => ({ loading, error, onRetry: retry }), [loading, error, retry]);
  const gridProps = useMemo(() => ({ ...providerProps, ...rootProps }), [providerProps, rootProps]);

  const status = error !== null ? "error" : loading ? "loading" : "ready";
  const unloadedCount = skeletons ?? (count ?? 0) - loadedCount;
  return { gridProps, providerProps, rootProps, spec, totalRowCount: providerProps.totalRowCount, status, loading, error, retry, refresh, reshape, canRevalidate, unloadedCount, getLoadedRanges, evict };
}

function noop() {}

function warnDroppedEdit<TData>(prev: readonly (TData | undefined)[], change: DataChange<TData>, getRowId: (row: TData, index: number) => string, warn: (kind: string, message: string) => void) {
  const missing = new Map<string, string>();
  for (const op of change.ops) if (op.type !== "insert") missing.set(op.rowId, op.rowId);
  if (missing.size === 0) return;
  // `some` skips holes and stops once every edited row is found, so a normal edit scans only up to its rows.
  prev.some((row, index) => {
    if (row !== undefined) missing.delete(getRowId(row, index));
    return missing.size === 0;
  });
  const dropped = missing.values().next();
  if (!dropped.done) warn("dropped", `an edit to row "${dropped.value}" was dropped because the row was evicted before the change merged; this hook does not own persistence, so keep the edit in your own cache`);
}
