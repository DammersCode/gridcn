import { summarizeFrames, type StepMetrics } from "./frame-stats";

export function nextFrame(): Promise<number> {
  return new Promise((resolve) => requestAnimationFrame(resolve));
}

export async function pause(signal: AbortSignal, frames: number): Promise<void> {
  for (let i = 0; i < frames && !signal.aborted; i++) await nextFrame();
}

/** Calls `onFrame` once per frame for `durationMs`; `onFrame` returning `true` ends early. */
export async function animate(signal: AbortSignal, durationMs: number, onFrame: (progress: number, frame: number) => boolean | void): Promise<void> {
  const start = performance.now();
  let frame = 0;
  while (!signal.aborted) {
    const progress = Math.min((performance.now() - start) / durationMs, 1);
    if (onFrame(progress, frame++) === true || progress >= 1) break;
    await nextFrame();
  }
}

/** Runs `update` and awaits it, then waits two frames: the second frame callback runs after the update painted. */
export type Measure = (update: () => void | Promise<void>) => Promise<void>;

/** Starts a new result row: the frames and updates from here on count for the phase `name`. */
export type StartPhase = (name: string) => void;

/** What a step gets besides the driver: `measure` times one update, `phase` starts a result row, `recordHeap` keeps the heap size for the row. */
export type StepTools = { measure: Measure; phase: StartPhase; recordHeap: () => void };

/** The metrics of one result row; a step without phases has one, named "". */
export type PhaseMetrics = { name: string; metrics: StepMetrics };

type Segment = { name: string; frameTimes: number[]; updateTimes: number[]; longTaskMs: number; heapMb: number | null; writesAtStart: number; writes: number | null };

/** Chromium's `performance.memory`, in MB; `null` elsewhere. Chrome rounds it and refreshes it rarely unless it runs with `--enable-precise-memory-info`. */
export function readHeapMb(): number | null {
  const memory: unknown = Reflect.get(performance, "memory");
  const used: unknown = typeof memory === "object" && memory !== null ? Reflect.get(memory, "usedJSHeapSize") : undefined;
  return typeof used === "number" ? used / 2 ** 20 : null;
}

function summarize(segment: Segment): StepMetrics {
  return { ...summarizeFrames(segment.frameTimes, segment.updateTimes, segment.longTaskMs), heapMb: segment.heapMb, gridWrites: segment.writes };
}

/** How often `measureStep` reports the running step, from a timer task outside the sampled frame callbacks. */
export const LIVE_INTERVAL_MS = 500;

/**
 * Samples every frame gap with requestAnimationFrame while `run` drives the grid, and long tasks where the browser reports them.
 * Each `phase` call starts a new result row; the frames before the first named phase are setup and drop.
 * `onLive` gets the metrics so far of the running phase every {@link LIVE_INTERVAL_MS} and once at the end.
 * `countWrites` reads a running count of grid store writes, so each row shows the writes of its phase.
 */
export async function measureStep(run: (tools: StepTools) => Promise<void>, signal: AbortSignal, onLive?: (metrics: StepMetrics) => void, countWrites?: () => number): Promise<PhaseMetrics[]> {
  const segments: Segment[] = [];
  const open = (name: string): Segment => ({ name, frameTimes: [], updateTimes: [], longTaskMs: 0, heapMb: null, writesAtStart: countWrites?.() ?? 0, writes: null });
  const close = (segment: Segment): Segment => ({ ...segment, writes: countWrites ? countWrites() - segment.writesAtStart : null });
  let current = open("");
  let sampling = true;

  let observer: PerformanceObserver | undefined;
  if (typeof PerformanceObserver !== "undefined" && PerformanceObserver.supportedEntryTypes?.includes("longtask")) {
    observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) current.longTaskMs += entry.duration;
    });
    observer.observe({ type: "longtask" });
  }

  let last = await nextFrame();
  const sampler = (async () => {
    while (sampling) {
      const now = await nextFrame();
      current.frameTimes.push(now - last);
      last = now;
    }
  })();

  const measure: Measure = async (update) => {
    const start = performance.now();
    await update();
    await nextFrame();
    await nextFrame();
    current.updateTimes.push(performance.now() - start);
  };
  const phase: StartPhase = (name) => {
    if (current.name !== "") segments.push(close(current));
    current = open(name);
  };
  const recordHeap = () => {
    current.heapMb = readHeapMb();
  };

  const live = onLive && setInterval(() => onLive(summarize(current)), LIVE_INTERVAL_MS);
  try {
    await run({ measure, phase, recordHeap });
    await pause(signal, 2);
  } finally {
    sampling = false;
    clearInterval(live);
    await sampler;
    observer?.disconnect();
  }
  segments.push(close(current));
  const phases = segments.map((segment) => ({ name: segment.name, metrics: summarize(segment) }));
  const lastPhase = phases.at(-1);
  if (!signal.aborted && lastPhase) onLive?.(lastPhase.metrics);
  return phases;
}

/** Deterministic, so two runs jump to the same places. */
export function createRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}
