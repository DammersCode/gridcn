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

/** Samples every frame gap with requestAnimationFrame while `run` drives the grid, and long tasks where the browser reports them. */
export async function measureStep(run: (measure: Measure) => Promise<void>, signal: AbortSignal): Promise<StepMetrics> {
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

  try {
    await run(measure);
    await pause(signal, 2);
  } finally {
    sampling = false;
    await sampler;
    observer?.disconnect();
  }
  return summarizeFrames(frameTimes, updateTimes, longTaskMs);
}

/** Deterministic, so two runs jump to the same places. */
export function createRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}
