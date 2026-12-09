import { page } from "vitest/browser";
import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { DataGrid } from "../data-grid";
import { columns, makeRows, measureScrollFps } from "./perf-probe.test-helper";
import "@/app/global.css";

const ARMS = {
  off: "[data-grid-pin-shadow]:not([data-pinned]){display:none}",
  overlay: "",
  // A mask on the scroller, measured for the record: it would also fade the header and pinned cells.
  mask: '[data-grid-pin-shadow]:not([data-pinned]){display:none}[role="grid"]{mask-image:linear-gradient(to bottom,#000 calc(100% - 40px),transparent)}',
} as const;
type Arm = keyof typeof ARMS;

const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!;

describe("grid body scroll fade", () => {
  it("costs no scroll frames against the same grid without it", { timeout: 180_000 }, async () => {
    await render(
      <div style={{ height: 600, width: 1200 }}>
        <DataGrid data={makeRows(100_000)} columns={columns} getRowId={(r) => r.id} className="h-150 w-300" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const grid = document.querySelector<HTMLElement>('[role="grid"]')!;
    const style = document.createElement("style");
    document.head.append(style);
    const samples: Record<Arm, number[]> = { off: [], overlay: [], mask: [] };
    try {
      for (let round = 0; round < 6; round++) {
        const arms = Object.keys(ARMS) as Arm[];
        // Rotate the order, so no arm always runs right after another.
        for (const arm of [...arms.slice(round % arms.length), ...arms.slice(0, round % arms.length)]) {
          style.textContent = ARMS[arm];
          grid.scrollTop = 0;
          await measureScrollFps(grid, 240, 30);
          // The first round warms the JIT and the layout caches for every arm.
          if (round > 0) samples[arm].push(await measureScrollFps(grid, 240, 120));
        }
      }
    } finally {
      style.remove();
    }
    const fps = { off: median(samples.off), overlay: median(samples.overlay), mask: median(samples.mask) };
    console.log(`scroll-fade fps (median of 5, 240px/frame): off=${fps.off.toFixed(1)} overlay=${fps.overlay.toFixed(1)} mask=${fps.mask.toFixed(1)}`);
    // Measured ratio 0.90-1.10 on a loaded machine; 0.8 catches a real paint or style cost.
    expect(fps.overlay / fps.off).toBeGreaterThanOrEqual(0.8);
  });
});
