"use client";

import { toast } from "sonner";
import { benchStore, commitResults, mountStage } from "./bench-store";
import { formatMs, totalsOf, type StepMetrics } from "./frame-stats";
import { nextFrame, pause } from "./sampler";
import { runTasks, type Progress, type ResultEntry, type Task } from "./runner";
import { KINDS } from "./steps";

export const RESULTS_ID = "benchmark-results";

let controller: AbortController | null = null;
let toastCount = 0;

export function stopRun(): void {
  controller?.abort();
}

function metricsText(metrics: StepMetrics): string {
  return `${metrics.fps.toFixed(0)} fps, ${formatMs(metrics.maxFrameMs)} slowest frame`;
}

/** The running step's metrics once the sampler reported them, else the last finished step's. */
function progressText(progress: Progress, live: StepMetrics | null): { title: string; description: string } {
  const { task, index, total, last } = progress;
  const kind = KINDS.find((info) => info.id === task.kind)?.label ?? task.kind;
  const where = `${kind} · ${task.rows.toLocaleString("en-US")} rows`;
  let figures = " · Now: measuring";
  if (live) figures = ` · Now: ${metricsText(live)}`;
  else if (last?.outcome.status === "done") figures = ` · Last: ${last.stepName}, ${metricsText(last.outcome.metrics)}`;
  return { title: `${task.step.name} · ${index + 1}/${total}`, description: `${where}${figures}` };
}

function showResultsTable(): void {
  document.getElementById(RESULTS_ID)?.scrollIntoView({ behavior: "smooth", block: "start" });
}

function summarize(results: readonly ResultEntry[], total: number, stopped: boolean, toastId: string): void {
  const done = results.flatMap((entry) => (entry.outcome.status === "done" ? [entry.outcome.metrics] : []));
  const totals = totalsOf(done);
  const title = stopped ? `Benchmark stopped · ${done.length}/${total}` : "Benchmark finished";
  toast(title, {
    id: toastId,
    description: totals ? `${totals.fps.toFixed(0)} fps · ${formatMs(totals.maxFrameMs)} slowest frame · ${totals.janks} janks` : "No step finished.",
    duration: Number.POSITIVE_INFINITY,
    closeButton: true,
    // Sonner merges an update into the toast, so the Stop action must be cleared.
    action: undefined,
  });
}

/** Runs the tasks with one progress toast and a Stop action, then writes the results and scrolls to the table. */
export async function startRun(tasks: readonly Task[]): Promise<void> {
  if (controller || tasks.length === 0) return;
  const run = new AbortController();
  controller = run;
  // Sonner ignores updates to a dismissed toast, so each run gets its own id.
  const toastId = `benchmark-${++toastCount}`;
  // A hidden tab pauses requestAnimationFrame, which would stall the run and skew its frames.
  const onVisibility = () => {
    if (document.hidden) run.abort();
  };
  document.addEventListener("visibilitychange", onVisibility);
  benchStore.setState({ running: true });
  let results: ResultEntry[] = [];
  let current: Progress | null = null;
  const showProgress = (progress: Progress, live: StepMetrics | null) => {
    const { title, description } = progressText(progress, live);
    toast.loading(title, {
      id: toastId,
      description,
      duration: Number.POSITIVE_INFINITY,
      action: {
        label: "Stop",
        onClick: (event) => {
          // The summary replaces this toast; a dismissed toast would ignore it.
          event.preventDefault();
          stopRun();
        },
      },
    });
  };
  try {
    // The settings hide when the run starts; two frames let that layout land before the grid mounts and measures.
    await pause(run.signal, 2);
    results = await runTasks(tasks, {
      signal: run.signal,
      mountStage: (spec) => mountStage(spec, run.signal),
      onProgress(progress) {
        current = progress;
        showProgress(progress, null);
      },
      onLive(metrics) {
        if (current) showProgress(current, metrics);
      },
    });
  } finally {
    document.removeEventListener("visibilitychange", onVisibility);
    controller = null;
    commitResults(results);
    benchStore.setState({ running: false });
  }
  summarize(results, tasks.length, run.signal.aborted, toastId);
  // Two frames let the results table render before the page scrolls to it.
  await nextFrame();
  await nextFrame();
  if (results.length > 0) showResultsTable();
}
