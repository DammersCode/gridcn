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
const ARM_ORDER: Arm[] = ["off", "overlay", "mask"];

const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? Number.NaN;

describe("grid body scroll fade", () => {
  // The probe forces a layout per scroll step and never paints, so it measures style and layout cost.
  // scripts/perf-scroll.mjs measures painted frames.
  it("adds no style or layout cost per scroll step against the same grid without it", { timeout: 180_000, retry: 0 }, async () => {
    await render(
      <div style={{ height: 600, width: 1200 }}>
        <DataGrid data={makeRows(100_000)} columns={columns} getRowId={(r) => r.id} className="h-150 w-300" />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const grid = page.getByRole("grid").element();
    if (!(grid instanceof HTMLElement)) throw new Error("no grid element");
    const bottomFade = grid.querySelector<HTMLElement>('[data-grid-pin-shadow="bottom"]:not([data-pinned])');
    if (!bottomFade) throw new Error("no bottom fade");
    // The overlay arm measures a fade that is on screen.
    await expect.poll(() => [getComputedStyle(bottomFade).display, getComputedStyle(bottomFade).visibility, getComputedStyle(bottomFade).opacity]).toEqual(["block", "visible", "1"]);
    const style = document.createElement("style");
    document.head.append(style);
    const samples: Record<Arm, number[]> = { off: [], overlay: [], mask: [] };
    try {
      for (let round = 0; round < 6; round++) {
        // Rotate the order, so no arm always runs right after another.
        for (const arm of [...ARM_ORDER.slice(round % ARM_ORDER.length), ...ARM_ORDER.slice(0, round % ARM_ORDER.length)]) {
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
    const steps = { off: median(samples.off), overlay: median(samples.overlay), mask: median(samples.mask) };
    console.log(`scroll-fade steps/s (median of 5, 240px/step): off=${steps.off.toFixed(1)} overlay=${steps.overlay.toFixed(1)} mask=${steps.mask.toFixed(1)}`);
    // Measured ratio 0.90-1.10 on a loaded machine; 0.8 catches a real style or layout cost.
    expect(steps.overlay / steps.off).toBeGreaterThanOrEqual(0.8);
  });
});
