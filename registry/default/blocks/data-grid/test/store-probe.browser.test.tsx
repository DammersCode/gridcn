import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { DataGridBody, DataGridHeader, DataGridProvider, DataGridRoot } from "../data-grid";
import type { RowMarkersMode } from "../types";
import { columns, makeRows } from "./perf-probe.test-helper";
import { InstrumentedStoreProbe, type StoreProbeReading } from "./store-instrumentation.test-helper";
import "@/app/global.css";

// Measured marginal: 1 with three columns (three row subscriptions per row; a cell adds none).
const MAX_LISTENERS_PER_CELL = 1;
// A row subscribes for its row object and its cell state; the marker cell reads both from the row.
const MAX_LISTENERS_PER_MARKED_ROW = 2;

async function mountAndMeasure(rowCount: number, rowMarkers: RowMarkersMode = "none") {
  let probe: StoreProbeReading | undefined;
  const screen = await render(
    <DataGridProvider data={makeRows(rowCount)} columns={columns.slice(0, 3)} getRowId={(r) => r.id} rowMarkers={rowMarkers}>
      <InstrumentedStoreProbe onReady={(p) => { probe = p; }} />
      <div style={{ height: 600 }}><DataGridRoot>
        <DataGridHeader />
        <DataGridBody />
      </DataGridRoot></div>
    </DataGridProvider>,
  );
  const cellCount = () => screen.container.querySelectorAll('[role="gridcell"]').length;
  try {
    let previous = -1;
    await expect.poll(() => {
      const current = cellCount();
      const stable = current > 0 && current === previous;
      previous = current;
      return stable;
    }).toBe(true);
    if (!probe) throw new Error("store probe never reported");
    const rows = screen.container.querySelectorAll('[role="row"][data-grid-row-index]').length;
    return { cells: cellCount(), rows, live: probe.liveListeners() };
  } finally {
    probe?.restore();
    await screen.unmount();
  }
}

describe("store subscriptions per mounted cell", () => {
  it("adds no more than the measured listeners per extra cell", async () => {
    const small = await mountAndMeasure(5);
    const large = await mountAndMeasure(10);
    const perCell = (large.live - small.live) / (large.cells - small.cells);
    console.info(`store-probe: small=${small.cells} cells/${small.live} listeners, large=${large.cells} cells/${large.live} listeners, marginal perCell=${perCell}`);
    expect(large.cells).toBeGreaterThan(small.cells);
    expect(perCell).toBeLessThanOrEqual(MAX_LISTENERS_PER_CELL);
  });
});

describe("store subscriptions per mounted row with row markers", () => {
  it.each(["checkbox", "both"] as const)("adds no more than the measured listeners per extra row (%s)", async (mode) => {
    const small = await mountAndMeasure(5, mode);
    const large = await mountAndMeasure(10, mode);
    const perRow = (large.live - small.live) / (large.rows - small.rows);
    console.info(`store-probe ${mode}: small=${small.rows} rows/${small.live} listeners, large=${large.rows} rows/${large.live} listeners, marginal perRow=${perRow}`);
    expect(large.rows).toBeGreaterThan(small.rows);
    expect(perRow).toBeLessThanOrEqual(MAX_LISTENERS_PER_MARKED_ROW);
  });
});
