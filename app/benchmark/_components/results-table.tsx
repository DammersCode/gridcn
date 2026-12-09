"use client";

import { RotateCcw } from "lucide-react";
import type { ReactNode } from "react";
import { useStore } from "zustand";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { benchStore } from "../_lib/bench-store";
import { formatMs, fpsTone, hasStall, percentChange, totalsOf, updateTone, worseText, type FpsTone } from "../_lib/frame-stats";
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

/** The figure of the reported pass, and below it the worst figure of all passes when that reads differently. */
function WithWorst({ best, worst }: { best: string; worst: string }): ReactNode {
  const text = worseText(best, worst);
  return (
    <>
      {best}
      {text && <span className="block text-muted-foreground">{text}</span>}
    </>
  );
}

function rerun(entry: ResultEntry): void {
  const step = STEPS.find((item) => item.id === entry.stepId);
  if (step) void startRun([{ kind: entry.kind, rows: entry.rows, step }]);
}

/** The results of the last run, written once when it ends. */
export function ResultsTable(): ReactNode {
  const results = useStore(benchStore, (state) => state.results);
  const previous = useStore(benchStore, (state) => state.previous);
  const running = useStore(benchStore, (state) => state.running);
  if (results.length === 0) return null;
  const totals = totalsOf(results.flatMap((entry) => (entry.outcome.status === "done" ? [entry.outcome.metrics] : [])));

  return (
    <section id={RESULTS_ID} className="scroll-mt-4 space-y-2" aria-labelledby={`${RESULTS_ID}-title`}>
      <h2 id={`${RESULTS_ID}-title`} className="text-lg font-semibold">
        Results
      </h2>
      <div className="rounded-md border">
        <div className="overflow-x-auto supports-[animation-timeline:scroll()]:scroll-fade-x">
          <table className="w-full border-collapse text-xs tabular-nums">
            <caption className="caption-bottom px-2 py-1.5 text-left text-muted-foreground">
              FPS is green from 55, amber from 30, and red below 30. A jank is a frame over 50 ms. FPS and the first line of each frame column come from the best pass. The worst line and a red jank count cover all passes. An update is green up to 200 ms and red over 500 ms, the bands of the web vital INP.
            </caption>
            <thead>
              <tr className="border-b bg-muted text-right text-muted-foreground [&>th]:px-2 [&>th]:py-1.5 [&>th]:font-medium">
                <th className="text-left">Step</th>
                <th>Rows</th>
                <th>FPS</th>
                <th title="The slowest frame of the best pass, and the worst frame of all passes when it is slower">Slowest frame</th>
                <th title="99 percent of the frames were at least this fast">P99 frame</th>
                <th title="Frames over 50 ms">Janks</th>
                <th title="The slowest update from the call or the input event to its paint">Update</th>
                <th title="Grid store writes, scroll events, and mounts during the step">Grid work</th>
                <th title="FPS change against the run before">vs last run</th>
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
                    <th colSpan={10} className="px-2 py-1 text-left font-medium">
                      {kind.label}
                    </th>
                  </tr>
                  {rows.map((entry) => {
                    const metrics = entry.outcome.status === "done" ? entry.outcome.metrics : null;
                    return (
                      <tr key={entry.key} className="border-b text-right last:border-0 [&>td]:px-2 [&>td]:py-1">
                        <td className="text-left">{entry.stepName}</td>
                        <td>{entry.rows.toLocaleString("en-US")}</td>
                        {metrics ? (
                          <>
                            <td className={cn("font-medium", TONE_CLASS[fpsTone(metrics.fps)])}>{metrics.fps.toFixed(0)}</td>
                            <td>
                              <WithWorst best={formatMs(metrics.maxFrameMs)} worst={formatMs(metrics.worstFrameMs)} />
                            </td>
                            <td>
                              <WithWorst best={formatMs(metrics.p99FrameMs)} worst={formatMs(metrics.worstP99FrameMs)} />
                            </td>
                            <td className={hasStall(metrics) ? TONE_CLASS.bad : undefined} title={hasStall(metrics) ? "A pass of this step had a frame over 50 ms" : undefined}>
                              <WithWorst best={String(metrics.janks)} worst={String(metrics.worstJanks)} />
                            </td>
                            <td className={metrics.maxUpdateMs === null ? undefined : TONE_CLASS[updateTone(metrics.maxUpdateMs)]}>{metrics.maxUpdateMs === null ? "-" : formatMs(metrics.maxUpdateMs)}</td>
                            <td>{metrics.gridWork ?? "-"}</td>
                            <td>
                              <Change value={percentChange(metrics.fps, previous[entry.key]?.fps)} />
                            </td>
                          </>
                        ) : (
                          <td colSpan={7} className="text-left text-muted-foreground">
                            {outcomeText(entry.outcome)}
                          </td>
                        )}
                        <td>
                          <Button
                            variant="ghost"
                            size="icon-xs"
                            aria-label={`Rerun ${entry.stepName} at ${entry.rows.toLocaleString("en-US")} rows`}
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
            {totals && (
              <tfoot>
                <tr className="border-t bg-muted/50 text-right font-medium [&>td]:px-2 [&>td]:py-1.5">
                  <td className="text-left">Total</td>
                  <td />
                  <td className={TONE_CLASS[fpsTone(totals.fps)]}>{totals.fps.toFixed(0)}</td>
                  <td>
                    <WithWorst best={formatMs(totals.maxFrameMs)} worst={formatMs(totals.worstFrameMs)} />
                  </td>
                  <td />
                  <td className={totals.worstJanks > 0 ? TONE_CLASS.bad : undefined}>
                    <WithWorst best={String(totals.janks)} worst={String(totals.worstJanks)} />
                  </td>
                  <td colSpan={4} />
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>
    </section>
  );
}
