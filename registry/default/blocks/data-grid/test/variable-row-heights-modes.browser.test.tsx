import { page, userEvent } from "vitest/browser";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { DataGrid, type DataGridApi } from "../data-grid";
import { useDataGridPinnedRows } from "@/registry/default/blocks/data-grid-pinned-rows/data-grid-pinned-rows";
import { MAX_ROW_TRACKS } from "../virtualization/row-tracks";
import { makeRows, type Row } from "./perf-probe.test-helper";
import { cellAt, rowAt, settle } from "./scroll-origin.test-helper";
import { treeData } from "@/registry/default/blocks/data-grid/tree-data";
import "@/app/global.css";

const HEIGHTS = [24, 61, 37, 90];
const heightOf = (i: number) => HEIGHTS[i % HEIGHTS.length]!;
const getRowHeight = (_row: Row, dataRowIndex: number) => heightOf(dataRowIndex);
const ROW_HEIGHT = 36;

const columns = Array.from({ length: 5 }, (_, i) => ({
  id: `c${i}`,
  header: `Col ${i}`,
  accessorKey: "name" as const,
  type: "text" as const,
  width: 150,
}));

// A tree renders as a treegrid.
const gridElement = () => document.querySelector<HTMLElement>('[role="grid"], [role="treegrid"]')!;
const mountedRows = () => [...gridElement().querySelectorAll<HTMLElement>('[role="row"][data-grid-row-index]')];
const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
const canvas = () => gridElement().querySelector<HTMLElement>("[data-grid-rows-canvas]")!;
const gridTop = () => gridElement().getBoundingClientRect().top;
/** The data row index of a mounted row, read from its "Person <i>" text. */
const dataIndexOf = (row: HTMLElement) => Number(/Person (\d+)/.exec(row.textContent ?? "")?.[1]);
const boxOf = (row: HTMLElement) => {
  const rect = row.getBoundingClientRect();
  return { top: rect.top - gridTop(), bottom: rect.bottom - gridTop(), height: rect.height };
};
const byViewIndex = () => [...mountedRows()].sort((a, b) => Number(a.dataset["gridRowIndex"]) - Number(b.dataset["gridRowIndex"]));

/** Consecutive mounted view rows touch: no gap and no overlap. */
function expectContiguous(rows: readonly HTMLElement[]) {
  for (let i = 1; i < rows.length; i++) {
    if (Number(rows[i]!.dataset["gridRowIndex"]) !== Number(rows[i - 1]!.dataset["gridRowIndex"]) + 1) continue;
    expect(Math.abs(boxOf(rows[i]!).top - boxOf(rows[i - 1]!).bottom)).toBeLessThan(0.02);
  }
}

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

async function mount(props: Record<string, unknown> = {}, rowCount = 2000) {
  await render(
    <div style={{ height: 400, width: 800 }}>
      <DataGrid data={makeRows(rowCount)} columns={columns} getRowId={(r: Row) => r.id} getRowHeight={getRowHeight} className="h-100 w-200" {...props} />
    </div>,
  );
  await expect.poll(() => mountedRows().length).toBeGreaterThan(0);
}

describe("variable row heights across grid modes", () => {
  it("places the rows and resolves a range drag in RTL", async () => {
    await mount({ direction: "rtl" });
    const rows = byViewIndex();
    expectContiguous(rows);
    for (const row of rows) expect(Math.abs(boxOf(row).height - heightOf(Number(row.dataset["gridRowIndex"])))).toBeLessThan(0.02);
    const press = cellAt(1, "c1").getBoundingClientRect();
    const target = cellAt(3, "c2").getBoundingClientRect();
    const at = (x: number, y: number) => ({ bubbles: true, button: 0, pointerId: 1, pointerType: "mouse", clientX: x, clientY: y });
    cellAt(1, "c1").dispatchEvent(new PointerEvent("pointerdown", at(press.right - 5, press.top + 5)));
    document.dispatchEvent(new PointerEvent("pointermove", at(target.right - 5, target.bottom - 3)));
    await frame();
    await frame();
    document.dispatchEvent(new PointerEvent("pointerup", at(target.right - 5, target.bottom - 3)));
    await settle();
    const selected = [...gridElement().querySelectorAll<HTMLElement>('[role="gridcell"][aria-selected="true"]')];
    expect(new Set(selected.map((cell) => cell.closest<HTMLElement>('[role="row"]')!.dataset["gridRowIndex"]))).toEqual(new Set(["1", "2", "3"]));
    expect(new Set(selected.map((cell) => cell.dataset["columnId"]))).toEqual(new Set(["c1", "c2"]));
  });

  it("keeps the pinned bands at rowHeight with the data rows between them", async () => {
    function Pinned() {
      const { plugin } = useDataGridPinnedRows({ topRows: [makeRows(1)[0]], bottomRows: [makeRows(1)[0]] });
      return (
        <div style={{ height: 400, width: 800 }}>
          <DataGrid data={makeRows(2000)} columns={columns} getRowId={(r: Row) => r.id} getRowHeight={getRowHeight} plugins={[plugin]} className="h-100 w-200" />
        </div>
      );
    }
    await render(<Pinned />);
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    const band = (position: "top" | "bottom") => gridElement().querySelector<HTMLElement>(`[data-grid-pinned-row-band="${position}"] [role="row"]`)!;
    expect(boxOf(band("top")).height).toBeCloseTo(ROW_HEIGHT, 1);
    expect(boxOf(band("bottom")).height).toBeCloseTo(ROW_HEIGHT, 1);
    expect(Math.abs(boxOf(rowAt(0)).top - boxOf(band("top")).bottom)).toBeLessThan(0.02);
    expectContiguous(byViewIndex());
    const grid = gridElement();
    grid.scrollTop = grid.scrollHeight;
    await settle();
    expect(Math.abs(boxOf(rowAt(1999)).bottom - boxOf(band("bottom")).top)).toBeLessThan(0.02);
    expectContiguous(byViewIndex());
  });

  it("gives group rows rowHeight and their data rows getRowHeight", async () => {
    const grouped = [...columns, { id: "age", header: "Age", accessorKey: "age" as const, type: "number" as const, width: 100 }];
    await mount({ columns: grouped, groupBy: ["age"], defaultExpanded: { mode: "expanded", ids: [] } });
    const rows = byViewIndex();
    const groups = rows.filter((row) => row.hasAttribute("data-grid-group-row"));
    expect(groups.length).toBeGreaterThan(0);
    for (const row of groups) expect(boxOf(row).height).toBeCloseTo(ROW_HEIGHT, 1);
    const dataRows = rows.filter((row) => !row.hasAttribute("data-grid-group-row"));
    expect(dataRows.length).toBeGreaterThan(3);
    for (const row of dataRows) expect(Math.abs(boxOf(row).height - heightOf(dataIndexOf(row)))).toBeLessThan(0.02);
    expectContiguous(rows);
  });

  it("gives tree rows their getRowHeight", async () => {
    const tree = makeRows(500).map((row, i) => ({ ...row, parent: i % 10 === 0 ? null : `row-${i - (i % 10)}` }));
    await render(
      <div style={{ height: 400, width: 800 }}>
        <DataGrid data={tree} columns={columns} getRowId={(r) => r.id} tree={treeData} getParentId={(r) => r.parent} getRowHeight={(_row, i) => heightOf(i)} defaultExpanded={{ mode: "expanded", ids: [] }} className="h-100 w-200" />
      </div>,
    );
    await expect.element(page.getByRole("treegrid")).toBeInTheDocument();
    const rows = byViewIndex();
    expect(rows.length).toBeGreaterThan(3);
    for (const row of rows) expect(Math.abs(boxOf(row).height - heightOf(dataIndexOf(row)))).toBeLessThan(0.02);
    expectContiguous(rows);
  });

  // a full parallel WebKit run took more than the default 15 s for the deep scroll
  it("parks an active row below the window at the last grid line, in the borrowed track, inside the track bound", { timeout: 60_000 }, async () => {
    await mount({}, 20_000);
    await scrollToPx(200_000);
    const middle = byViewIndex()[5]!;
    const active = Number(middle.dataset["gridRowIndex"]);
    await userEvent.click(middle.querySelector<HTMLElement>('[role="gridcell"][data-column-id="c1"]')!);
    await scrollToPx(190_000);
    const parked = rowAt(active);
    expect(Number(canvas().dataset["gridWindowEnd"])).toBeLessThan(active - 96);
    const windowRow = byViewIndex().find((row) => row !== parked)!;
    const origin = Number(windowRow.dataset["gridRowIndex"]) - Number(windowRow.style.gridRowStart) + 1;
    const line = Number(parked.style.gridRowStart);
    expect(line).toBe(Number(canvas().dataset["gridWindowEnd"]) - origin + 96);
    expect(line).toBeLessThanOrEqual(MAX_ROW_TRACKS);
    expect(canvas().style.gridTemplateRows.split(" ").length).toBeGreaterThanOrEqual(line);
    expect(Math.abs(boxOf(parked).height - heightOf(origin + line - 1))).toBeLessThan(0.02);
    expect(boxOf(parked).top).toBeGreaterThanOrEqual(gridElement().clientHeight);
    expect(Number(document.activeElement?.closest<HTMLElement>('[role="row"]')?.dataset["gridRowIndex"])).toBe(active);
  });

  it("keeps the scroll still on arrow keys inside a row taller than the viewport", async () => {
    await mount({ getRowHeight: (_row: Row, i: number) => (i === 3 ? 600 : heightOf(i)) });
    const dataTop = boxOf(rowAt(0)).top;
    await userEvent.click(cellAt(3, "c0"));
    const tops: number[] = [];
    for (const key of ["{ArrowRight}", "{ArrowRight}", "{ArrowLeft}", "{ArrowRight}", "{ArrowLeft}"]) {
      await userEvent.keyboard(key);
      await settle();
      tops.push(gridElement().scrollTop);
    }
    expect(new Set(tops).size).toBe(1);
    // The data viewport lies inside the tall row.
    expect(boxOf(rowAt(3)).top).toBeLessThanOrEqual(dataTop + 1);
    expect(boxOf(rowAt(3)).bottom).toBeGreaterThanOrEqual(gridElement().clientHeight - 1);
  });

  it("pages by the viewport height without the header and a pinned-bottom band", async () => {
    function Pinned() {
      const { plugin } = useDataGridPinnedRows({ bottomRows: [makeRows(1)[0]] });
      return (
        <div style={{ height: 400, width: 800 }}>
          <DataGrid data={makeRows(20_000)} columns={columns} getRowId={(r: Row) => r.id} getRowHeight={getRowHeight} plugins={[plugin]} className="h-100 w-200" />
        </div>
      );
    }
    // The row that holds px `y` from data row 0.
    const rowAtY = (y: number) => {
      let row = 0;
      for (let top = heightOf(0); top <= y; top += heightOf(++row));
      return row;
    };
    const offsetOf = (row: number) => Array.from({ length: row }, (_, i) => heightOf(i)).reduce((sum, h) => sum + h, 0);
    await render(<Pinned />);
    await expect.poll(() => mountedRows().length).toBeGreaterThan(0);
    await userEvent.click(cellAt(0, "c1"));
    const bottomBand = gridElement().querySelector<HTMLElement>('[data-grid-pinned-row-band="bottom"] [role="row"]')!;
    const page = gridElement().clientHeight - boxOf(rowAt(0)).top - boxOf(bottomBand).height;
    expect(page).toBeLessThan(gridElement().clientHeight - ROW_HEIGHT);
    const down = rowAtY(page);
    await userEvent.keyboard("{PageDown}");
    await settle();
    expect(Number(document.activeElement?.closest<HTMLElement>('[role="row"]')?.dataset["gridRowIndex"])).toBe(down);
    // PageUp lands on the first row whose top is at or below one page up.
    const target = offsetOf(down) - page;
    const above = rowAtY(target);
    const up = Math.max(0, Math.min(down - 1, offsetOf(above) < target ? above + 1 : above));
    await userEvent.keyboard("{PageUp}");
    await settle();
    expect(Number(document.activeElement?.closest<HTMLElement>('[role="row"]')?.dataset["gridRowIndex"])).toBe(up);
  });

  it("keeps the first visible row in place when a row above it shrinks at the end of the scroll range", async () => {
    let shrunk = false;
    const apiRef = { current: null as DataGridApi<Row> | null };
    await mount({ ref: apiRef, getRowHeight: (_row: Row, i: number) => (shrunk && i === 5 ? 20 : heightOf(i)) }, 20_000);
    const grid = gridElement();
    const dataTop = boxOf(rowAt(0)).top;
    grid.scrollTop = grid.scrollHeight;
    await settle();
    const first = byViewIndex().find((row) => boxOf(row).top >= dataTop - 1)!;
    const index = first.dataset["gridRowIndex"]!;
    const before = { top: boxOf(first).top, scrollTop: grid.scrollTop };
    shrunk = true;
    apiRef.current!.actions.refreshRowHeights();
    await settle();
    const after = gridElement().querySelector<HTMLElement>(`[role="row"][data-grid-row-index="${index}"]`)!;
    expect(Math.abs(boxOf(after).top - before.top)).toBeLessThan(0.02);
    expect(grid.scrollTop).toBeCloseTo(before.scrollTop - (heightOf(5) - 20), 0);
  });

  it("keeps an api.scrollTo when a row above the old first visible row grows in the same task", async () => {
    let grown = false;
    const apiRef = { current: null as DataGridApi<Row> | null };
    await mount({ ref: apiRef, getRowHeight: (_row: Row, i: number) => (grown && i === 5 ? 300 : heightOf(i)) }, 20_000);
    await scrollToPx(50_000);
    apiRef.current!.scrollTo({ rowId: "row-15000", columnId: "c0" });
    grown = true;
    apiRef.current!.actions.refreshRowHeights();
    await settle();
    const target = rowAt(15_000);
    expect(target).not.toBeNull();
    expect(boxOf(target).top).toBeGreaterThanOrEqual(-1);
    expect(boxOf(target).bottom).toBeLessThanOrEqual(gridElement().clientHeight + 1);
  });

  it("grows the pressed row through a new inline getRowHeight, without refreshRowHeights", async () => {
    const rows = makeRows(100);
    let grow: (id: string) => void = () => {};
    function ShowMore() {
      const [tall, setTall] = useState<ReadonlySet<string>>(new Set());
      grow = (id) => setTall((ids) => new Set([...ids, id]));
      return (
        <div style={{ height: 400, width: 800 }}>
          <DataGrid data={rows} columns={columns} getRowId={(r) => r.id} getRowHeight={(row: Row) => (tall.has(row.id) ? 120 : ROW_HEIGHT)} className="h-full" />
        </div>
      );
    }
    await render(<ShowMore />);
    await expect.poll(() => mountedRows().length).toBeGreaterThan(1);
    // Row 1 is not among the 32 evenly spaced samples of 100 rows.
    await userEvent.click(cellAt(1, "c0"));
    grow(rows[1]!.id);
    await expect.poll(() => boxOf(rowAt(1)).height).toBe(120);
  });
});
