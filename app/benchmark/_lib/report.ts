import { DEV_MODE_WARNING, type BenchmarkEnvironment } from "./environment";
import { GRID_CAVEATS, GRID_LABELS } from "./driver";
import { formatMs, totalsOf, type StepMetrics } from "./frame-stats";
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
    formatMs(metrics.p99FrameMs),
    String(metrics.janks),
    metrics.maxUpdateMs === null ? "-" : formatMs(metrics.maxUpdateMs),
  ];
}

/** The results as a markdown table with a totals row per grid, the environment line, and the warnings. */
export function resultsToMarkdown(results: readonly ResultEntry[], env: BenchmarkEnvironment | null): string {
  const lines = ["| Step | Grid | Rows | FPS | Slowest frame | P99 frame | Janks | Update |", "| --- | --- | --- | --- | --- | --- | --- | --- |"];
  for (const entry of results) {
    const head = [entry.stepName, GRID_LABELS[entry.grid], entry.rows.toLocaleString("en-US")];
    const cells = entry.outcome.status === "done" ? metricCells(entry.outcome.metrics) : [outcomeText(entry.outcome), "", "", "", ""];
    lines.push(`| ${[...head, ...cells].join(" | ")} |`);
  }
  for (const grid of new Set(results.map((entry) => entry.grid))) {
    const totals = totalsOf(results.flatMap((entry) => (entry.grid === grid && entry.outcome.status === "done" ? [entry.outcome.metrics] : [])));
    if (totals) lines.push(`| **Total** | ${GRID_LABELS[grid]} | | ${totals.fps.toFixed(0)} | ${formatMs(totals.maxFrameMs)} | | ${totals.janks} | |`);
  }
  lines.push("");
  if (env?.isDev) lines.push(`> **Development build: not comparable.** ${DEV_MODE_WARNING}`, "");
  const machine = env
    ? [`${env.mode} build`, env.commit ? `commit ${env.commit}` : null, env.browser, env.hardwareConcurrency ? `${env.hardwareConcurrency} cores` : null, env.devicePixelRatio ? `${Number(env.devicePixelRatio.toFixed(2))}x pixel ratio` : null, env.refreshHz ? `${env.refreshHz} Hz display` : null]
        .filter((part) => part !== null)
        .join(", ")
    : "unknown environment";
  lines.push(`_${machine}_`, "", `_${MACHINE_NOTE}_`);
  const grids = [...new Set(results.map((entry) => entry.grid))];
  if (grids.length > 1) lines.push("", ...grids.map((grid) => `- ${GRID_LABELS[grid]}: ${GRID_CAVEATS[grid]}`));
  return lines.join("\n");
}
