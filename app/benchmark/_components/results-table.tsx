"use client";

import { RotateCcw } from "lucide-react";
import type { ReactNode } from "react";
import { useStore } from "zustand";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { benchStore } from "../_lib/bench-store";
import { GRID_LABELS } from "../_lib/driver";
import { formatMs, fpsTone, percentChange, totalsOf, type FpsTone } from "../_lib/frame-stats";
import { outcomeText } from "../_lib/report";
import { RESULTS_ID, startRun } from "../_lib/run-control";
import type { ResultEntry } from "../_lib/runner";
import { KINDS, STEPS } from "../_lib/steps";

const TONE_CLASS: Record<FpsTone, string> = {
  good: "text-emerald-700 dark:text-emerald-400",
  warn: "text-amber-700 dark:text-amber-400",
  bad: "text-destructive",
};

function Change({ value }: { value: number | null }): ReactNode {
  if (value === null) return <span className="text-muted-foreground">-</span>;
  const rounded = Math.round(value) || 0;
  return <span className={rounded < -5 ? "text-destructive" : undefined}>{`${rounded > 0 ? "+" : ""}${rounded}%`}</span>;
}

function rerun(entry: ResultEntry): void {
  const step = STEPS.find((item) => item.id === entry.stepId);
  if (step) void startRun([{ grid: entry.grid, kind: entry.kind, rows: entry.rows, step }]);
}

/** The results of the last run, written once when it ends. */
export function ResultsTable(): ReactNode {
  const results = useStore(benchStore, (state) => state.results);
  const previous = useStore(benchStore, (state) => state.previous);
  const running = useStore(benchStore, (state) => state.running);
  if (results.length === 0) return null;

  const gridcnFps = new Map<string, number>();
  for (const entry of results) if (entry.grid === "gridcn" && entry.outcome.status === "done") gridcnFps.set(`${entry.kind}|${entry.rows}|${entry.stepId}`, entry.outcome.metrics.fps);
  const grids = [...new Set(results.map((entry) => entry.grid))];
  const compare = grids.length > 1;

  return (
    <section id={RESULTS_ID} className="scroll-mt-4 space-y-2" aria-labelledby={`${RESULTS_ID}-title`}>
      <h2 id={`${RESULTS_ID}-title`} className="text-lg font-semibold">
        Results
      </h2>
      <div className="overflow-x-auto rounded-md border">
        <table className="w-full border-collapse text-xs tabular-nums">
          <caption className="caption-bottom px-2 py-1.5 text-left text-muted-foreground">
            FPS is green from 55, amber from 30, and red below 30. A jank is a frame over 50 ms.
          </caption>
          <thead>
            <tr className="border-b bg-muted text-right text-muted-foreground [&>th]:px-2 [&>th]:py-1.5 [&>th]:font-medium">
              <th className="text-left">Step</th>
              <th className="text-left">Grid</th>
              <th>Rows</th>
              <th>FPS</th>
              <th title="The slowest frame">Slowest frame</th>
              <th title="99 percent of the frames were at least this fast">P99 frame</th>
              <th title="Frames over 50 ms">Janks</th>
              <th title="The slowest update from the call to its paint">Update</th>
              <th title="FPS change against the run before">vs last run</th>
              {compare && <th title="FPS against gridcn on the same step">vs gridcn</th>}
              <th>
                <span className="sr-only">Rerun</span>
              </th>
            </tr>
          </thead>
          {KINDS.map((kind) => {
            const rows = results.filter((entry) => entry.kind === kind.id);
            if (rows.length === 0) return null;
            return (
              <tbody key={kind.id}>
                <tr className="border-b bg-muted/50">
                  <th colSpan={compare ? 11 : 10} className="px-2 py-1 text-left font-medium">
                    {kind.label}
                  </th>
                </tr>
                {rows.map((entry) => {
                  const metrics = entry.outcome.status === "done" ? entry.outcome.metrics : null;
                  return (
                    <tr key={entry.key} className="border-b text-right last:border-0 [&>td]:px-2 [&>td]:py-1">
                      <td className="text-left">{entry.stepName}</td>
                      <td className="text-left">{GRID_LABELS[entry.grid]}</td>
                      <td>{entry.rows.toLocaleString("en-US")}</td>
                      {metrics ? (
                        <>
                          <td className={cn("font-medium", TONE_CLASS[fpsTone(metrics.fps)])}>{metrics.fps.toFixed(0)}</td>
                          <td>{formatMs(metrics.maxFrameMs)}</td>
                          <td>{formatMs(metrics.p99FrameMs)}</td>
                          <td>{metrics.janks}</td>
                          <td>{metrics.maxUpdateMs === null ? "-" : formatMs(metrics.maxUpdateMs)}</td>
                          <td>
                            <Change value={percentChange(metrics.fps, previous[entry.key]?.fps)} />
                          </td>
                          {compare && (
                            <td>
                              <Change value={entry.grid === "gridcn" ? null : percentChange(metrics.fps, gridcnFps.get(`${entry.kind}|${entry.rows}|${entry.stepId}`))} />
                            </td>
                          )}
                        </>
                      ) : (
                        <td colSpan={compare ? 7 : 6} className="text-left text-muted-foreground">
                          {outcomeText(entry.outcome)}
                        </td>
                      )}
                      <td>
                        <Button
                          variant="ghost"
                          size="icon-xs"
                          aria-label={`Rerun ${entry.stepName} on ${GRID_LABELS[entry.grid]}`}
                          title="Rerun this step"
                          disabled={running || entry.outcome.status === "unsupported" || entry.outcome.status === "skipped"}
                          onClick={() => rerun(entry)}
                        >
                          <RotateCcw />
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            );
          })}
          <tfoot>
            {grids.map((grid) => {
              const totals = totalsOf(results.flatMap((entry) => (entry.grid === grid && entry.outcome.status === "done" ? [entry.outcome.metrics] : [])));
              if (!totals) return null;
              return (
                <tr key={grid} className="border-t bg-muted/50 text-right font-medium [&>td]:px-2 [&>td]:py-1.5">
                  <td className="text-left">Total</td>
                  <td className="text-left">{GRID_LABELS[grid]}</td>
                  <td />
                  <td className={TONE_CLASS[fpsTone(totals.fps)]}>{totals.fps.toFixed(0)}</td>
                  <td>{formatMs(totals.maxFrameMs)}</td>
                  <td />
                  <td>{totals.janks}</td>
                  <td colSpan={compare ? 4 : 3} />
                </tr>
              );
            })}
          </tfoot>
        </table>
      </div>
    </section>
  );
}
