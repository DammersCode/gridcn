/** A frame longer than this counts as a jank: the eye sees a stall. */
export const LONG_FRAME_MS = 50;

export type StepMetrics = {
  durationMs: number;
  frames: number;
  fps: number;
  /** The slowest frame of the reported pass: the pass with the lowest slowest frame, see {@link bestOfPasses}. */
  maxFrameMs: number;
  /** The slowest frame of every pass of the step, so a one-off stall stays visible. */
  worstFrameMs: number;
  /** The passes the step ran, from 1 to {@link MAX_PASSES}. */
  passes: number;
  medianFrameMs: number;
  /** 99 percent of the frames were at least this fast. */
  p99FrameMs: number;
  /** Frames over {@link LONG_FRAME_MS}. */
  janks: number;
  /** Main-thread time in long tasks; 0 in a browser without the `longtask` entry type. */
  longTaskMs: number;
  /** The slowest update from the call to its paint, or `null` for a step that only scrolls. */
  maxUpdateMs: number | null;
  /** The JS heap in MB at the point the step recorded it, or `null`; see `readHeapMb`. */
  heapMb: number | null;
  /** Grid store writes during the step, the proof that it made the grid work; `null` when not counted. */
  gridWrites: number | null;
};

export type RunTotals = {
  fps: number;
  maxFrameMs: number;
  janks: number;
  longTaskMs: number;
  durationMs: number;
};

export type FpsTone = "good" | "warn" | "bad";

/** The nearest-rank percentile `p` (0 to 1) of the values; 0 for no values. Under 100 values, P99 is the largest. */
export function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = values.toSorted((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(sorted.length * p) - 1)] ?? 0;
}

function maxOf(values: readonly number[]): number {
  let max = 0;
  for (const value of values) if (value > max) max = value;
  return max;
}

/** Folds the frame gaps that requestAnimationFrame measured during one step into its metrics. */
export function summarizeFrames(frameTimes: readonly number[], updateTimes: readonly number[], longTaskMs: number): StepMetrics {
  const durationMs = frameTimes.reduce((sum, ms) => sum + ms, 0);
  return {
    durationMs,
    frames: frameTimes.length,
    fps: durationMs > 0 ? (frameTimes.length * 1000) / durationMs : 0,
    maxFrameMs: maxOf(frameTimes),
    worstFrameMs: maxOf(frameTimes),
    passes: 1,
    medianFrameMs: percentile(frameTimes, 0.5),
    p99FrameMs: percentile(frameTimes, 0.99),
    janks: frameTimes.filter((ms) => ms > LONG_FRAME_MS).length,
    longTaskMs,
    maxUpdateMs: updateTimes.length > 0 ? maxOf(updateTimes) : null,
    heapMb: null,
    gridWrites: null,
  };
}

/** The most passes a step runs while each pass has a dropped frame. */
export const MAX_PASSES = 5;

/** A pass without a frame over 1.5 times its median gap dropped no frame, so another pass cannot lower its slowest frame. */
export function isSteadyPass(metrics: StepMetrics): boolean {
  return metrics.frames === 0 || metrics.maxFrameMs < 1.5 * metrics.medianFrameMs;
}

/**
 * The pass with the lowest slowest frame, carrying the worst frame and the count of all passes.
 * A stall that repeats in every pass stays in the result; a one-off stall shows as the worst frame.
 */
export function bestOfPasses(passes: readonly StepMetrics[]): StepMetrics | null {
  let best: StepMetrics | null = null;
  let worstFrameMs = 0;
  for (const pass of passes) {
    if (!best || pass.maxFrameMs < best.maxFrameMs) best = pass;
    worstFrameMs = Math.max(worstFrameMs, pass.worstFrameMs);
  }
  return best && { ...best, worstFrameMs, passes: passes.length };
}

/** Frame-weighted fps over all steps, the slowest frame of any step, and summed janks; `null` for no steps. */
export function totalsOf(results: readonly StepMetrics[]): RunTotals | null {
  if (results.length === 0) return null;
  let frames = 0;
  let durationMs = 0;
  let janks = 0;
  let longTaskMs = 0;
  let maxFrameMs = 0;
  for (const result of results) {
    frames += result.frames;
    durationMs += result.durationMs;
    janks += result.janks;
    longTaskMs += result.longTaskMs;
    if (result.maxFrameMs > maxFrameMs) maxFrameMs = result.maxFrameMs;
  }
  return { fps: durationMs > 0 ? (frames * 1000) / durationMs : 0, maxFrameMs, janks, longTaskMs, durationMs };
}

export function fpsTone(fps: number): FpsTone {
  if (fps >= 55) return "good";
  if (fps >= 30) return "warn";
  return "bad";
}

/** The web.dev INP bands for an update from the input to its paint: good up to 200 ms, poor over 500 ms. */
export function updateTone(ms: number): FpsTone {
  if (ms <= 200) return "good";
  if (ms <= 500) return "warn";
  return "bad";
}

/** The change from `previous` to `current` in percent of `previous`; `null` without a usable previous value. */
export function percentChange(current: number, previous: number | undefined): number | null {
  if (previous === undefined || previous <= 0) return null;
  return ((current - previous) / previous) * 100;
}

/** A heap size the browser rounds, so it reads as approximate; "-" without one. */
export function formatHeap(mb: number | null): string {
  return mb === null ? "-" : `~${mb.toFixed(0)} MB`;
}

export function formatMs(ms: number): string {
  return `${ms.toFixed(ms < 10 ? 1 : 0)} ms`;
}
