import { createStore } from "zustand/vanilla";
import type { GridDriver } from "./driver";
import type { StepMetrics } from "./frame-stats";
import { stageKey, type ResultEntry, type StageSpec } from "./runner";

export type BenchState = {
  running: boolean;
  stage: StageSpec;
  /** Written once when a run or a rerun ends, so nothing outside the grid renders while frames are sampled. */
  results: readonly ResultEntry[];
  /** The metrics each result key had before its latest run, for the comparison column. */
  previous: Readonly<Record<string, StepMetrics>>;
};

export const benchStore = createStore<BenchState>(() => ({
  running: false,
  stage: { grid: "gridcn", kind: "flat", rows: 10_000 },
  results: [],
  previous: {},
}));

type Waiter = { key: string; resolve: (driver: GridDriver) => void };
let mountedDriver: { key: string; driver: GridDriver } | null = null;
let waiter: Waiter | null = null;

/** Called by a stage once its grid can scroll; `null` on unmount. */
export function registerDriver(spec: StageSpec, driver: GridDriver | null): void {
  const key = stageKey(spec);
  if (!driver) {
    if (mountedDriver?.key === key) mountedDriver = null;
    return;
  }
  mountedDriver = { key, driver };
  if (waiter?.key === key) {
    waiter.resolve(driver);
    waiter = null;
  }
}

const MOUNT_TIMEOUT_MS = 60_000;

/** Switches the stage to `spec` and resolves with its driver; rejects when the grid does not mount in time or the run stops. */
export function mountStage(spec: StageSpec, signal: AbortSignal): Promise<GridDriver> {
  const key = stageKey(spec);
  if (mountedDriver?.key === key) return Promise.resolve(mountedDriver.driver);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => fail(new Error("the grid did not mount in time")), MOUNT_TIMEOUT_MS);
    const onAbort = () => fail(new Error("stopped"));
    function fail(error: Error) {
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
      if (waiter?.key === key) waiter = null;
      reject(error);
    }
    signal.addEventListener("abort", onAbort, { once: true });
    waiter = {
      key,
      resolve: (driver) => {
        clearTimeout(timer);
        signal.removeEventListener("abort", onAbort);
        resolve(driver);
      },
    };
    benchStore.setState({ stage: spec });
  });
}

/** Merges finished results in place of earlier ones with the same key and keeps the earlier metrics for comparison. */
export function commitResults(next: readonly ResultEntry[]): void {
  const { results, previous } = benchStore.getState();
  const byKey = new Map(results.map((entry) => [entry.key, entry]));
  const nextPrevious: Record<string, StepMetrics> = { ...previous };
  for (const entry of next) {
    const old = byKey.get(entry.key);
    if (old?.outcome.status === "done") nextPrevious[entry.key] = old.outcome.metrics;
    byKey.set(entry.key, entry);
  }
  benchStore.setState({ results: [...byKey.values()], previous: nextPrevious });
}
