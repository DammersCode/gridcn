"use client";

import { Gauge, Square } from "lucide-react";
import Link from "next/link";
import { useEffect, useState, type MouseEvent, type ReactNode } from "react";
import { useStore } from "zustand";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { benchStore } from "../_lib/bench-store";
import type { BenchmarkKind } from "../_lib/driver";
import { EnvironmentBanner, useEnvironment } from "../_lib/environment-view";
import { MAX_PASSES } from "../_lib/frame-stats";
import { MACHINE_NOTE, resultsToMarkdown } from "../_lib/report";
import { runInProgress, startRun, stopRun } from "../_lib/run-control";
import { planTasks } from "../_lib/runner";
import { LIVE_INTERVAL_MS } from "../_lib/sampler";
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

/** A click keeps the focus where it is: the key and typing steps send their events to the focused grid cell. */
function keepGridFocus(event: MouseEvent): void {
  event.preventDefault();
}

/** The settings hide during a run, so only Stop, Copy markdown, and the grid stay at the top. */
function Controls({ running }: { running: boolean }): ReactNode {
  const [kinds, setKinds] = useState<readonly BenchmarkKind[]>(KINDS.map((kind) => kind.id));
  const [rowCounts, setRowCounts] = useState<readonly RowCount[]>([10_000]);
  const [copyLabel, setCopyLabel] = useState("Copy markdown");
  const env = useEnvironment();
  const tasks = planTasks({ kinds, rowCounts });

  async function copy() {
    const run = runInProgress();
    const markdown = run ? resultsToMarkdown(run.results, env, run.progress) : resultsToMarkdown(benchStore.getState().results, env);
    try {
      await navigator.clipboard.writeText(markdown);
      setCopyLabel("Copied");
    } catch {
      setCopyLabel("Copy failed");
    }
    setTimeout(() => setCopyLabel("Copy markdown"), 1500);
  }

  return (
    <>
      <div className="grid gap-4 rounded-lg border p-4 md:grid-cols-2" hidden={running}>
      <fieldset disabled={running}>
        <legend className="mb-1 text-sm font-medium">Step groups</legend>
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
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {running ? (
          <Button variant="outline" onMouseDown={keepGridFocus} onClick={stopRun}>
            <Square className="text-muted-foreground" />
            Stop
          </Button>
        ) : (
          <Button onClick={() => void startRun(tasks)} disabled={tasks.length === 0}>
            <Gauge />
            Run benchmark
          </Button>
        )}
        <Button variant="outline" onMouseDown={keepGridFocus} onClick={() => void copy()}>
          {copyLabel}
        </Button>
        <span className="text-sm text-muted-foreground" hidden={running}>
          {tasks.length} steps
        </span>
      </div>
    </>
  );
}

/** The public benchmark of gridcn: pick table kinds and row counts, run the steps on this machine, and read the frame times. */
export function BenchmarkApp(): ReactNode {
  const running = useStore(benchStore, (state) => state.running);
  useEffect(() => stopRun, []);
  return (
    <main className="mx-auto flex w-full max-w-5xl flex-col gap-4 p-4 md:p-6">
      <header className="flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="text-2xl font-bold tracking-tight">gridcn benchmark</h1>
        <nav className="flex gap-4 text-sm" hidden={running}>
          <Link href="/" className="underline underline-offset-4">
            Home
          </Link>
          <Link href="/docs/performance/run-benchmark" className="underline underline-offset-4">
            How the benchmark works
          </Link>
        </nav>
      </header>
      <p className="max-w-3xl text-sm text-muted-foreground" hidden={running}>
        The benchmark scrolls, sorts, filters, edits, streams, exports, types, and mounts in the grid below, one step at a time. It measures each frame
        with requestAnimationFrame. {MACHINE_NOTE}
      </p>
      <Controls running={running} />
      <details className="rounded-lg border px-4 py-2 text-sm" hidden={running}>
        <summary className="cursor-pointer font-medium">What the numbers mean</summary>
        <ul className="mt-2 list-inside list-disc space-y-1 text-muted-foreground">
          <li>Each step resets the grid, waits {SETTLE_FRAMES} frames, and then samples every frame gap with requestAnimationFrame.</li>
          <li>After a grid mounts, an unmeasured warm-up scrolls, sorts, filters, and searches once, so the first step does not pay for cold code.</li>
          <li>Each step also runs once unmeasured before its measured passes.</li>
          <li>
            A step runs again when one of its frames took 1.5 times its median frame or longer, up to {MAX_PASSES} passes. It stops at the first pass without such a frame. The table shows the pass
            with the lowest slowest frame. A dropped frame that comes back in every pass stays in the result. The worst frame, P99, and janks of all passes show below the
            reported ones, and a jank in any pass turns the jank count red.
          </li>
          <li>FPS is the frames per second over the step. The slowest frame is the longest frame gap. P99 frame: 99 percent of the frames were at least this fast. Under 100 frames, it is the slowest frame.</li>
          <li>
            A jank is a frame over 50 ms. Update is the slowest time from a call or an input event, such as a sort or a key, to its paint. Its color follows the INP bands:
            green up to 200 ms, red over 500 ms.
          </li>
          <li>Grid work counts the store writes, scroll events, and mounts of a step. A step without grid work fails.</li>
          <li>Copy markdown during a run copies the steps finished so far, marked as a run in progress.</li>
          <li>The progress toast shows the fps and the slowest frame of the running step. It updates every {LIVE_INTERVAL_MS} ms from a timer, not from a frame callback, so it adds little work to a sampled step.</li>
        </ul>
      </details>
      <div hidden={running}>
        <EnvironmentBanner />
      </div>
      <Stage />
      <ResultsTable />
    </main>
  );
}
