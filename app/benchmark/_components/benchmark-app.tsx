"use client";

import { Gauge, Square } from "lucide-react";
import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { useStore } from "zustand";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { benchStore } from "../_lib/bench-store";
import { GRID_CAVEATS, GRID_LABELS, type BenchmarkGridId, type BenchmarkKind } from "../_lib/driver";
import { EnvironmentBanner, useEnvironment } from "../_lib/environment-view";
import { MACHINE_NOTE, resultsToMarkdown } from "../_lib/report";
import { startRun, stopRun } from "../_lib/run-control";
import { GRID_KINDS, GRID_ORDER, planTasks } from "../_lib/runner";
import { KINDS, ROW_COUNTS, SETTLE_FRAMES, stepsOfKind, type RowCount } from "../_lib/steps";
import { ResultsTable } from "./results-table";
import { Stage } from "./stage";

function toggle<T>(list: readonly T[], item: T, on: boolean): T[] {
  return on ? [...list, item] : list.filter((value) => value !== item);
}

function Choice({ label, checked, disabled, onChange }: { label: string; checked: boolean; disabled?: boolean; onChange(checked: boolean): void }): ReactNode {
  return (
    <label className="flex min-h-8 items-center gap-2 text-sm">
      <Checkbox checked={checked} disabled={disabled} onCheckedChange={(next) => onChange(next)} />
      {label}
    </label>
  );
}

function Controls(): ReactNode {
  const running = useStore(benchStore, (state) => state.running);
  const [kinds, setKinds] = useState<readonly BenchmarkKind[]>(KINDS.map((kind) => kind.id));
  const [rowCounts, setRowCounts] = useState<readonly RowCount[]>([10_000]);
  const [grids, setGrids] = useState<readonly BenchmarkGridId[]>(["gridcn"]);
  const [copyLabel, setCopyLabel] = useState("Copy as markdown");
  const env = useEnvironment();
  const tasks = planTasks({ grids, kinds, rowCounts });

  async function copy() {
    const markdown = resultsToMarkdown(benchStore.getState().results, env);
    try {
      await navigator.clipboard.writeText(markdown);
      setCopyLabel("Copied");
    } catch {
      setCopyLabel("Copy failed");
    }
    setTimeout(() => setCopyLabel("Copy as markdown"), 1500);
  }

  return (
    <div className="grid gap-4 rounded-lg border p-4 md:grid-cols-3">
      <fieldset disabled={running}>
        <legend className="mb-1 text-sm font-medium">Table kinds</legend>
        {KINDS.map((kind) => (
          <Choice
            key={kind.id}
            label={`${kind.label} (${stepsOfKind(kind.id).length} steps)`}
            checked={kinds.includes(kind.id)}
            disabled={running}
            onChange={(on) => setKinds(toggle(kinds, kind.id, on))}
          />
        ))}
      </fieldset>
      <fieldset disabled={running}>
        <legend className="mb-1 text-sm font-medium">Rows</legend>
        {ROW_COUNTS.map((count) => (
          <Choice
            key={count}
            label={count.toLocaleString("en-US")}
            checked={rowCounts.includes(count)}
            disabled={running}
            onChange={(on) => setRowCounts(toggle(rowCounts, count, on))}
          />
        ))}
        <p className="mt-1 text-xs text-muted-foreground">Tree data and pivot run up to 100,000 rows.</p>
      </fieldset>
      <fieldset disabled={running}>
        <legend className="mb-1 text-sm font-medium">Grids</legend>
        {GRID_ORDER.map((grid) => (
          <Choice
            key={grid}
            label={grid === "gridcn" ? GRID_LABELS[grid] : `${GRID_LABELS[grid]}, ${GRID_KINDS[grid].join(", ")} table only`}
            checked={grids.includes(grid)}
            disabled={running || grid === "gridcn"}
            onChange={(on) => setGrids(toggle(grids, grid, on))}
          />
        ))}
        <ul className="mt-1 space-y-1 text-xs text-muted-foreground">
          {GRID_ORDER.map((grid) => (
            <li key={grid}>
              <span className="font-medium text-foreground">{GRID_LABELS[grid]}:</span> {GRID_CAVEATS[grid]}
            </li>
          ))}
          <li>A step that a grid does not have shows as not supported.</li>
        </ul>
      </fieldset>
      <div className="flex flex-wrap items-center gap-2 md:col-span-3">
        {running ? (
          <Button variant="outline" onClick={stopRun}>
            <Square className="text-muted-foreground" />
            Stop
          </Button>
        ) : (
          <Button onClick={() => void startRun(tasks)} disabled={tasks.length === 0}>
            <Gauge />
            Run benchmark
          </Button>
        )}
        <Button variant="outline" onClick={() => void copy()} disabled={running}>
          {copyLabel}
        </Button>
        <span className="text-sm text-muted-foreground">{tasks.length} steps</span>
      </div>
    </div>
  );
}

/** The public benchmark: pick table kinds, row counts, and grids, run the steps on this machine, and read the frame times. */
export function BenchmarkApp(): ReactNode {
  useEffect(() => stopRun, []);
  return (
    <main className="mx-auto flex w-full max-w-5xl flex-col gap-4 p-4 md:p-6">
      <header className="flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="text-2xl font-bold tracking-tight">gridcn benchmark</h1>
        <nav className="flex gap-4 text-sm">
          <Link href="/" className="underline underline-offset-4">
            Home
          </Link>
          <Link href="/docs/performance/run-benchmark" className="underline underline-offset-4">
            How the benchmark works
          </Link>
        </nav>
      </header>
      <p className="max-w-3xl text-sm text-muted-foreground">
        The benchmark scrolls, sorts, filters, searches, edits, and selects in the grid below, one step at a time. It measures each frame with
        requestAnimationFrame. {MACHINE_NOTE}
      </p>
      <Controls />
      <details className="rounded-lg border px-4 py-2 text-sm">
        <summary className="cursor-pointer font-medium">What the numbers mean</summary>
        <ul className="mt-2 list-inside list-disc space-y-1 text-muted-foreground">
          <li>Each step resets the grid, waits {SETTLE_FRAMES} frames, and then samples every frame gap with requestAnimationFrame. Every grid uses the same sampler.</li>
          <li>After a grid mounts, an unmeasured warm-up scrolls, sorts, filters, and searches once, so the first step does not pay for cold code.</li>
          <li>FPS is the frames per second over the step. The slowest frame is the longest frame gap. P99 frame: 99 percent of the frames were at least this fast. Under 100 frames, it is the slowest frame.</li>
          <li>A jank is a frame over 50 ms. Update is the slowest time from a call, such as a sort, to its paint.</li>
          <li>The progress toast changes between steps only, so it adds no work to a sampled step.</li>
        </ul>
      </details>
      <EnvironmentBanner />
      <Stage />
      <ResultsTable />
    </main>
  );
}
