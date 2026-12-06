"use client";

import { Gauge, Square } from "lucide-react";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { useStore } from "zustand";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { benchStore } from "../_lib/bench-store";
import { GRID_LABELS, type BenchmarkGridId, type BenchmarkKind } from "../_lib/driver";
import { readEnvironment } from "../_lib/environment";
import { EnvironmentBanner } from "../_lib/environment-view";
import { MACHINE_NOTE, resultsToMarkdown } from "../_lib/report";
import { startRun, stopRun } from "../_lib/run-control";
import { GRID_KINDS, GRID_ORDER, planTasks } from "../_lib/runner";
import { KINDS, ROW_COUNTS, stepsOfKind, type RowCount } from "../_lib/steps";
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
  const tasks = planTasks({ grids, kinds, rowCounts });

  async function copy() {
    const markdown = resultsToMarkdown(benchStore.getState().results, readEnvironment());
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
        <p className="mt-1 text-xs text-muted-foreground">A step that a grid does not have shows as not supported.</p>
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
      <EnvironmentBanner />
      <Stage />
      <ResultsTable />
    </main>
  );
}
