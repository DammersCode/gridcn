import type { RowRange } from "@/registry/default/blocks/data-grid/data-grid";
import { readAnswer, type ReadAnswer } from "./read-answer";
import { stashGuardedRows, unionIds, writeBlocks, type ProtectedRows } from "./refresh-guard";
import { cursorKey, MAX_SEEN_CURSORS, skeletonCount, startsSequence, stepSequence } from "./scroll-sequence";
import { mergeRanges, subtractRanges, sumRangeSizes } from "./range-math";
import { abortRequestsExcept, freshSequence, resetQueues, unacknowledgedWithoutSave, type Core, type Guard } from "./scroll-core";
import { evictSequenceRows, sequenceLoaded } from "./sequence-eviction";
import { evictRows, forgetUnloaded, stampLanded, unloadRows } from "./scroll-eviction";
import { abortRequests, blockSizeOf, coreOf, guardedNow, limitsOf, notifyLoaded, protectedFromEviction, warnOnce, type ScrollEngine, type ScrollEnv } from "./scroll-engine";
declare const process: { env: { NODE_ENV?: string | undefined } };

/** One answer on its way into the rows: its range, the parsed answer, the cursor it was asked with, and the guard of its request. */
type Landing<TData> = { range: RowRange; read: ReadAnswer<TData, unknown>; sentCursor: unknown; guard: Guard };

type Batch<TData> = { start: number; rows: readonly (TData | undefined)[]; guard: ProtectedRows }[];

/** Marks the pushed rows an answer wrote over as acknowledged, unless a guard keeps the local copy. */
function acknowledgeAnswered<TData, TCursor>(env: ScrollEnv<TData, TCursor>, batch: Batch<TData>, guarded: ProtectedRows): void {
  const unacknowledged = unacknowledgedWithoutSave(env.guard.unacknowledgedRows(), env.guard.savingRows());
  if (unacknowledged === null) return;
  const idOf = env.live.current.options.getRowId;
  for (const { start, rows, guard } of batch) {
    const guardedHere = unionIds(guard, guarded);
    rows.forEach((row, index) => {
      if (row === undefined) return;
      const id = idOf(row, start + index);
      if (unacknowledged.has(id) && !guardedHere?.has(id)) env.guard.acknowledge(id);
    });
  }
}

/** Writes the pending blocks into the rows in one state update, then unloads past `maxLoadedRows`. */
export function commitPending<TData, TCursor>(env: ScrollEnv<TData, TCursor>): void {
  const core = coreOf(env);
  const pending = core.pending.splice(0);
  if (pending.length === 0) return;
  const idOf = env.live.current.options.getRowId;
  const batch = pending.map(({ start, rows, guard, mark }) => ({ start, rows: env.guard.overlayPushed(rows, mark, start, idOf), guard: unionIds(guard, env.guard.savedSince(mark)) }));
  const final = pending.at(-1)?.final === true || core.inFlight.size === 0;
  const displaced = core.displaced;
  const memory = { orphans: core.orphans, carried: core.carried };
  const length = core.kind === "sequence" ? core.rowsLength : null;
  const guarded = guardedNow(env);
  const afterHold = !env.holding.current;
  // A sequential refresh shrinks `loaded` at its end, before the commit, so it scans the whole dense array.
  const ranges = core.kind === "sequence" ? [{ start: 0, end: Number.MAX_SAFE_INTEGER }] : core.stale.length > 0 ? mergeRanges([...core.loaded, ...core.stale]) : core.loaded;
  acknowledgeAnswered(env, batch, guarded);
  const size = blockSizeOf(env);
  const cap = limitsOf(env).maxLoadedRows;
  const loadedNow = core.stale.length > 0 ? mergeRanges([...core.loaded, ...core.stale]) : core.loaded;
  const keep = core.keep;
  const evicting = core.kind === "random" && keep !== null && Number.isFinite(cap) && sumRangeSizes(loadedNow) > cap;
  const sequentialEvicting = core.kind === "sequence" && !core.seq.refresh && keep !== null && Number.isFinite(cap) && sumRangeSizes(core.loaded) > cap;
  const wasEvicted = sequentialEvicting ? core.seq.blocks.map((block) => block.evicted) : [];
  const loadedTotal = sumRangeSizes(core.loaded);
  env.setRows((prev) => {
    const base = length === null ? prev : Object.assign(prev.slice(), { length });
    const written = writeBlocks(base, batch, guarded, displaced, ranges, idOf, memory, final);
    // The first commit after the hold wrote the held writes; later answers replace those rows as usual.
    if (afterHold) env.heldEdits.current.clear();
    for (const slot of written.cleared) core.cleared.add(slot);
    for (const slot of written.restored) core.restored.add(slot);
    if (sequentialEvicting) return evictSequenceRows(core, written.rows, { wasEvicted, loadedTotal, keep, cap, protectedIds: protectedFromEviction(env), idOf });
    return evicting ? evictRows(core, written.rows, { loaded: loadedNow, keep, size, cap, protectedIds: protectedFromEviction(env), idOf }) : written.rows;
  });
}

export function unloadSlots<TData, TCursor>(env: ScrollEnv<TData, TCursor>, ranges: readonly RowRange[], reportAfter: boolean): void {
  const core = coreOf(env);
  core.empty = core.empty.flatMap((empty) => subtractRanges(empty, ranges));
  const held = mergeRanges([...core.loaded, ...core.stale]);
  const targets = ranges.flatMap((range) => held.map((slice) => ({ start: Math.max(range.start, slice.start), end: Math.min(range.end, slice.end) })).filter((overlap) => overlap.end > overlap.start));
  if (targets.length === 0) return;
  const idOf = env.live.current.options.getRowId;
  env.setRows((prev) => {
    const unloaded = unloadRows(prev, targets, protectedFromEviction(env), idOf);
    forgetUnloaded(core, unloaded.cleared, unloaded.kept);
    if (reportAfter) core.reportAfterUnload = true;
    return unloaded.rows;
  });
}

/** Clears the per-spec fetch bookkeeping that a new spec and a changed count both start over. */
function forgetBlocks<TData, TCursor>(env: ScrollEnv<TData, TCursor>, core: Core<TData>): void {
  core.loaded = [];
  core.failed.clear();
  core.pending.length = 0;
  env.guard.forgetStructural();
  core.cancelQueuedRefresh?.();
  core.cancelQueuedRefresh = null;
}

function clearFrameState<TData>(core: Core<TData>): void {
  core.stale = [];
  core.empty = [];
  core.cleared.clear();
  core.cancelFrame?.();
  core.cancelFrame = null;
}

export function dropBlocks<TData, TCursor>(env: ScrollEnv<TData, TCursor>, size: number): void {
  const core = coreOf(env);
  const hadRows = core.loaded.length > 0 || core.stale.length > 0 || core.pending.length > 0;
  abortRequests(core);
  resetQueues(core);
  core.viewed.clear();
  core.keep = null;
  core.evictedBlocks.clear();
  core.kind = "unknown";
  core.seq = freshSequence();
  env.setSkeletons(null);
  core.loaded = [];
  core.failed.clear();
  core.pending.length = 0;
  env.guard.pruneSaves(null);
  env.guard.forgetStructural();
  core.cancelQueuedRefresh?.();
  core.cancelQueuedRefresh = null;
  core.displaced = new Map();
  core.stale = [];
  core.empty = [];
  core.absent = new Set(env.guard.savingRows() ?? []);
  core.cleared.clear();
  core.cancelFrame?.();
  core.cancelFrame = null;
  if (core.rowsLength !== size || hadRows) env.setRows(new Array<TData | undefined>(size));
  core.rowsLength = size;
  env.setLoadedCount(0);
}

/** The rows of a sequential block that land: deleted rows drop, and a guarded row keeps its local copy unless the old rows are held. */
function incomingRows<TData, TCursor>(env: ScrollEnv<TData, TCursor>, { range, read, guard }: Landing<TData>, serverLength: number): TData[] {
  const core = coreOf(env);
  const idOf = env.live.current.options.getRowId;
  const guarded = core.seq.refresh ? null : unionIds(unionIds(guard.ids, env.guard.savedSince(guard.mark)), guardedNow(env));
  const incoming: TData[] = [];
  read.rows.slice(0, serverLength).forEach((row, index) => {
    if (row === undefined) return;
    const id = idOf(row, range.start + index);
    if (core.deleted.has(id)) return;
    if (guarded !== null && guarded.has(id) && !core.absent.has(id) && !core.displaced.has(id) && !env.holding.current) return;
    incoming.push(row);
  });
  if (core.absent.size > 0) read.rows.forEach((row, index) => row !== undefined && core.absent.delete(idOf(row, range.start + index)));
  return incoming;
}

/** Drops the failures of the block, takes the cursor the answer returned, and remembers it against a loop. */
function recordSequenceStep<TData, TCursor>(env: ScrollEnv<TData, TCursor>, range: RowRange, step: ReturnType<typeof stepSequence>): void {
  const core = coreOf(env);
  if (step.warning) warnOnce(env, step.warning.kind, step.warning.message);
  for (const [key, failure] of core.failed) {
    if (failure.range.start === range.start) core.failed.delete(key);
  }
  if (core.failed.size === 0) env.setError(null);
  core.seq.cursor = step.cursor;
  const returned = cursorKey(step.cursor);
  if (returned !== null && core.seq.seen.size < MAX_SEEN_CURSORS) core.seq.seen.add(returned);
}

function landSequence<TData, TCursor>(engine: ScrollEngine<TData, TCursor>, landing: Landing<TData>): void {
  const { env } = engine;
  const { range, read, sentCursor, guard } = landing;
  const core = coreOf(env);
  const seq = core.seq;
  const size = blockSizeOf(env);
  core.ready = true;
  core.kind = "sequence";
  if (typeof read.totalRowCount === "number") seq.sentCount = read.totalRowCount;
  else if (read.totalRowCount === null) seq.sentCount = null;
  const refresh = seq.refresh;
  const at = refresh ? refresh.local : seq.length;
  const serverLength = Math.min(read.rows.length, range.end - range.start);
  const incoming = incomingRows(env, landing, serverLength);
  const written = incoming.length;
  const position = at + written;
  const serverPosition = range.start + serverLength;
  const step = stepSequence({ read, sentCursor, loaded: serverPosition, count: seq.sentCount, seenCursors: seq.seen });
  recordSequenceStep(env, range, step);
  core.pending.push({ start: at, rows: incoming, guard: guard.ids, mark: guard.mark });
  if (written > 0) seq.blocks.push({ local: at, length: written, server: range.start, serverEnd: range.end, cursor: sentCursor, evicted: false });
  if (refresh && !step.ended && position < refresh.keepUntil) {
    core.rowsLength = Math.max(core.rowsLength, position);
    engine.commitSoon();
    notifyLoaded(env, at, position);
    refresh.local = position;
    engine.runFetch({ start: serverPosition, end: serverPosition + size }, step.cursor);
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
  env.setLoadedCount(sumRangeSizes(core.loaded));
  env.setSkeletons(tail);
  env.setCount(seq.sentCount ?? (step.ended ? position : null));
  engine.commitSoon();
  notifyLoaded(env, at, position);
}

function landReload<TData, TCursor>(engine: ScrollEngine<TData, TCursor>, { range, read, guard }: Landing<TData>): boolean {
  const { env } = engine;
  const core = coreOf(env);
  const block = core.seq.blocks.find((candidate) => candidate.evicted && candidate.server === range.start);
  if (!block) return false;
  const idOf = env.live.current.options.getRowId;
  const guarded = unionIds(unionIds(guard.ids, env.guard.savedSince(guard.mark)), env.guard.protectedRows());
  const rows = new Array<TData | undefined>(block.length);
  read.rows.slice(0, block.length).forEach((row, index) => {
    const id = row === undefined ? undefined : idOf(row, range.start + index);
    if (id !== undefined && !core.deleted.has(id) && !guarded?.has(id)) rows[index] = row;
  });
  block.evicted = false;
  core.loaded = sequenceLoaded(core.seq.length, core.seq.blocks);
  core.pending.push({ start: block.local, rows, guard: guard.ids, mark: guard.mark });
  env.setLoadedCount(sumRangeSizes(core.loaded));
  engine.commitSoon();
  notifyLoaded(env, block.local, block.local + block.length);
  return true;
}

type KeptRows<TData> = { displaced: Map<string, TData>; orphans: Map<string, { row: TData; slot: number }>; guarded: ProtectedRows; ranges: RowRange[] };

/** A changed count starts the blocks over; the guarded rows on screen move to the displaced rows, so the new answers keep them. */
function restartForCount<TData, TCursor>(env: ScrollEnv<TData, TCursor>, core: Core<TData>, range: RowRange, guard: Guard): KeptRows<TData> {
  abortRequestsExcept(core, range);
  resetQueues(core);
  core.viewed.clear();
  core.keep = null;
  const keep = { displaced: new Map<string, TData>(), orphans: core.orphans, guarded: unionIds(unionIds(guard.ids, env.guard.savedSince(guard.mark)), env.guard.protectedRows()), ranges: mergeRanges([...core.loaded, ...core.stale]) };
  forgetBlocks(env, core);
  core.displaced = keep.displaced;
  clearFrameState(core);
  return keep;
}

/** The rows past the server's last count whose save is pending, such as an insert at the end: no count holds them yet, so they stay last. */
function pendingTail<TData, TCursor>(env: ScrollEnv<TData, TCursor>, { read, range }: Landing<TData>, nextCount: number): (prev: readonly (TData | undefined)[]) => (TData | undefined)[] {
  const saving = env.guard.savingRows();
  if (saving === null) return () => [];
  const idOf = env.live.current.options.getRowId;
  const known = Math.min(nextCount, coreOf(env).count ?? nextCount);
  return (prev) => {
    const tail = prev.slice(known).filter((row, index) => row !== undefined && saving.has(idOf(row, known + index)));
    if (tail.length === 0) return tail;
    // a row that stays last must not also return to the slot it had
    tail.forEach((row, index) => row !== undefined && coreOf(env).orphans.delete(idOf(row, known + index)));
    const answered = new Set(read.rows.map((row, index) => (row === undefined ? undefined : idOf(row, range.start + index))));
    return tail.filter((row, index) => {
      if (row === undefined) return false;
      const id = idOf(row, known + index);
      if (!answered.has(id)) return true;
      // the block that carries the row reads its local copy from here, with the edits made while it was last
      coreOf(env).displaced.set(id, row);
      return false;
    });
  };
}

function sizeRows<TData, TCursor>(env: ScrollEnv<TData, TCursor>, core: Core<TData>, landing: Landing<TData>, { nextCount, keep }: { nextCount: number; keep: KeptRows<TData> | null }): void {
  const tailOf = pendingTail(env, landing, nextCount);
  if (core.rowsLength !== nextCount || keep !== null) {
    const idOf = env.live.current.options.getRowId;
    env.setRows((prev) => {
      if (keep !== null && keep.guarded !== null) stashGuardedRows(prev, keep.ranges, keep.guarded, keep.displaced, idOf, keep.orphans);
      return new Array<TData | undefined>(nextCount).concat(tailOf(prev));
    });
    core.rowsLength = nextCount;
  } else {
    env.setRows((prev) => (prev.length === nextCount ? prev : Object.assign(prev.slice(0, nextCount), { length: nextCount }).concat(tailOf(prev))));
  }
}

function writeRandomBlock<TData, TCursor>(engine: ScrollEngine<TData, TCursor>, { range, read, guard }: Landing<TData>, written: number): void {
  const { env } = engine;
  const core = coreOf(env);
  const idOf = env.live.current.options.getRowId;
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
  env.setLoadedCount(sumRangeSizes(core.loaded));
  stampLanded(core, range.start, written, blockSizeOf(env), limitsOf(env).maxLoadedRows);
  core.pending.push({ start: range.start, rows, guard: guard.ids, mark: guard.mark, final: core.inFlight.size <= 1 });
  engine.commitSoon();
  notifyLoaded(env, range.start, range.start + written);
}

/** The rows of the block that count as loaded; the failures they cover go, and a short answer warns. */
function answeredRows<TData, TCursor>(env: ScrollEnv<TData, TCursor>, { range, read }: Landing<TData>, nextCount: number): number {
  const core = coreOf(env);
  const expected = Math.min(range.end, nextCount) - range.start;
  const written = Math.max(0, Math.min(read.rows.length, expected));
  if (read.rows.length < expected) {
    if (process.env.NODE_ENV !== "production") warnOnce(env, "short", `fetchRows returned ${read.rows.length} rows for rows [${range.start}, ${Math.min(range.end, nextCount)}); only those rows count as loaded and the rest stay unloaded`);
  }
  for (const [key, failure] of core.failed) {
    if (failure.range.start < range.start + written && range.start < failure.range.end) core.failed.delete(key);
  }
  if (core.failed.size === 0) env.setError(null);
  return written;
}

function landRandom<TData, TCursor>(engine: ScrollEngine<TData, TCursor>, landing: Landing<TData>): void {
  const { env } = engine;
  const { range, read, guard } = landing;
  const core = coreOf(env);
  if (env.live.current.options.source === "random" && typeof read.totalRowCount !== "number") {
    if (process.env.NODE_ENV !== "production") warnOnce(env, "random-count", 'source is "random" but fetchRows answered without a totalRowCount; the rows end at this block. Answer the count with every block');
  }
  const first = !core.ready;
  const nextCount = typeof read.totalRowCount === "number" ? read.totalRowCount : (core.count ?? range.start + read.rows.length);
  const refire = first || nextCount !== core.count;
  const keep = !first && nextCount !== core.count ? restartForCount(env, core, range, guard) : null;
  if (first) core.ready = true;
  sizeRows(env, core, landing, { nextCount, keep });
  core.count = nextCount;
  env.setCount(nextCount);
  if (refire) env.setLoadedCount(0);
  const written = answeredRows(env, landing, nextCount);
  if (written > 0) writeRandomBlock(engine, landing, written);
  if (refire && core.lastWindow) engine.reportRange(core.lastWindow, true);
}

/** Lands one answer: the first answer picks random access or a sequential source, then the rows go to the pending blocks. */
export function land<TData, TCursor>(engine: ScrollEngine<TData, TCursor>, range: RowRange, answer: unknown, request: { sentCursor: unknown; guard: Guard }): void {
  const { env } = engine;
  const core = coreOf(env);
  const read = readAnswer<TData, unknown>(answer, range, (kind, message) => warnOnce(env, kind, message), env.live.current.options.getRowId);
  if (core.kind === "unknown") {
    const declared = env.live.current.options.source;
    core.kind = declared === "sequential" ? "sequence" : declared === "random" ? "random" : startsSequence(read) ? "sequence" : "random";
  }
  const landing = { range, read, ...request };
  if (core.kind !== "sequence") return landRandom(engine, landing);
  if (!landReload(engine, landing)) landSequence(engine, landing);
}

/** Ends the hold once the answers of the new spec cover the rendered rows, or at once with `force`. */
export function releaseHold<TData, TCursor>(engine: ScrollEngine<TData, TCursor>, force: boolean): void {
  const { env } = engine;
  if (!env.holding.current) return;
  const core = coreOf(env);
  const window = core.lastWindow;
  const end = core.rowsLength;
  // Fewer rows than the scroll position: the grid shows the last rows, so those are the rows the hold waits for.
  const visible = window === null ? null : window.end <= end ? window : { start: Math.max(0, end - (window.end - window.start)), end };
  const rest = force || visible === null ? [] : subtractRanges(visible, [...core.loaded, ...core.empty]);
  if (visible !== null && rest.some((range) => range.end > range.start)) {
    if (visible !== window) engine.reportRange(visible, true);
    return;
  }
  // Rows that wait for the next frame commit now, so the frame that drops the held rows shows them.
  engine.commit();
  env.holding.current = false;
  env.setHeld(null);
}
