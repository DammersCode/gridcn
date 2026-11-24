import { page } from "vitest/browser";
import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { DataGrid } from "../data-grid";
import { budget } from "./perf-budget.test-helper";
import { columns, makeRows, measureScrollFps, type Row } from "./perf-probe.test-helper";
import "@/app/global.css";

const MIXED = [36, 72, 108];
const mixedHeight = (_row: Row, i: number) => MIXED[i % MIXED.length]!;

/** Best full-swap (800 px/frame) to near-idle (8 px/frame) FPS ratio of three runs, after a warm-up. */
async function bestRatio(getRowHeight?: (row: Row, i: number) => number) {
  const screen = await render(
    <div style={{ height: 600, width: 1200 }}>
      <DataGrid data={makeRows(100_000)} columns={columns} getRowId={(r) => r.id} getRowHeight={getRowHeight} className="h-150 w-300" />
    </div>,
  );
  await expect.element(page.getByRole("grid")).toBeInTheDocument();
  const grid = document.querySelector<HTMLElement>('[role="grid"]')!;
  for (let i = 0; i < 3; i++) {
    await measureScrollFps(grid, 800, 50);
    await measureScrollFps(grid, 8, 50);
  }
  let best = { ratio: 0, idle: 0, swap: 0 };
  for (let i = 0; i < 3; i++) {
    const idle = await measureScrollFps(grid, 8, 150);
    const swap = await measureScrollFps(grid, 800, 150);
    if (swap / idle >= best.ratio) best = { ratio: swap / idle, idle, swap };
  }
  await screen.unmount();
  return best;
}

describe("variable row heights scroll FPS", () => {
  it("keeps the full-swap FPS of mixed 36/72/108 px rows at least near the uniform grid of the same run", { timeout: 240_000 }, async ({ annotate }) => {
    const uniform = await bestRatio();
    const variable = await bestRatio(mixedHeight);
    await annotate(`uniform ${JSON.stringify(uniform)} variable ${JSON.stringify(variable)}`);
    // One full-swap step takes at most 1 / 0.06 near-idle steps of the same run, and never slower than the 15 fps bar of perf.browser.test.
    expect(1000 / variable.swap).toBeLessThanOrEqual(budget({ floor: 0, cap: 1000 / 15, k: 1 / 0.06, reference: 1000 / variable.idle }));
    // The variable grid mounts about half the rows of the uniform one (measured 1.5x its full-swap FPS), so a 2x regression drops below this bound.
    expect(variable.swap).toBeGreaterThanOrEqual(uniform.swap * 0.9);
  });
});
