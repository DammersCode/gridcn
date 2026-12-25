import { page, userEvent } from "vitest/browser";
import { afterEach, describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { DataGridBody, DataGridHeader, DataGridProvider, DataGridRoot, defineColumns, useDataGridApi, type DataGridApi } from "@/registry/default/blocks/data-grid/data-grid";
import { useDataGridPinnedRows } from "@/registry/default/blocks/data-grid-pinned-rows/data-grid-pinned-rows";
import { stableJson, untilStable } from "@/registry/default/blocks/data-grid/test/frame-wait.test-helper";
import "@/app/global.css";

type Row = { id: string } & Record<string, string>;
const ids = Array.from({ length: 12 }, (_, i) => `c${i}`);
const columns = defineColumns<Row>()(
  ids.map((id) => (id === "c2" ? { id, header: id, accessorKey: id, type: "select" as const, width: 140, options: { choices: ["a", "b"] } } : { id, header: id, accessorKey: id, type: "text" as const, width: 140 })),
);
const rows = Array.from({ length: 100 }, (_, r) => Object.fromEntries([["id", `r${r}`], ...ids.map((id) => [id, `${id}-${r}`])]) as Row);
const cellEl = (row: number, col: number) => document.querySelector<HTMLElement>(`[role=row][aria-rowindex="${row + 2}"] [role=gridcell][aria-colindex="${col + 1}"]`)!;
const grid = () => document.querySelector<HTMLElement>("[role=grid]")!;
const editorOf = (row: number, col: number) => document.activeElement?.closest("[role=gridcell]") === cellEl(row, col);

let endPinned = false;
let bottomRow = false;
const TOTALS = Object.fromEntries([["id", "total"], ...ids.map((id) => [id, "sum"])]) as Row;
afterEach(() => page.viewport(414, 896));
let api: DataGridApi<Row> | null = null;

function Probe() {
  api = useDataGridApi<Row>();
  return null;
}

/** Pixels of the cell hidden behind the viewport edges, the header or a pinned column. */
function hidden(row: number, col: number): { x: number; y: number } {
  const cell = cellEl(row, col).getBoundingClientRect();
  const box = grid().getBoundingClientRect();
  const left = cellEl(row, 0).getBoundingClientRect().right;
  const right = endPinned ? cellEl(row, 11).getBoundingClientRect().left + 1 /* its start line lies on the end line before it */ : box.left + grid().clientLeft + grid().clientWidth;
  const top = document.querySelector("[role=columnheader]")!.getBoundingClientRect().bottom;
  const bottom = bottomRow ? cellEl(rows.length, 0).getBoundingClientRect().top : box.top + grid().clientTop + grid().clientHeight;
  return { x: Math.max(0, Math.round(Math.max(left - cell.left, cell.right - right))), y: Math.max(0, Math.round(Math.max(top - cell.top, cell.bottom - bottom))) };
}

function Grid() {
  const { plugin } = useDataGridPinnedRows({ bottomRows: bottomRow ? [TOTALS] : [] });
  return (
    <DataGridProvider data={rows} columns={columns} getRowId={(r) => r.id} plugins={[plugin]} defaultColumnLayout={{ widths: {}, order: ids, pins: endPinned ? { c0: "start", c11: "end" } : { c0: "start" }, hidden: [] }}>
      <DataGridRoot className="h-[300px]">
        <DataGridHeader />
        <DataGridBody />
      </DataGridRoot>
      <Probe />
    </DataGridProvider>
  );
}

async function mount(options: { endPin?: boolean; pinBottom?: boolean } = {}) {
  await page.viewport(1280, 800); // the page itself must not scroll or push a popup aside
  endPinned = options.endPin ?? false;
  bottomRow = options.pinBottom ?? false;
  await render(
    <div style={{ width: 600 }}>
      <Grid />
    </div>,
  );
  await expect.poll(() => cellEl(0, 1)).toBeTruthy();
}

describe("starting an edit scrolls the cell into view", () => {
  for (const [name, keys] of [["F2", "{F2}"], ["Enter", "{Enter}"], ["typing", "x"]] as const) {
    for (const [axis, left, top] of [["sideways", 90, 0], ["down", 0, 100], ["far", 900, 1500]] as const) {
      it(`${name}, scrolled ${axis}`, async () => {
        await mount();
        await userEvent.click(cellEl(1, 1));
        grid().scrollTo({ left, top });
        if (axis !== "down") await expect.poll(() => hidden(1, 1).x).toBeGreaterThan(0);
        if (axis !== "sideways") await expect.poll(() => hidden(1, 1).y).toBeGreaterThan(0);
        await userEvent.keyboard(keys);
        await expect.poll(() => document.querySelector("[role=gridcell] input")).toBeTruthy();
        await expect.poll(() => hidden(1, 1)).toEqual({ x: 0, y: 0 });
      });
    }
  }

  // `at` is a point on the part of the cell that still shows
  const clipped = [
    { name: "at the right edge", col: 4, row: 1, left: 0, top: 0, endPin: false, at: [10, 10] },
    { name: "under the start-pinned column", col: 1, row: 1, left: 80, top: 0, endPin: false, at: [130, 10] },
    { name: "under the end-pinned column", col: 3, row: 1, left: 0, top: 0, endPin: true, at: [10, 10] },
    { name: "under the header", col: 1, row: 0, left: 0, top: 20, endPin: false, at: [10, 28] },
    { name: "at the bottom edge", col: 1, row: -1, left: 0, top: 0, endPin: false, at: [10, 4] },
  ] as const;
  for (const { name, col, left, top, endPin, at, ...spot } of clipped) {
    for (const first of ["as it is", "after a click"] as const) {
      it(`double click on a cell clipped ${name}, ${first}`, async () => {
        await mount({ endPin });
        grid().scrollTo({ left, top });
        const clippedRow = () => (spot.row >= 0 ? spot.row : Array.from({ length: 20 }, (_, r) => r).find((r) => hidden(r, col).y > 0));
        await expect.poll(() => { const r = clippedRow(); return r === undefined ? 0 : hidden(r, col).x + hidden(r, col).y; }).toBeGreaterThan(0);
        const row = clippedRow()!;
        const cell = cellEl(row, col);
        const position = { x: at[0], y: at[1] };
        if (first === "after a click") {
          await userEvent.click(cell, { position });
          await expect.poll(() => api!.store.getState().activeCell).toEqual({ row, col });
          await stableJson(() => hidden(row, col));
        }
        await userEvent.dblClick(cell, { position });
        await expect.poll(() => editorOf(row, col)).toBe(true);
        await expect.poll(() => hidden(row, col)).toEqual({ x: 0, y: 0 });
      });
    }
  }

  it("double click on a clipped select cell keeps its list open at the cell", async () => {
    await mount();
    grid().scrollTo({ left: 220 });
    await expect.poll(() => hidden(1, 2).x).toBeGreaterThan(0);
    await userEvent.dblClick(cellEl(1, 2), { position: { x: 130, y: 10 } });
    await expect.poll(() => hidden(1, 2)).toEqual({ x: 0, y: 0 });
    const box = () => (document.querySelector("[data-slot=select-content]") ?? document.querySelector("[role=listbox]")?.parentElement)?.getBoundingClientRect();
    await expect.poll(() => box()?.height ?? 0).toBeGreaterThan(0);
    const offset = () => Math.abs(box()!.left - cellEl(1, 2).querySelector("[role=combobox]")!.getBoundingClientRect().left);
    await expect.poll(offset).toBeLessThan(2);
    await untilStable(() => box()!.left);
    expect(offset()).toBeLessThan(2);
  });

  it("double click on a select cell clipped under the header opens its list at the cell", async () => {
    await mount();
    grid().scrollTo({ top: 20 });
    await expect.poll(() => hidden(0, 2).y).toBeGreaterThan(0);
    await userEvent.dblClick(cellEl(0, 2), { position: { x: 10, y: 28 } });
    await expect.poll(() => hidden(0, 2)).toEqual({ x: 0, y: 0 });
    const box = () => document.querySelector("[role=listbox]")?.parentElement?.parentElement?.getBoundingClientRect();
    await expect.poll(() => box()?.height ?? 0).toBeGreaterThan(0);
    const offset = () => Math.abs(box()!.top - cellEl(0, 2).querySelector("[role=combobox]")!.getBoundingClientRect().top);
    await expect.poll(offset).toBeLessThan(4);
    await untilStable(() => box()!.top);
    expect(offset()).toBeLessThan(4);
  });

  for (const way of ["F2", "double click"] as const) {
    it(`${way} on a cell clipped under a pinned bottom row`, async () => {
      await mount({ pinBottom: true });
      const row = Array.from({ length: 20 }, (_, r) => r).find((r) => hidden(r, 1).y > 0)!;
      if (way === "F2") await userEvent.click(cellEl(row - 1, 1)).then(() => userEvent.keyboard("{ArrowDown}"));
      if (way === "F2") grid().scrollTo({ top: 0 });
      await expect.poll(() => hidden(row, 1).y).toBeGreaterThan(0);
      if (way === "F2") await userEvent.keyboard("{F2}");
      else await userEvent.dblClick(cellEl(row, 1), { position: { x: 10, y: 4 } });
      await expect.poll(() => editorOf(row, 1)).toBe(true);
      await expect.poll(() => hidden(row, 1)).toEqual({ x: 0, y: 0 });
    });
  }

  for (const [name, col, keys] of [["F2 on the start-pinned column", 0, "{F2}"], ["F2 on the end-pinned column", 11, "{F2}"], ["ArrowDown in the start-pinned column", 0, "{ArrowDown}"]] as const) {
    it(`${name} keeps the sideways scroll`, async () => {
      await mount({ endPin: true });
      await userEvent.click(cellEl(1, col));
      grid().scrollTo({ left: 80 });
      await expect.poll(() => grid().scrollLeft).toBe(80);
      await userEvent.keyboard(keys);
      if (keys === "{F2}") await expect.poll(() => editorOf(1, col)).toBe(true);
      else await expect.poll(() => cellEl(2, col).hasAttribute("data-active")).toBe(true);
      await stableJson(() => grid().scrollLeft);
      expect(grid().scrollLeft).toBe(80);
    });
  }

  it("actions.startEditing from code", async () => {
    await mount();
    grid().scrollTo({ left: 900, top: 1500 });
    await expect.poll(() => cellEl(1, 1)).toBeNull();
    api!.actions.startEditing({ rowId: "r1", columnId: "c1" });
    await expect.poll(() => cellEl(1, 1) && editorOf(1, 1)).toBe(true);
    await expect.poll(() => hidden(1, 1)).toEqual({ x: 0, y: 0 });
  });
});
