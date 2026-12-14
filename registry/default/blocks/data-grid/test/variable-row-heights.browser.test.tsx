import { cdp, page, userEvent } from "vitest/browser";
import { afterEach, describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { DataGrid, type DataGridApi } from "../data-grid";
import { variableGeometry } from "../virtualization/row-geometry";
import { MAX_ROW_TRACKS } from "../virtualization/row-tracks";
import { makeRows, type Row } from "./perf-probe.test-helper";
import { cellAt, gridElement, mountedRows, rowAt, settle } from "./scroll-origin.test-helper";
import "@/app/global.css";
import { hasCdp } from "./engine.test-helper";

const HEIGHTS = [24, 61, 37, 90];
const heightOf = (i: number) => HEIGHTS[i % HEIGHTS.length]!;
const getRowHeight = (_row: Row, dataRowIndex: number) => heightOf(dataRowIndex);
const geometryOf = (count: number) => variableGeometry(count, heightOf, 36);

const columns = Array.from({ length: 5 }, (_, i) => ({
  id: `c${i}`,
  header: `Col ${i}`,
  accessorKey: "name" as const,
  type: "text" as const,
  width: 150,
}));

const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
const canvas = () => gridElement().querySelector<HTMLElement>("[data-grid-rows-canvas]")!;
const activeRow = () => Number(document.activeElement?.closest<HTMLElement>('[role="row"]')?.dataset["gridRowIndex"]);
const dataRowTop = () => rowAt(0).getBoundingClientRect().top - gridElement().getBoundingClientRect().top;

/** Mounts the grid and returns the px from the grid top to data row 0. */
async function mount(rowCount: number, options: { withHeights?: boolean; apiRef?: { current: DataGridApi<Row> | null }; rowHeightOf?: (row: Row, i: number) => number } = {}): Promise<number> {
  const { withHeights = true, apiRef, rowHeightOf = getRowHeight } = options;
  await render(
    <div style={{ height: 400, width: 800 }}>
      <DataGrid ref={apiRef} data={makeRows(rowCount)} columns={columns} getRowId={(r) => r.id} getRowHeight={withHeights ? rowHeightOf : undefined} className="h-100 w-200" />
    </div>,
  );
  await expect.element(page.getByRole("grid")).toBeInTheDocument();
  return dataRowTop();
}

/** Scrolls in steps of `stepPx`, a frame pair each, so the window and the grid origin follow like a real scroll. */
async function scrollToPx(target: number, stepPx = 1500) {
  const grid = gridElement();
  const direction = target >= grid.scrollTop ? 1 : -1;
  for (let top = grid.scrollTop + direction * stepPx; direction > 0 ? top < target : top > target; top += direction * stepPx) {
    grid.scrollTop = top;
    await frame();
    await frame();
  }
  grid.scrollTop = target;
  await settle();
}

type RowBox = { index: number; top: number; height: number };
const rowBoxes = (): RowBox[] => {
  const gridTop = gridElement().getBoundingClientRect().top;
  return mountedRows()
    .map((el) => {
      const rect = el.getBoundingClientRect();
      return { index: Number(el.dataset["gridRowIndex"]), top: rect.top - gridTop, height: rect.height };
    })
    .sort((a, b) => a.index - b.index);
};

/** Every mounted window row sits at `dataRowTop + offsetOf(row) - scrollTop` with its own height, so no gap or overlap exists. */
function expectRowsAtGeometry(rowCount: number, headerOffset: number, skip: ReadonlySet<number> = new Set()) {
  const geometry = geometryOf(rowCount);
  const scrollTop = gridElement().scrollTop;
  const rows = rowBoxes().filter((row) => !skip.has(row.index));
  expect(rows.length).toBeGreaterThan(3);
  for (const { index, top, height } of rows) {
    expect(Math.abs(top - (headerOffset + geometry.offsetOf(index) - scrollTop)), `row ${index} top`).toBeLessThan(0.02);
    expect(Math.abs(height - geometry.heightOf(index)), `row ${index} height`).toBeLessThan(0.02);
  }
}

describe("variable row heights: row tracks", () => {
  it("places each row at its prefix offset with its own height", async () => {
    expectRowsAtGeometry(2000, await mount(2000));
  });

  it("gives the canvas one whole-px track per row from the grid origin, at most the track bound", async () => {
    await mount(2000);
    const tracks = canvas().style.gridTemplateRows.split(" ");
    expect(tracks.length).toBe(MAX_ROW_TRACKS);
    expect(tracks.slice(0, HEIGHTS.length)).toEqual(HEIGHTS.map((h) => `${h}px`));
  });

  it("stops the tracks at the last row of a short grid", async () => {
    await mount(7);
    expect(canvas().style.gridTemplateRows.split(" ")).toHaveLength(7);
  });

  it("keeps the uniform canvas style without getRowHeight", async () => {
    await mount(2000, { withHeights: false });
    expect(canvas().getAttribute("style")).not.toContain("grid-template-rows");
    expect(canvas().style.gridAutoRows).toBe("36px");
  });
});

// scroll tests of up to 250 two-frame steps: a Linux WebKit frame takes about 33 ms
const SCROLL_TIMEOUT = { timeout: 60_000 };

describe("variable row heights: windowing and navigation", () => {
  it("keeps the rows at their offsets across a scroll through rebases", SCROLL_TIMEOUT, async () => {
    const headerOffset = await mount(20_000);
    for (const target of [9001, 60_000, 250_000, 120_000]) {
      await scrollToPx(target);
      expectRowsAtGeometry(20_000, headerOffset);
    }
  });

  it("reaches the last row at the end of 100k rows", async () => {
    const headerOffset = await mount(100_000);
    const grid = gridElement();
    expect(grid.scrollHeight).toBeGreaterThanOrEqual(geometryOf(100_000).total);
    grid.scrollTop = grid.scrollHeight;
    await settle();
    const last = rowAt(99_999);
    expect(last).not.toBeNull();
    expect(Math.abs(last.getBoundingClientRect().bottom - grid.getBoundingClientRect().bottom)).toBeLessThan(20);
    expectRowsAtGeometry(100_000, headerOffset);
  });

  it("keeps focus and the clamped line on a parked active row, in the borrowed track", SCROLL_TIMEOUT, async () => {
    const headerOffset = await mount(20_000);
    await userEvent.click(cellAt(2, "c1"));
    await scrollToPx(200_000);
    const parked = rowAt(2);
    expect(parked).not.toBeNull();
    expect(activeRow()).toBe(2);
    expect(parked.style.gridRowStart).toBe("1");
    const window = rowBoxes().filter((row) => row.index !== 2);
    const origin = window[0]!.index - (Number(rowAt(window[0]!.index).style.gridRowStart) - 1);
    expect(Math.abs(parked.getBoundingClientRect().height - heightOf(origin))).toBeLessThan(0.02);
    expect(parked.getBoundingClientRect().bottom).toBeLessThanOrEqual(gridElement().getBoundingClientRect().top + headerOffset);
    expectRowsAtGeometry(20_000, headerOffset, new Set([2]));
  });

  it("brings a parked active row into view when typing opens the editor", SCROLL_TIMEOUT, async () => {
    await mount(20_000);
    await userEvent.click(cellAt(3, "c1"));
    await scrollToPx(200_000);
    await userEvent.keyboard("a");
    await settle();
    const grid = gridElement();
    const input = grid.querySelector<HTMLInputElement>("input")!;
    const inside = input.getBoundingClientRect();
    const box = grid.getBoundingClientRect();
    expect(inside.top).toBeGreaterThanOrEqual(box.top - 1);
    expect(inside.bottom).toBeLessThanOrEqual(box.bottom + 1);
    expect(Math.abs(rowAt(3).getBoundingClientRect().height - heightOf(3))).toBeLessThan(0.02);
  });

  it("scrolls a far row fully into view through api.scrollTo", async () => {
    const apiRef = { current: null as DataGridApi<Row> | null };
    const headerOffset = await mount(100_000, { apiRef });
    apiRef.current!.scrollTo({ rowId: "row-77777", columnId: "c0" });
    await settle();
    const row = rowAt(77_777).getBoundingClientRect();
    const box = gridElement().getBoundingClientRect();
    expect(row.top).toBeGreaterThanOrEqual(box.top + headerOffset - 1);
    expect(row.bottom).toBeLessThanOrEqual(box.bottom + 1);
  });

  it("resolves the row under the pointer for a range drag across unequal rows", async () => {
    await mount(2000);
    const press = cellAt(1, "c1").getBoundingClientRect();
    const target = cellAt(3, "c2").getBoundingClientRect();
    const at = (x: number, y: number) => ({ bubbles: true, button: 0, pointerId: 1, pointerType: "mouse", clientX: x, clientY: y });
    cellAt(1, "c1").dispatchEvent(new PointerEvent("pointerdown", at(press.left + 5, press.top + 5)));
    // Near the bottom of the 90 px row 3: a uniform 36 px hit test resolves to a later row.
    document.dispatchEvent(new PointerEvent("pointermove", at(target.left + 5, target.bottom - 3)));
    await frame();
    await frame();
    document.dispatchEvent(new PointerEvent("pointerup", at(target.left + 5, target.bottom - 3)));
    await settle();
    const selectedRows = [...gridElement().querySelectorAll<HTMLElement>('[role="gridcell"][aria-selected="true"]')].map((cell) => Number(cell.closest<HTMLElement>('[role="row"]')!.dataset["gridRowIndex"]));
    expect(Math.min(...selectedRows)).toBe(1);
    expect(Math.max(...selectedRows)).toBe(3);
  });

  it("keeps the first visible row in place when a row above it grows", async () => {
    let grown = false;
    const apiRef = { current: null as DataGridApi<Row> | null };
    const headerOffset = await mount(20_000, { apiRef, rowHeightOf: (_row, i) => (grown && i === 5 ? 300 : heightOf(i)) });
    await scrollToPx(50_000);
    const before = rowBoxes().find((row) => row.top >= headerOffset - 1)!;
    grown = true;
    apiRef.current!.actions.refreshRowHeights();
    await settle();
    const after = rowBoxes().find((row) => row.index === before.index)!;
    expect(Math.abs(after.top - before.top)).toBeLessThan(0.02);
    expect(gridElement().scrollTop).toBeCloseTo(50_000 + 300 - heightOf(5), 0);
  });
});

// CDP emulation exists only in Chromium
describe.skipIf(!hasCdp)("variable row heights: frames and seams", () => {
  const viewport = { width: window.innerWidth, height: window.innerHeight, scale: window.devicePixelRatio };
  const pageViewport = () => ({ width: window.parent.innerWidth, height: window.parent.innerHeight });
  const pageBefore = pageViewport();
  afterEach(async () => {
    // A clear also drops the runner's viewport emulation on the shared page, which the runner never re-applies for later files.
    await cdp().send("Emulation.setDeviceMetricsOverride", { ...pageBefore, deviceScaleFactor: viewport.scale, mobile: false });
    expect({ width: window.innerWidth, height: window.innerHeight, scale: window.devicePixelRatio }).toEqual(viewport);
    expect(pageViewport()).toEqual(pageBefore);
  });

  it("never paints a frame between the old and the new layout when a row inside the tracks grows", async () => {
    let grown = false;
    const apiRef = { current: null as DataGridApi<Row> | null };
    await mount(2000, { apiRef, rowHeightOf: (_row, i) => (grown && i === 3 ? 140 : heightOf(i)) });
    const layout = () => rowBoxes().filter((row) => row.top < gridElement().clientHeight).map((row) => `${row.index}:${row.top}:${row.height}`).join(" ");
    const before = layout();
    const samples: string[] = [];
    let running = true;
    const tick = () => {
      if (!running) return;
      samples.push(layout());
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    grown = true;
    apiRef.current!.actions.refreshRowHeights();
    for (let i = 0; i < 8; i++) await frame();
    running = false;
    const after = layout();
    expect(after).not.toBe(before);
    expect(samples).toContain(after);
    const odd = samples.filter((sample) => sample !== before && sample !== after);
    expect(odd).toEqual([]);
    expect(samples.slice(samples.indexOf(after))).not.toContain(before);
  });

  it("never paints a shifted frame when a row above the scrolled viewport grows", async () => {
    let grown = false;
    const apiRef = { current: null as DataGridApi<Row> | null };
    await mount(20_000, { apiRef, rowHeightOf: (_row, i) => (grown && i === 5 ? 300 : heightOf(i)) });
    await scrollToPx(50_000);
    const layout = () => rowBoxes().filter((row) => row.top < gridElement().clientHeight && row.top + row.height > 0).map((row) => `${row.index}:${row.top}:${row.height}`).join(" ");
    const before = layout();
    const samples: string[] = [];
    let running = true;
    const tick = () => {
      if (!running) return;
      samples.push(layout());
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    grown = true;
    apiRef.current!.actions.refreshRowHeights();
    for (let i = 0; i < 8; i++) await frame();
    running = false;
    expect(gridElement().scrollTop).toBeCloseTo(50_000 + 300 - heightOf(5), 0);
    expect(samples.length).toBeGreaterThan(3);
    expect(samples.filter((sample) => sample !== before)).toEqual([]);
  });

  for (const deviceScaleFactor of [1.25, 1.5]) {
    it(`leaves no seam between rows at scale ${deviceScaleFactor}`, async () => {
      await cdp().send("Emulation.setDeviceMetricsOverride", { width: viewport.width, height: viewport.height, deviceScaleFactor, mobile: false });
      expect(window.devicePixelRatio).toBe(deviceScaleFactor);
      await mount(2000);
      await scrollToPx(4321);
      const rows = rowBoxes();
      for (let i = 1; i < rows.length; i++) {
        if (rows[i]!.index !== rows[i - 1]!.index + 1) continue;
        expect(Math.abs(rows[i]!.top - (rows[i - 1]!.top + rows[i - 1]!.height)), `seam above row ${rows[i]!.index}`).toBeLessThan(0.02);
        expect(Number.isInteger(rows[i]!.height), `row ${rows[i]!.index} height`).toBe(true);
      }
    });
  }
});
