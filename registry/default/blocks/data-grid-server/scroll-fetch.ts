import type { RowRange } from "@/registry/default/blocks/data-grid/data-grid";
import { activeRequestSpec, type ServerRowsRequest } from "./read-answer";
import { needsNextBlock } from "./scroll-sequence";
import { chunkAligned, expandRange, rangeSize, subtractRanges } from "./range-math";
import { MAX_SEQUENTIAL_REVALIDATE_BLOCKS, dueWanted, keepRange, nearestTo, rangesIntersect, trackWanted } from "./fetch-hygiene";
import { busy, rangeKey, type Core, type Guard } from "./scroll-core";
import { evictedBlocksIn } from "./sequence-eviction";
import { stampViewed } from "./scroll-eviction";
import { reportLoadFailure } from "./server-state";
import { blockSizeOf, coreOf, limitsOf, overscanOf, releaseSettled, type ScrollEngine } from "./scroll-engine";

/** Starts the request of one block, unless the same range is in flight; the answer lands, then the queue pumps again. */
export function runFetch<TData, TCursor>(engine: ScrollEngine<TData, TCursor>, range: RowRange, cursor?: unknown): void {
  const { env } = engine;
  const core = coreOf(env);
  const key = rangeKey(range);
  if (core.inFlight.has(key)) return;
  const controller = new AbortController();
  const guard: Guard = { ids: env.guard.savingRows(), mark: env.guard.saveMark() };
  core.inFlight.set(key, { range, controller, guard, landed: false });
  env.setLoading(true);
  const settle = () => {
    if (core.inFlight.get(key)?.controller !== controller) return;
    core.inFlight.delete(key);
    releaseSettled(env, core);
    // Rows still waiting for the next frame count as loading, so "ready" means the rows are on screen.
    env.setLoading(busy(core));
    engine.pump();
    if (core.inFlight.size === 0 && core.owed.length === 0 && !core.seq.refresh) core.reason = "load";
  };
  const fail = (cause: unknown) => {
    if (controller.signal.aborted) return;
    const failure = cause ?? new Error("fetchRows rejected");
    core.failed.set(key, { range, cursor, error: failure });
    env.setError(failure);
    reportLoadFailure(env.live.current.gridStores, env.live.current.options.onError, failure, () => env.live.current.retry());
  };
  const request: ServerRowsRequest<TCursor> = { spec: activeRequestSpec(env.live.current.spec), start: range.start, end: range.end, cursor: cursor as TCursor | undefined, reason: core.reason, signal: controller.signal }; // the core keeps the app's TCursor untyped
  let landed = false;
  // A landed sequential block re-checks the rendered window once its request has settled, so the chain goes on while the window stays near the end.
  const afterSettle = () => {
    settle();
    if (landed && !controller.signal.aborted && core.kind === "sequence" && core.lastWindow) engine.reportRange(core.lastWindow, true);
  };
  try {
    env.live.current.options
      .fetchRows(request)
      .then((answer) => {
        if (controller.signal.aborted) return;
        const entry = core.inFlight.get(key);
        if (entry?.controller === controller) entry.landed = true;
        engine.land(range, answer, cursor, guard);
        landed = true;
        engine.releaseHold();
      })
      .catch(fail)
      .finally(afterSettle);
  } catch (cause) {
    fail(cause);
    settle();
  }
}

type Due = { centre: number; loadDelayMs: number; maxConcurrentFetches: number; armTimer: (nextAt: number | null) => void };

function startSequenceBlocks<TData, TCursor>(engine: ScrollEngine<TData, TCursor>, core: Core<TData>, { centre, loadDelayMs, maxConcurrentFetches, armTimer }: Due): void {
  const { seq } = core;
  const reloads = dueWanted(core.reloads, { now: Date.now(), delay: loadDelayMs, centre, limit: maxConcurrentFetches - core.inFlight.size });
  for (const { start } of reloads.due) {
    core.reloads.delete(start);
    const block = seq.blocks.find((candidate) => candidate.evicted && candidate.server === start);
    if (block) engine.runFetch({ start, end: block.serverEnd }, block.cursor);
  }
  if (seq.ended || seq.refresh || core.inFlight.size > 0 || !core.lastWindow || !needsNextBlock(core.lastWindow, seq.length, overscanOf(engine.env))) {
    core.wanted.clear();
    armTimer(reloads.nextAt);
    return;
  }
  const { due, nextAt } = dueWanted(core.wanted, { now: Date.now(), delay: loadDelayMs, centre, limit: 1 });
  if (due.length > 0) {
    core.wanted.clear();
    engine.runFetch({ start: seq.offset, end: seq.offset + blockSizeOf(engine.env) }, seq.cursor);
  } else armTimer(nextAt === null || (reloads.nextAt !== null && reloads.nextAt < nextAt) ? reloads.nextAt : nextAt);
}

function startRandomBlocks<TData, TCursor>(engine: ScrollEngine<TData, TCursor>, core: Core<TData>, { centre, loadDelayMs, maxConcurrentFetches, armTimer }: Due): void {
  while (core.inFlight.size < maxConcurrentFetches && core.owed.length > 0) {
    const [next] = core.owed.splice(nearestTo(core.owed, centre), 1);
    if (next !== undefined) engine.runFetch(next);
  }
  if (core.owed.length > 0) return;
  const free = maxConcurrentFetches - core.inFlight.size;
  const { due } = dueWanted(core.wanted, { now: Date.now(), delay: loadDelayMs, centre, limit: free });
  for (const block of due) {
    core.wanted.delete(block.start);
    engine.runFetch(block);
  }
  armTimer(dueWanted(core.wanted, { now: Date.now(), delay: loadDelayMs, centre, limit: 0 }).nextAt);
}

/** Starts the owed blocks and the wanted blocks whose load delay passed, nearest the rendered rows first, and arms a timer for the next. */
export function startDueBlocks<TData, TCursor>(engine: ScrollEngine<TData, TCursor>): void {
  const core = coreOf(engine.env);
  if (core.delayTimer !== null) clearTimeout(core.delayTimer);
  core.delayTimer = null;
  if (!core.ready) return;
  const { loadDelayMs, maxConcurrentFetches } = limitsOf(engine.env);
  const centre = core.lastWindow ? (core.lastWindow.start + core.lastWindow.end) / 2 : 0;
  const armTimer = (nextAt: number | null) => {
    if (nextAt === null) return;
    core.delayTimer = setTimeout(() => {
      core.delayTimer = null;
      engine.pump();
    }, Math.max(0, nextAt - Date.now()));
  };
  const due = { centre, loadDelayMs, maxConcurrentFetches, armTimer };
  if (core.kind === "sequence") startSequenceBlocks(engine, core, due);
  else if (core.kind === "random" && core.count !== null) startRandomBlocks(engine, core, due);
}

/** Aborts the requests and drops the owed blocks and failures outside `keep`, then unloads the rows they would have written. */
export function leaveKeepRange<TData, TCursor>(engine: ScrollEngine<TData, TCursor>, keep: RowRange): void {
  const core = coreOf(engine.env);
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
  if (forgotten && core.failed.size === 0) engine.env.setError(null);
  if (left.length === 0) return;
  engine.env.setLoading(busy(core));
  engine.unloadSlots(left, true);
}

function reportSequenceRange<TData, TCursor>(engine: ScrollEngine<TData, TCursor>, core: Core<TData>, range: RowRange, immediate: boolean): void {
  const { env } = engine;
  const { seq } = core;
  if (!seq.ended && !seq.refresh && core.inFlight.size === 0 && needsNextBlock(range, seq.length, overscanOf(env))) {
    const { loadDelayMs } = limitsOf(env);
    trackWanted(core.wanted, [{ start: seq.offset, end: seq.offset + blockSizeOf(env) }], immediate ? Date.now() - loadDelayMs : Date.now());
  } else core.wanted.clear();
  const size = blockSizeOf(env);
  const wantedRange = expandRange(range, { overscan: overscanOf(env), blockSize: size, total: seq.length });
  core.keep = keepRange(wantedRange, size, seq.length);
  const reloads = seq.refresh ? [] : evictedBlocksIn(seq.blocks, wantedRange).map((block) => ({ start: block.server, end: block.serverEnd }));
  trackWanted(core.reloads, reloads, immediate ? Date.now() - limitsOf(env).loadDelayMs : Date.now());
  engine.pump();
}

/** Takes the rendered rows: the blocks around them become wanted, and the rest can unload. `immediate` skips the load delay: the user did not move for it. */
export function reportRange<TData, TCursor>(engine: ScrollEngine<TData, TCursor>, range: RowRange, immediate: boolean): void {
  const { env } = engine;
  const core = coreOf(env);
  core.lastWindow = range;
  if (core.ready && core.kind === "sequence") return reportSequenceRange(engine, core, range, immediate);
  if (!core.ready || core.count === null) return;
  const size = blockSizeOf(env);
  const wantedRange = expandRange(range, { overscan: overscanOf(env), blockSize: size, total: core.count });
  if (rangeSize(wantedRange) === 0) return;
  const { loadDelayMs, maxLoadedRows } = limitsOf(env);
  const keep = keepRange(wantedRange, size, core.count);
  core.keep = keep;
  if (Number.isFinite(maxLoadedRows)) stampViewed(core, keep, size, maxLoadedRows);
  engine.leaveKeepRange(keep);
  const covered = [...core.loaded, ...core.empty, ...Array.from(core.inFlight.values(), (entry) => entry.range), ...core.owed];
  const uncovered = subtractRanges(wantedRange, covered).flatMap((gap) => chunkAligned(gap, size));
  trackWanted(core.wanted, uncovered, immediate ? Date.now() - loadDelayMs : Date.now());
  engine.pump();
}

export function evictRange<TData, TCursor>(engine: ScrollEngine<TData, TCursor>, range: RowRange): void {
  const core = coreOf(engine.env);
  if (core.kind === "sequence") return;
  const target = { start: Math.max(0, range.start), end: Math.min(core.count ?? 0, range.end) };
  if (target.end <= target.start) return;
  engine.commit();
  let aborted = false;
  for (const [key, entry] of core.inFlight) {
    if (!rangesIntersect(entry.range, target)) continue;
    entry.controller.abort();
    core.inFlight.delete(key);
    aborted = true;
  }
  core.owed = core.owed.filter((block) => !rangesIntersect(block, target));
  if (aborted) {
    engine.env.setLoading(busy(core));
    engine.pump();
  }
  engine.unloadSlots([target]);
}

export function retryFailed<TData, TCursor>(engine: ScrollEngine<TData, TCursor>): void {
  const core = coreOf(engine.env);
  if (core.failed.size === 0) return;
  const failures = Array.from(core.failed.values());
  core.failed.clear();
  core.reason = "retry";
  engine.env.setError(null);
  if (core.kind === "random" && core.ready) {
    for (const { range } of failures) if (!core.owed.some((block) => rangeKey(block) === rangeKey(range))) core.owed.push(range);
    engine.env.setLoading(true);
    engine.pump();
    return;
  }
  for (const { range, cursor } of failures) engine.runFetch(range, cursor);
}

/** A sequential source revalidates only while the rendered rows plus overscan end within the first blocks. */
export function revalidationAllowed<TData, TCursor>(engine: ScrollEngine<TData, TCursor>): boolean {
  const core = coreOf(engine.env);
  if (core.kind !== "sequence") return true;
  const size = blockSizeOf(engine.env);
  return Math.ceil(Math.max(size, (core.lastWindow?.end ?? 0) + overscanOf(engine.env)) / size) <= MAX_SEQUENTIAL_REVALIDATE_BLOCKS;
}
