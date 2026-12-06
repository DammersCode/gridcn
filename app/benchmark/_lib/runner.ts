import { missingCapabilities, type BenchmarkGridId, type BenchmarkKind, type Capability, type GridDriver } from "./driver";
import type { StepMetrics } from "./frame-stats";
import { measureStep, pause } from "./sampler";
import { KINDS, SETTLE_FRAMES, stepsOfKind, warmUp, type BenchmarkStep, type RowCount } from "./steps";

export const GRID_ORDER: readonly BenchmarkGridId[] = ["gridcn", "mui-x", "react-data-grid"];

/** The table kinds each grid can render; the other grids join on the flat table only. */
export const GRID_KINDS: Record<BenchmarkGridId, readonly BenchmarkKind[]> = {
  gridcn: KINDS.map((kind) => kind.id),
  "mui-x": ["flat"],
  "react-data-grid": ["flat"],
};

export type StageSpec = { grid: BenchmarkGridId; kind: BenchmarkKind; rows: RowCount };

export type StepOutcome =
  | { status: "done"; metrics: StepMetrics }
  | { status: "unsupported"; missing: readonly Capability[] }
  | { status: "skipped"; reason: string }
  | { status: "error"; message: string };

export type ResultEntry = StageSpec & { key: string; stepId: string; stepName: string; outcome: StepOutcome };

export type Task = StageSpec & { step: BenchmarkStep };

export type Progress = { task: Task; index: number; total: number; last: ResultEntry | null };

export function stageKey(spec: StageSpec): string {
  return `${spec.grid}|${spec.kind}|${spec.rows}`;
}

export function resultKey(spec: StageSpec, stepId: string): string {
  return `${stageKey(spec)}|${stepId}`;
}

/** Every step of every picked kind, row count, and grid, in run order: row count, then kind, then grid. */
export function planTasks(pick: { grids: readonly BenchmarkGridId[]; kinds: readonly BenchmarkKind[]; rowCounts: readonly RowCount[] }): Task[] {
  const tasks: Task[] = [];
  for (const rows of pick.rowCounts) {
    for (const kind of KINDS.filter((info) => pick.kinds.includes(info.id))) {
      for (const grid of GRID_ORDER.filter((id) => pick.grids.includes(id))) {
        for (const step of stepsOfKind(kind.id)) tasks.push({ grid, kind: kind.id, rows, step });
      }
    }
  }
  return tasks;
}

/** The outcome a task gets without running: the grid lacks the table kind, or the row count passes the kind's cap. */
export function precheck(task: Task): StepOutcome | null {
  if (!GRID_KINDS[task.grid].includes(task.kind)) return { status: "unsupported", missing: [] };
  const cap = KINDS.find((kind) => kind.id === task.kind)?.maxRows ?? Number.POSITIVE_INFINITY;
  if (task.rows > cap) return { status: "skipped", reason: `up to ${cap.toLocaleString("en-US")} rows` };
  return null;
}

export type RunnerDeps = {
  signal: AbortSignal;
  /** Mounts the grid of `spec` and resolves with its driver once its scroll element exists. */
  mountStage(spec: StageSpec): Promise<GridDriver>;
  onProgress(progress: Progress): void;
};

/** Runs each task alone: reset, settle, sample, reset. A stop ends the run and keeps the finished results. */
export async function runTasks(tasks: readonly Task[], deps: RunnerDeps): Promise<ResultEntry[]> {
  const { signal } = deps;
  const results: ResultEntry[] = [];
  let driver: GridDriver | null = null;
  let mounted = "";
  const failedStages = new Map<string, string>();
  for (const [index, task] of tasks.entries()) {
    if (signal.aborted) break;
    const entry = (outcome: StepOutcome): ResultEntry => ({
      grid: task.grid,
      kind: task.kind,
      rows: task.rows,
      key: resultKey(task, task.step.id),
      stepId: task.step.id,
      stepName: task.step.name,
      outcome,
    });
    const mountError = failedStages.get(stageKey(task));
    const early = precheck(task) ?? (mountError === undefined ? null : { status: "error" as const, message: mountError });
    if (early) {
      results.push(entry(early));
      continue;
    }
    deps.onProgress({ task, index, total: tasks.length, last: results.findLast((result) => result.outcome.status === "done") ?? null });
    try {
      if (!driver || mounted !== stageKey(task)) {
        driver = null;
        try {
          driver = await deps.mountStage(task);
        } catch (error) {
          // One mount failure fails the stage's other steps at once instead of waiting out each timeout.
          failedStages.set(stageKey(task), error instanceof Error ? error.message : String(error));
          throw error;
        }
        mounted = stageKey(task);
        driver.reset();
        await warmUp({ driver, signal });
      }
      const missing = missingCapabilities(driver, task.step.needs);
      if (missing.length > 0) {
        results.push(entry({ status: "unsupported", missing }));
        continue;
      }
      const active = driver;
      active.reset();
      await pause(signal, SETTLE_FRAMES);
      try {
        const metrics = await measureStep((measure) => task.step.run({ driver: active, signal, measure }), signal);
        if (!signal.aborted) results.push(entry({ status: "done", metrics }));
      } finally {
        active.reset();
      }
    } catch (error) {
      if (!signal.aborted) results.push(entry({ status: "error", message: error instanceof Error ? error.message : String(error) }));
    }
  }
  return results;
}
