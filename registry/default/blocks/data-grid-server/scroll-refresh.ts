import type { DataChange, RowRange } from "@/registry/default/blocks/data-grid/data-grid";
import { applyChangeWith } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import type { FetchReason } from "./read-answer";
import { emittedWhenSame, stashGuardedRows, trackDeletes } from "./refresh-guard";
import { chunkRange, expandRange, mergeRanges, subtractRanges, sumRangeSizes } from "./range-math";
import { resetQueues, type Core } from "./scroll-core";
import { sequenceLoaded, shiftBlocks } from "./sequence-eviction";
import { isolate, scheduleFrame } from "./server-state";
import { abortRequests, blockSizeOf, coreOf, guardedNow, overscanOf, warnOnce, type ScrollEngine, type ScrollEnv } from "./scroll-engine";
declare const process: { env: { NODE_ENV?: string | undefined } };

/** The cleanup of a spec start: the queued and in-flight requests of the spec stop. */
function stopSpec<TData>(core: Core<TData>): void {
  resetQueues(core);
  abortRequests(core);
  core.cancelFrame?.();
  core.cancelFrame = null;
}

/** Starts the blocks of a new spec: the old rows stay held until the answers land, then block 0 lands from the seed or a request. */
export function startSpec<TData, TCursor>(engine: ScrollEngine<TData, TCursor>, specKey: string): () => void {
  const { env } = engine;
  const core = coreOf(env);
  // The rows on screen stay, busy and read-only, until the answers under the rendered rows land; an error keeps them next to the error bar.
  const hold = env.live.current.options.enableHold !== false && (env.holding.current || core.loaded.length > 0 || core.stale.length > 0);
  const onScreen = mergeRanges([...core.loaded, ...core.stale]);
  if (hold) {
    env.holding.current = true;
    env.setHeld(env.shown.current);
  }
  const wasSequence = core.kind === "sequence";
  engine.dropBlocks(wasSequence ? 0 : (core.count ?? 0));
  // A row still saving keeps its local value: the answer was asked for before the save settles.
  const guarded = guardedNow(env);
  if (hold && guarded !== null) stashGuardedRows(env.shown.current.rows, onScreen.length > 0 ? onScreen : [{ start: 0, end: env.shown.current.rows.length }], guarded, core.displaced, env.live.current.options.getRowId, new Map());
  if (wasSequence) {
    core.count = null;
    env.setCount(null);
  }
  core.ready = false;
  env.setError(null);
  const seeded = env.seedRef.current;
  if (seeded !== null && seeded.specKey !== specKey) env.seedRef.current = null;
  if (env.seedRef.current !== null) {
    const { answer, cut } = env.seedRef.current;
    if (process.env.NODE_ENV !== "production" && cut) warnOnce(env, "seed-long", `initialAnswer holds more than blockSize (${blockSizeOf(env)}) rows; only the first block is used`);
    env.seeding.current = true;
    engine.land({ start: 0, end: blockSizeOf(env) }, answer, undefined, { ids: env.guard.savingRows(), mark: env.guard.saveMark() });
    env.seeding.current = false;
    engine.releaseHold(true);
    return () => stopSpec(core);
  }
  env.setLoading(true);
  // The first request waits a tick, so a StrictMode remount and a spec restored in a mount effect replace it before it leaves.
  const timer = setTimeout(() => engine.runFetch({ start: 0, end: blockSizeOf(env) }), 0);
  return () => {
    clearTimeout(timer);
    stopSpec(core);
  };
}

/** After a rows commit: a protected row that left its old slot must not leave the slot marked loaded; the next window fetches it again. */
export function applyUnloaded<TData, TCursor>(engine: ScrollEngine<TData, TCursor>): void {
  const { env } = engine;
  const core = coreOf(env);
  if (core.unloaded) {
    core.unloaded = false;
    for (const index of core.evictedBlocks) core.viewed.delete(index);
    core.evictedBlocks.clear();
    env.setLoadedCount(sumRangeSizes(core.loaded));
    if (core.reportAfterUnload) {
      core.reportAfterUnload = false;
      if (core.lastWindow) engine.reportRange(core.lastWindow, true);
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
  env.setLoadedCount(sumRangeSizes(core.loaded));
  if (core.lastWindow) engine.reportRange(core.lastWindow, true);
}

function restartFirstBlock<TData, TCursor>(engine: ScrollEngine<TData, TCursor>, core: Core<TData>): void {
  // A first block requested under another block size would land next to this one.
  abortRequests(core);
  core.failed.clear();
  engine.env.setError(null);
  engine.runFetch({ start: 0, end: blockSizeOf(engine.env) });
}

function restartSequence<TData, TCursor>(engine: ScrollEngine<TData, TCursor>, core: Core<TData>, size: number): void {
  abortRequests(core);
  resetQueues(core);
  core.failed.clear();
  engine.env.setError(null);
  core.seq.seen = new Set();
  core.seq.blocks = [];
  core.seq.refresh = { keepUntil: Math.max(size, (core.lastWindow?.end ?? 0) + overscanOf(engine.env)), local: 0 };
  engine.runFetch({ start: 0, end: size });
}

/** Loads the rendered rows again for `reason`: random access refetches the blocks around them and unloads the rest, a sequential source restarts its chain. */
export function refreshRows<TData, TCursor>(engine: ScrollEngine<TData, TCursor>, reason: FetchReason): void {
  const { env } = engine;
  const core = coreOf(env);
  core.reason = reason;
  if (!core.ready || (core.kind !== "sequence" && core.count === null)) return restartFirstBlock(engine, core);
  engine.commit();
  const size = blockSizeOf(env);
  const total = core.count;
  if (core.kind === "sequence" || total === null) return restartSequence(engine, core, size);
  const keep = core.lastWindow ? expandRange(core.lastWindow, { overscan: overscanOf(env), blockSize: size, total }) : { start: 0, end: Math.min(size, total) };
  abortRequests(core);
  resetQueues(core);
  core.failed.clear();
  core.empty = [];
  env.setError(null);
  for (const outside of subtractRanges({ start: 0, end: total }, [keep])) engine.evictRange(outside);
  core.owed = chunkRange(keep, size);
  env.setLoading(core.owed.length > 0);
  engine.pump();
}

/** An insert or delete moves the end of the loaded rows; the next block starts after it. */
export function followRowOperations<TData, TCursor>(env: ScrollEnv<TData, TCursor>, change: DataChange<TData>): void {
  const core = coreOf(env);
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
  env.setLoadedCount(sumRangeSizes(core.loaded));
  if (seq.ended && seq.sentCount === null) env.setCount(seq.length);
}

type Rows<TData> = readonly (TData | undefined)[];
type ChangeDeps<TData> = { getRowId: (row: TData, index: number) => string; requestReshape: (trigger: "soon") => void };

/** A local insert, delete, or move shifts rows away from the positions the loaded ranges name; the refresh loads the rendered ones again. */
function staleAfterMove<TData, TCursor>(env: ScrollEnv<TData, TCursor>, core: Core<TData>, change: DataChange<TData>, requestReshape: ChangeDeps<TData>["requestReshape"]): void {
  const inserted = change.ops.filter((op) => op.type === "insert").length;
  core.stale = mergeRanges([...core.stale, ...core.loaded].map((range) => ({ start: range.start, end: range.end + inserted })));
  core.loaded = [];
  env.setLoadedCount(0);
  // A burst of row operations refreshes once, on the next frame. A push goes through the reshape rule instead.
  if (change.source === "stream") requestReshape("soon");
  else if (core.cancelQueuedRefresh === null) {
    core.cancelQueuedRefresh = scheduleFrame(() => {
      core.cancelQueuedRefresh = null;
      env.refreshRef.current("refresh");
    });
  }
}

/**
 * A write during the hold changes the held rows only: their indexes mean nothing in the rows of the new spec. A push reaches the
 * answer through the refresh guard; a user write is kept as the local copy of its row, and the answers of the new spec keep it.
 */
function changeHeldRows<TData, TCursor>(env: ScrollEnv<TData, TCursor>, core: Core<TData>, change: DataChange<TData>, replay: (prev: Rows<TData>) => Rows<TData>): void {
  if (change.source !== "stream") {
    for (const op of change.ops) {
      if (op.type !== "update") continue;
      core.displaced.set(op.rowId, op.row);
      env.heldEdits.current.add(op.rowId);
    }
  }
  env.setHeld((prev) => {
    if (prev === null) return prev;
    const rows = replay(prev.rows);
    return { rows, count: prev.count === null ? null : prev.count + rows.length - prev.rows.length };
  });
}

/** Merges a grid change into the rows, then refreshes or reshapes when it moved rows. */
export function mergeDataChange<TData, TCursor>(engine: ScrollEngine<TData, TCursor>, next: readonly TData[], change: DataChange<TData>, { getRowId, requestReshape }: ChangeDeps<TData>): void {
  const { env } = engine;
  const core = coreOf(env);
  engine.commit();
  // `next` is the grid's snapshot and can predate rows a landed block wrote; replaying the operations on the latest rows keeps them.
  // holes are `undefined`, and getRowId gives them a hole id, so the change applies over them as rows
  const replay = (prev: Rows<TData>) => (change.ops.length > 0 ? emittedWhenSame<TData | undefined>(applyChangeWith(prev as readonly TData[], change, getRowId, { rowOfUpdate: env.guard.updateRowOf(change) }), next) : next.slice());
  if (env.holding.current) changeHeldRows(env, core, change, replay);
  else {
    env.setRows((prev) => {
      if (process.env.NODE_ENV !== "production" && !core.warned.has("dropped")) warnDroppedEdit(prev, change, env.live.current.options.getRowId, (kind, message) => warnOnce(env, kind, message));
      return replay(prev);
    });
    if (core.kind === "sequence") followRowOperations(env, change);
  }
  trackDeletes(core.deleted, change);
  const moved = change.ops.some((op) => op.type !== "update");
  if (core.kind !== "sequence" && core.ready && moved) staleAfterMove(env, core, change, requestReshape);
  else if (core.kind === "sequence" && change.source === "stream" && moved) requestReshape("soon");
  const onDataChange = env.live.current.options.onDataChange;
  if (onDataChange) isolate("onDataChange", () => onDataChange(next, change));
}

function warnDroppedEdit<TData>(prev: Rows<TData>, change: DataChange<TData>, getRowId: (row: TData, index: number) => string, warn: (kind: string, message: string) => void) {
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
