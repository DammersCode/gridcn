import { page } from "vitest/browser";
import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { DataGrid } from "../data-grid";
import { budget, plainLoopMs } from "./perf-budget.test-helper";
import { columns, JUMP_FRACTIONS, longTasksObservable, makeRows, measureJumpSequence, measureScrollFps, measureScrollLongTasks, pairedMedianRatio, plainWindowSwapMs } from "./perf-probe.test-helper";
// real stylesheet — layout/scroll must be real for a frame-timing probe to mean anything
import "@/app/global.css";
import { chromiumBudgets } from "./engine.test-helper";

const IDLE_LOOP_MS = 3;

// the bound is measured in Chromium
describe.skipIf(!chromiumBudgets)("full-window-swap scroll cost", () => {
  it("keeps a full-swap scroll step (800px) near the cost of a plain DOM window swap", { timeout: 180_000, retry: 0 }, async ({ annotate }) => {
    await render(
      <div style={{ height: 600, width: 1200 }}>
        <DataGrid data={makeRows(100_000)} columns={columns} getRowId={(r) => r.id} className="h-150 w-300" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const grid = document.querySelector<HTMLElement>('[role="grid"]')!;
    const swapMs = async () => 1000 / (await measureScrollFps(grid, 800, 40));
    const plainMs = () => plainWindowSwapMs(80);

    await pairedMedianRatio(swapMs, plainMs, 3); // warm-up
    const ratio = await pairedMedianRatio(swapMs, plainMs);
    await annotate(`full swap ${ratio.toFixed(2)}x a plain window swap`);
    // Idle and next to 16 busy processes: 5.6-6.3; with two swaps per step 11.4-12.3.
    expect(ratio).toBeLessThan(8.5);
  });
});

// WebKit and Firefox report no long tasks, so the budget would compare 0 with it there
describe.skipIf(!longTasksObservable)("long tasks during rAF-paced fling scroll", () => {
  // Long tasks are the jank signal the FPS ratio cannot see; a reference machine has 0, and the 700-1000ms budget catches a collapse with margin for a loaded runner.
  // The window is rAF-paced so dropped frames, not one synchronous loop, are what the observer sees.
  it("keeps long-task time within budget", { timeout: 120_000, retry: 0 }, async () => {
    await render(
      <div style={{ height: 600, width: 1200 }}>
        <DataGrid data={makeRows(100_000)} columns={columns} getRowId={(r) => r.id} className="h-150 w-300" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const grid = document.querySelector<HTMLElement>('[role="grid"]')!;

    // Warm-up so cold JIT/layout caches don't make the first fling the measured one.
    await measureScrollLongTasks(grid, 240, 60);
    const { count, totalMs } = await measureScrollLongTasks(grid, 240, 240);

    console.log(`perf long-tasks: count=${count} total=${Math.round(totalMs)}ms`);
    if (count > 0) {
      console.warn(`perf long-tasks: ${count} over 50ms during the fling window — investigate if reproducible.`);
    }
    // Idle: 0ms of long tasks; CI healthy runs measured 585-6399ms, so CI widens the floor tenfold and the budget rises with the same-run loop slowdown.
    const loopMs = plainLoopMs();
    expect(totalMs).toBeLessThan(budget({ floor: 700, cap: 1000, k: 200 / IDLE_LOOP_MS, reference: loopMs, ciFactor: 10 }));
  });
});

describe("jump sequence scroll", () => {
  it("survives 0/75/50/90/10/100 % jumps", { timeout: 120_000, retry: 0 }, async ({ annotate }) => {
    await render(
      <div style={{ height: 600, width: 1200 }}>
        <DataGrid data={makeRows(100_000)} columns={columns} getRowId={(r) => r.id} className="h-150 w-300" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const grid = document.querySelector<HTMLElement>('[role="grid"]')!;

    await measureJumpSequence(grid, JUMP_FRACTIONS, 250);
    const result = await measureJumpSequence(grid, JUMP_FRACTIONS, 250);

    await annotate(`jump-sequence ${JSON.stringify({ ...result, longTaskMs: result.longTaskMs.map(Math.round) })}`);
    const loopMs = plainLoopMs();
    expect(result.longestFrameMs).toBeLessThan(budget({ floor: 500, cap: 1000, k: 150 / IDLE_LOOP_MS, reference: loopMs }));
    // a share, not a count: the window holds only about 30 slow frames, so a scaled count cannot fail
    expect(result.framesOver50 / result.frames).toBeLessThanOrEqual(budget({ floor: 0.2, cap: 0.4, k: 0.2 / IDLE_LOOP_MS, reference: loopMs, ciFactor: 1 }));
    if (longTasksObservable) expect(result.longTaskMs.reduce((a, b) => a + b, 0)).toBeLessThan(budget({ floor: 1000, cap: 2000, k: 300 / IDLE_LOOP_MS, reference: loopMs }));
  });
});
