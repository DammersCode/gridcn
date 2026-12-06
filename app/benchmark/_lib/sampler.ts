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

/** Runs `update`, then waits two frames: the second frame callback runs after the update painted. */
export type Measure = (update: () => void) => Promise<void>;

/** How often `measureStep` reports the running step, from a timer task outside the sampled frame callbacks. */
export const LIVE_INTERVAL_MS = 500;

/**
 * Samples every frame gap with requestAnimationFrame while `run` drives the grid, and long tasks where the browser reports them.
 * `onLive` gets the metrics so far every {@link LIVE_INTERVAL_MS} and once at the end.
 */
export async function measureStep(run: (measure: Measure) => Promise<void>, signal: AbortSignal, onLive?: (metrics: StepMetrics) => void): Promise<StepMetrics> {
  const frameTimes: number[] = [];
  const updateTimes: number[] = [];
  let longTaskMs = 0;
  let sampling = true;

  let observer: PerformanceObserver | undefined;
  if (typeof PerformanceObserver !== "undefined" && PerformanceObserver.supportedEntryTypes?.includes("longtask")) {
    observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) longTaskMs += entry.duration;
    });
    observer.observe({ type: "longtask" });
  }

  let last = await nextFrame();
  const sampler = (async () => {
    while (sampling) {
      const now = await nextFrame();
      frameTimes.push(now - last);
      last = now;
    }
  })();

  const measure: Measure = async (update) => {
    const start = performance.now();
    update();
    await nextFrame();
    await nextFrame();
    updateTimes.push(performance.now() - start);
  };

  const live = onLive && setInterval(() => onLive(summarizeFrames(frameTimes, updateTimes, longTaskMs)), LIVE_INTERVAL_MS);
  try {
    await run(measure);
    await pause(signal, 2);
  } finally {
    sampling = false;
    clearInterval(live);
    await sampler;
    observer?.disconnect();
  }
  const metrics = summarizeFrames(frameTimes, updateTimes, longTaskMs);
  if (!signal.aborted) onLive?.(metrics);
  return metrics;
}

/** Deterministic, so two runs jump to the same places. */
export function createRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}
