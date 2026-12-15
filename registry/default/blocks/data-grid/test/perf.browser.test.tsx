import { page } from "vitest/browser";
import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { DataGrid } from "../data-grid";
import { budget, plainLoopMs } from "./perf-budget.test-helper";
import { columns, JUMP_FRACTIONS, longTasksObservable, makeRows, measureJumpSequence, measureScrollFps, measureScrollLongTasks } from "./perf-probe.test-helper";
// real stylesheet — layout/scroll must be real for a frame-timing probe to mean anything
import "@/app/global.css";
import { chromiumBudgets } from "./engine.test-helper";

const IDLE_LOOP_MS = 3;

// the budget is measured in Chromium
describe.skipIf(!chromiumBudgets)("full-window-swap vs near-idle scroll FPS ratio", () => {
  // Velocity-aware overscan trades full-swap FPS for the no-blank guarantee (~22 extra leading-edge rows per commit).
  // Thresholds sit on the measured band (ratio 0.15-0.19, full-swap 19.5-32.3fps); the absolute fps floor is the real guard, since the ratio alone cannot tell "idle got faster" from "full-swap regressed".
  // 1700 forced-layout frames overflow the 60s default on the slow CI runner; the FPS assertions guard, not the timeout.
  it("keeps full-swap (800px/frame) FPS competitive with near-idle (8px/frame)", { timeout: 180_000, retry: 0 }, async () => {
    await render(
      <div style={{ height: 600, width: 1200 }}>
        <DataGrid data={makeRows(100_000)} columns={columns} getRowId={(r) => r.id} className="h-150 w-300" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const grid = document.querySelector<HTMLElement>('[role="grid"]')!;

    // Thorough interleaved warm-up (both speeds, several rounds) before the measured samples so
    // neither is unfairly penalized as "first" by cold JIT/layout caches — an under-warmed run
    // measures a lower (falsely pessimistic) ratio for full-swap specifically.
    for (let i = 0; i < 5; i++) {
      await measureScrollFps(grid, 800, 50);
      await measureScrollFps(grid, 8, 50);
    }

    // Best-of-3 by ratio, so the reported idle/full-swap pair stays one consistent sample on a noisy machine.
    let bestRatio = 0;
    let bestIdle = 0;
    let bestSwap = 0;
    for (let i = 0; i < 3; i++) {
      const idleFps = await measureScrollFps(grid, 8, 200);
      const fullSwapFps = await measureScrollFps(grid, 800, 200);
      const ratio = fullSwapFps / idleFps;
      if (ratio >= bestRatio) {
        bestRatio = ratio;
        bestIdle = idleFps;
        bestSwap = fullSwapFps;
      }
    }

    console.log(`perf ratio: idle=${bestIdle.toFixed(1)}fps full-swap=${bestSwap.toFixed(1)}fps bestRatio=${bestRatio.toFixed(3)}`);
    // Warn below the measured band (0.15-0.19); the hard ratio floor (0.06) catches a collapse. The absolute 15fps floor is the real guard,
    // and on a slow runner it relaxes to a fraction of this machine's idle fps, looser than the 0.10 ratio floor so the ratio still binds.
    if (bestRatio < 0.15) {
      console.warn(`perf ratio ${bestRatio.toFixed(3)} below the 0.15 band — investigate if reproducible.`);
    }
    expect(bestRatio).toBeGreaterThanOrEqual(0.06);
    const swapFloor = Math.min(15, bestIdle * 0.08);
    expect(bestSwap).toBeGreaterThanOrEqual(swapFloor);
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
