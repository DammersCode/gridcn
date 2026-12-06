import { DEV_MODE_WARNING, type BenchmarkEnvironment } from "./environment";
import { formatHeap, formatMs, totalsOf, type StepMetrics } from "./frame-stats";
import type { ResultEntry, StepOutcome } from "./runner";

export const MACHINE_NOTE = "The numbers depend on your machine, your browser, and what else runs on it. Compare runs on the same machine only.";

export function outcomeText(outcome: StepOutcome): string {
  switch (outcome.status) {
    case "done":
      return "done";
    case "unsupported":
      return outcome.missing.length > 0 ? `not supported (${outcome.missing.join(", ")})` : "not supported";
    case "skipped":
      return `skipped (${outcome.reason})`;
    case "error":
      return `error: ${outcome.message}`;
  }
}

function metricCells(metrics: StepMetrics): string[] {
  return [
    metrics.fps.toFixed(0),
    formatMs(metrics.maxFrameMs),
    formatMs(metrics.worstFrameMs),
    String(metrics.passes),
    formatMs(metrics.p99FrameMs),
    formatMs(metrics.worstP99FrameMs),
    String(metrics.janks),
    String(metrics.worstJanks),
    metrics.maxUpdateMs === null ? "-" : formatMs(metrics.maxUpdateMs),
    metrics.gridWork === null ? "-" : String(metrics.gridWork),
    formatHeap(metrics.heapMb),
  ];
}

/** How far a running run got: the steps it finished out of all its steps. */
export type RunProgress = { done: number; total: number };

/**
 * The results as a markdown table with a totals row, the environment line, and the warnings.
 * During a run, `progress` marks the table as partial. With no finished step, the copy is one line.
 */
export function resultsToMarkdown(results: readonly ResultEntry[], env: BenchmarkEnvironment | null, progress?: RunProgress): string {
  if (progress && results.length === 0) return `_Run in progress: 0 of ${progress.total} steps finished, nothing to copy yet._`;
  const lines = [
    ...(progress ? [`_Run in progress: ${progress.done} of ${progress.total} steps finished._`, ""] : []),
    "| Step | Rows | FPS | Slowest frame | Worst frame | Passes | P99 frame | Worst P99 | Janks | Worst janks | Update | Grid work | Heap |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
  ];
  for (const entry of results) {
    const head = [entry.stepName, entry.rows.toLocaleString("en-US")];
    const cells = entry.outcome.status === "done" ? metricCells(entry.outcome.metrics) : [outcomeText(entry.outcome), "", "", "", "", "", "", "", "", "", ""];
    lines.push(`| ${[...head, ...cells].join(" | ")} |`);
  }
  const totals = totalsOf(results.flatMap((entry) => (entry.outcome.status === "done" ? [entry.outcome.metrics] : [])));
  if (totals) lines.push(`| **Total** | | ${totals.fps.toFixed(0)} | ${formatMs(totals.maxFrameMs)} | ${formatMs(totals.worstFrameMs)} | | | | ${totals.janks} | ${totals.worstJanks} | | | |`);
  lines.push("");
  if (env?.isDev) lines.push(`> **Development build: not comparable.** ${DEV_MODE_WARNING}`, "");
  const machine = env
    ? [`${env.mode} build`, env.commit ? `commit ${env.commit}` : null, env.browser, env.hardwareConcurrency ? `${env.hardwareConcurrency} cores` : null, env.devicePixelRatio ? `${Number(env.devicePixelRatio.toFixed(2))}x pixel ratio` : null, env.refreshHz ? `${env.refreshHz} Hz display` : null]
        .filter((part) => part !== null)
        .join(", ")
    : "unknown environment";
  lines.push(`_${machine}_`, "", `_${MACHINE_NOTE}_`);
  return lines.join("\n");
}
