import { missingCapabilities, type BenchmarkKind, type Capability, type GridDriver } from "./driver";
import { bestOfPasses, isSteadyPass, MAX_PASSES, type StepMetrics } from "./frame-stats";
import type { PhaseMetrics } from "./sampler";
import { measureStep, pause } from "./sampler";
import { KINDS, SETTLE_FRAMES, stepsOfKind, warmUp, type BenchmarkStep, type RowCount } from "./steps";

export type StageSpec = { kind: BenchmarkKind; rows: RowCount };

export type StepOutcome =
  | { status: "done"; metrics: StepMetrics }
  | { status: "unsupported"; missing: readonly Capability[] }
  | { status: "skipped"; reason: string }
  | { status: "error"; message: string };

export type ResultEntry = StageSpec & { key: string; stepId: string; stepName: string; outcome: StepOutcome };

export type Task = StageSpec & { step: BenchmarkStep };

/** The step that starts now: `index` steps finished before it, with the result rows `results`. */
export type Progress = { task: Task; index: number; total: number; last: ResultEntry | null; results: readonly ResultEntry[] };

export function stageKey(spec: StageSpec): string {
  return `${spec.kind}|${spec.rows}`;
}

export function resultKey(spec: StageSpec, stepId: string, phase = ""): string {
  return `${stageKey(spec)}|${stepId}${phase ? `#${phase}` : ""}`;
}

/** One result row per phase: the pass with the lowest slowest frame of that phase, see {@link bestOfPasses}. */
export function bestPhases(passes: readonly (readonly PhaseMetrics[])[]): PhaseMetrics[] {
  const names = passes[0]?.map((phase) => phase.name) ?? [];
  return names.flatMap((name, index) => {
    const metrics = bestOfPasses(
      passes.flatMap((pass) => {
        const phase = pass[index];
        return phase?.name === name ? [phase.metrics] : [];
      }),
    );
    return metrics ? [{ name, metrics }] : [];
  });
}

/** A pass where every phase dropped no frame. */
export function isSteadyRun(pass: readonly PhaseMetrics[]): boolean {
  return pass.every((phase) => isSteadyPass(phase.metrics));
}

/** The error of a step whose passes made the grid do no work: it measured an idle grid. */
export function idleStepError(passes: readonly (readonly PhaseMetrics[])[]): string | null {
  const work = passes.flatMap((pass) => pass.map((phase) => phase.metrics.gridWork ?? 1));
  return work.length > 0 && work.every((count) => count === 0) ? "the step made the grid do no work" : null;
}

/** Every step of every picked kind and row count, in run order: row count, then kind. */
export function planTasks(pick: { kinds: readonly BenchmarkKind[]; rowCounts: readonly RowCount[] }): Task[] {
  const tasks: Task[] = [];
  for (const rows of pick.rowCounts) {
    for (const kind of KINDS.filter((info) => pick.kinds.includes(info.id))) {
      for (const step of stepsOfKind(kind.id)) tasks.push({ kind: kind.id, rows, step });
    }
  }
  return tasks;
}

/** The outcome a task gets without running: the row count passes the kind's cap. */
export function precheck(task: Task): StepOutcome | null {
  const cap = KINDS.find((kind) => kind.id === task.kind)?.maxRows ?? Number.POSITIVE_INFINITY;
  if (task.rows > cap) return { status: "skipped", reason: `up to ${cap.toLocaleString("en-US")} rows` };
  return null;
}

export type RunnerDeps = {
  signal: AbortSignal;
  /** Mounts the grid of `spec` and resolves with its driver once its scroll element exists. */
  mountStage(spec: StageSpec): Promise<GridDriver>;
  onProgress(progress: Progress): void;
  /** The metrics so far of the running step, at the sampler's live interval and once when the step ends. */
  onLive?(metrics: StepMetrics): void;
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
    const entry = (outcome: StepOutcome, phase = ""): ResultEntry => ({
      kind: task.kind,
      rows: task.rows,
      key: resultKey(task, task.step.id, phase),
      stepId: task.step.id,
      stepName: phase ? `${task.step.name}: ${phase}` : task.step.name,
      outcome,
    });
    const mountError = failedStages.get(stageKey(task));
    const early = precheck(task) ?? (mountError === undefined ? null : { status: "error" as const, message: mountError });
    if (early) {
      results.push(entry(early));
      continue;
    }
    deps.onProgress({ task, index, total: tasks.length, last: results.findLast((result) => result.outcome.status === "done") ?? null, results: results.slice() });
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
      const passes: PhaseMetrics[][] = [];
      const runPass = async (onLive?: RunnerDeps["onLive"]): Promise<PhaseMetrics[]> => {
        active.reset();
        await pause(signal, SETTLE_FRAMES);
        try {
          return await measureStep((tools) => task.step.run({ ...tools, driver: active, signal }), signal, onLive, () => active.gridWork());
        } finally {
          active.reset();
        }
      };
      // The first run of a step pays for JIT and cold caches, so one unmeasured pass goes first.
      if (!signal.aborted) await runPass();
      // A dropped frame doubles the slowest frame, so a pass with one runs again and the lowest slowest frame counts.
      while (!signal.aborted && passes.length < MAX_PASSES && !passes.some(isSteadyRun)) passes.push(await runPass(deps.onLive));
      if (signal.aborted) continue;
      const idle = task.step.readsOnly ? null : idleStepError(passes);
      if (idle) results.push(entry({ status: "error", message: idle }));
      else for (const phase of bestPhases(passes)) results.push(entry({ status: "done", metrics: phase.metrics }, phase.name));
    } catch (error) {
      if (!signal.aborted) results.push(entry({ status: "error", message: error instanceof Error ? error.message : String(error) }));
    }
  }
  return results;
}
