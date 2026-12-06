"use client";

import { toast } from "sonner";
import { benchStore, commitResults, mountStage } from "./bench-store";
import { GRID_LABELS } from "./driver";
import { formatMs, totalsOf } from "./frame-stats";
import { runTasks, type Progress, type ResultEntry, type Task } from "./runner";
import { KINDS } from "./steps";

export const RESULTS_ID = "benchmark-results";

let controller: AbortController | null = null;
let toastCount = 0;

export function stopRun(): void {
  controller?.abort();
}

function progressText(progress: Progress): { title: string; description: string } {
  const { task, index, total, last } = progress;
  const kind = KINDS.find((info) => info.id === task.kind)?.label ?? task.kind;
  const where = `${GRID_LABELS[task.grid]} · ${kind} · ${task.rows.toLocaleString("en-US")} rows`;
  const lastLine = last?.outcome.status === "done" ? ` · Last: ${last.stepName}, ${last.outcome.metrics.fps.toFixed(0)} fps, ${formatMs(last.outcome.metrics.maxFrameMs)} slowest frame` : "";
  return { title: `${task.step.name} · ${index + 1}/${total}`, description: `${where}${lastLine}` };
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
    action: totals ? { label: "Details", onClick: showResultsTable } : undefined,
  });
}

/** Runs the tasks with one progress toast and a Stop action, then writes the results and offers the table. */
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
  try {
    results = await runTasks(tasks, {
      signal: run.signal,
      mountStage: (spec) => mountStage(spec, run.signal),
      onProgress(progress) {
        const { title, description } = progressText(progress);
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
      },
    });
  } finally {
    document.removeEventListener("visibilitychange", onVisibility);
    controller = null;
    commitResults(results);
    benchStore.setState({ running: false });
  }
  summarize(results, tasks.length, run.signal.aborted, toastId);
}
