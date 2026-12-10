import { page, userEvent } from "vitest/browser";
import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { DataGridBody, DataGridHeader, DataGridProvider, DataGridRoot, defineColumns, useDataGridApi, type DataGridApi } from "@/registry/default/blocks/data-grid/data-grid";
import "@/app/global.css";

type Row = { id: string } & Record<string, string>;
const ids = Array.from({ length: 12 }, (_, i) => `c${i}`);
const columns = defineColumns<Row>()(
  ids.map((id) => (id === "c2" ? { id, header: id, accessorKey: id, type: "select" as const, width: 140, options: { choices: ["a", "b"] } } : { id, header: id, accessorKey: id, type: "text" as const, width: 140 })),
);
const rows = Array.from({ length: 100 }, (_, r) => Object.fromEntries([["id", `r${r}`], ...ids.map((id) => [id, `${id}-${r}`])]) as Row);
const cellEl = (row: number, col: number) => document.querySelector<HTMLElement>(`[role=row][aria-rowindex="${row + 2}"] [role=gridcell][aria-colindex="${col + 1}"]`)!;
const grid = () => document.querySelector<HTMLElement>("[role=grid]")!;
const settle = () => new Promise((resolve) => setTimeout(resolve, 150));
const editorOf = (row: number, col: number) => document.activeElement?.closest("[role=gridcell]") === cellEl(row, col);

let endPinned = false;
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
  const right = endPinned ? cellEl(row, 11).getBoundingClientRect().left : box.left + grid().clientLeft + grid().clientWidth;
  const top = document.querySelector("[role=columnheader]")!.getBoundingClientRect().bottom;
  return { x: Math.max(0, Math.round(Math.max(left - cell.left, cell.right - right))), y: Math.max(0, Math.round(Math.max(top - cell.top, cell.bottom - (box.top + grid().clientTop + grid().clientHeight)))) };
}

async function mount(options: { endPin?: boolean } = {}) {
  await page.viewport(1280, 800); // the page itself must not scroll or push a popup aside
  endPinned = options.endPin ?? false;
  await render(
    <div style={{ width: 600 }}>
      <DataGridProvider data={rows} columns={columns} getRowId={(r) => r.id} defaultColumnLayout={{ widths: {}, order: ids, pins: endPinned ? { c0: "start", c11: "end" } : { c0: "start" }, hidden: [] }}>
        <DataGridRoot className="h-[300px]">
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
        <Probe />
      </DataGridProvider>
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
        await settle();
        if (axis !== "down") expect(hidden(1, 1).x).toBeGreaterThan(0);
        if (axis !== "sideways") expect(hidden(1, 1).y).toBeGreaterThan(0);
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
        await settle();
        const row = spot.row >= 0 ? spot.row : Array.from({ length: 20 }, (_, r) => r).find((r) => hidden(r, col).y > 0)!;
        const before = hidden(row, col);
        expect(before.x + before.y).toBeGreaterThan(0);
        const cell = cellEl(row, col);
        const position = { x: at[0], y: at[1] };
        if (first === "after a click") {
          await userEvent.click(cell, { position });
          await settle();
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
    await settle();
    expect(hidden(1, 2).x).toBeGreaterThan(0);
    await userEvent.dblClick(cellEl(1, 2), { position: { x: 130, y: 10 } });
    await expect.poll(() => hidden(1, 2)).toEqual({ x: 0, y: 0 });
    const box = () => (document.querySelector("[data-slot=select-content]") ?? document.querySelector("[role=listbox]")?.parentElement)?.getBoundingClientRect();
    await expect.poll(() => box()?.height ?? 0).toBeGreaterThan(0);
    await settle();
    expect(Math.abs(box()!.left - cellEl(1, 2).querySelector("[role=combobox]")!.getBoundingClientRect().left)).toBeLessThan(2);
  });

  it("actions.startEditing from code", async () => {
    await mount();
    grid().scrollTo({ left: 900, top: 1500 });
    await settle();
    api!.actions.startEditing({ rowId: "r1", columnId: "c1" });
    await expect.poll(() => cellEl(1, 1) && editorOf(1, 1)).toBe(true);
    await expect.poll(() => hidden(1, 1)).toEqual({ x: 0, y: 0 });
  });
});
