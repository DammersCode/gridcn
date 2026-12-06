import { createStore } from "zustand/vanilla";
import type { GridDriver } from "./driver";
import type { StepMetrics } from "./frame-stats";
import { resultKey, stageKey, type ResultEntry, type StageSpec } from "./runner";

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
  stage: { kind: "flat", rows: 10_000 },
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

/**
 * Merges finished results in place of the earlier rows of the same steps and keeps the earlier metrics for comparison.
 * A rerun replaces every row of its step, so a phase row or an error row of the run before cannot stay behind.
 */
export function mergeResults(results: readonly ResultEntry[], previous: Readonly<Record<string, StepMetrics>>, next: readonly ResultEntry[]): Pick<BenchState, "results" | "previous"> {
  const stepOf = (entry: ResultEntry) => resultKey(entry, entry.stepId);
  const fresh = Map.groupBy(next, stepOf);
  const nextPrevious: Record<string, StepMetrics> = { ...previous };
  const merged: ResultEntry[] = [];
  for (const entry of results) {
    const step = stepOf(entry);
    const rows = fresh.get(step);
    if (!rows) {
      merged.push(entry);
      continue;
    }
    if (entry.outcome.status === "done") nextPrevious[entry.key] = entry.outcome.metrics;
    // The new rows take the place of the step's first old row.
    if (!merged.some((kept) => stepOf(kept) === step)) merged.push(...rows);
  }
  const placed = new Set(merged.map(stepOf));
  merged.push(...next.filter((entry) => !placed.has(stepOf(entry))));
  return { results: merged, previous: nextPrevious };
}

export function commitResults(next: readonly ResultEntry[]): void {
  const { results, previous } = benchStore.getState();
  benchStore.setState(mergeResults(results, previous, next));
}
