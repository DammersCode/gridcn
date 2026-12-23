import { page } from "vitest/browser";
import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { DataGrid, type DataGridApi } from "../data-grid";
import { budget } from "./perf-budget.test-helper";
import { columns, makeRows, measureScrollFps, pairedMedianRatio, type Row } from "./perf-probe.test-helper";
import "@/app/global.css";
import { chromiumBudgets } from "./engine.test-helper";

const MIXED = [36, 72, 108];
const mixedHeight = (_row: Row, i: number) => MIXED[i % MIXED.length]!;

/** Best full-swap (800 px/frame) to near-idle (8 px/frame) FPS ratio of three runs, after a warm-up. */
async function bestRatio(getRowHeight?: (row: Row, i: number) => number | "auto") {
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

const nextTask = () =>
  new Promise<void>((resolve) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => resolve();
    channel.port2.postMessage(null);
  });

/** Milliseconds per full-swap (800 px) step; each step waits one task, so the height reads and the store write it queued run inside the timing. */
async function drainedSwapMs(grid: HTMLElement, steps: number): Promise<number> {
  const maxScrollTop = Math.max(1, grid.scrollHeight - grid.clientHeight);
  const start = performance.now();
  for (let i = 0; i < steps; i++) {
    grid.scrollTop = (grid.scrollTop + 800) % maxScrollTop;
    grid.dispatchEvent(new Event("scroll"));
    grid.getBoundingClientRect();
    await nextTask();
  }
  return (performance.now() - start) / steps;
}

// the budget is measured in Chromium
describe.skipIf(!chromiumBudgets)("variable row heights scroll FPS", () => {
  it("keeps the full-swap FPS of mixed 36/72/108 px rows at least near the uniform grid of the same run", { timeout: 240_000, retry: 0 }, async ({ annotate }) => {
    const uniform = await bestRatio();
    const variable = await bestRatio(mixedHeight);
    await annotate(`uniform ${JSON.stringify(uniform)} variable ${JSON.stringify(variable)}`);
    // One full-swap step takes at most 1 / 0.06 near-idle steps of the same run, and never slower than the 15 fps bar of perf.browser.test.
    expect(1000 / variable.swap).toBeLessThanOrEqual(budget({ floor: 0, cap: 1000 / 15, k: 1 / 0.06, reference: 1000 / variable.idle }));
    // The variable grid mounts about half the rows of the uniform one (measured 1.5x its full-swap FPS), so a 2x regression drops below this bound.
    expect(variable.swap).toBeGreaterThanOrEqual(uniform.swap * 0.9);
  });

  it('keeps a full-swap step of getRowHeight "auto" rows near one of the uniform grid, with the height reads of each step drained', { timeout: 240_000, retry: 0 }, async ({ annotate }) => {
    const data = makeRows(100_000);
    await render(
      <div style={{ width: 1200 }}>
        <DataGrid aria-label="Uniform" data={data} columns={columns} getRowId={(r) => r.id} className="h-150 w-300" />
        <DataGrid aria-label="Auto" data={data} columns={columns} getRowId={(r) => r.id} getRowHeight={() => "auto"} className="h-150 w-300" />
      </div>,
    );
    const uniform = page.getByRole("grid", { name: "Uniform" });
    const auto = page.getByRole("grid", { name: "Auto" });
    await expect.element(uniform).toBeInTheDocument();
    await expect.element(auto).toBeInTheDocument();
    const uniformMs = () => drainedSwapMs(uniform.element() as HTMLElement, 40);
    const autoMs = () => drainedSwapMs(auto.element() as HTMLElement, 40);

    await pairedMedianRatio(autoMs, uniformMs, 3); // warm-up
    const ratio = await pairedMedianRatio(autoMs, uniformMs);
    await annotate(`auto rows ${ratio.toFixed(2)}x the uniform step`);
    // Idle and next to 16 busy processes: 1.07-1.17; with two swaps per step 1.81-1.92, and a height read right after each row writes its styles about 2.
    expect(ratio).toBeLessThan(1.43);
  });

  it('writes the store at most once per frame while auto rows are measured during a scroll', { timeout: 60_000 }, async () => {
    const apiRef = { current: null as DataGridApi<Row> | null };
    const screen = await render(
      <div style={{ height: 600, width: 1200 }}>
        <DataGrid ref={apiRef} data={makeRows(100_000)} columns={columns} getRowId={(r) => r.id} getRowHeight={() => "auto"} className="h-150 w-300" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const grid = document.querySelector<HTMLElement>('[role="grid"]')!;
    let writes = 0;
    const unsubscribe = apiRef.current!.store.subscribe(() => writes++);
    const FRAMES = 40;
    for (let frame = 1; frame <= FRAMES; frame++) {
      grid.scrollTop = frame * 800;
      grid.dispatchEvent(new Event("scroll"));
      await new Promise((resolve) => requestAnimationFrame(resolve));
    }
    await new Promise((resolve) => requestAnimationFrame(resolve));
    unsubscribe();
    await screen.unmount();
    // The reports of one frame reach the store in one write.
    expect(writes).toBeGreaterThan(0);
    expect(writes).toBeLessThanOrEqual(FRAMES + 1);
  });
});
