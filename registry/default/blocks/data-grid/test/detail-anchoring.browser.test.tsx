import { page } from "vitest/browser";
import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { DataGrid, type DataGridApi } from "../data-grid";
import { makeRows, type Row } from "./perf-probe.test-helper";
import { gridElement, settle } from "./scroll-origin.test-helper";
import { detailRows } from "@/registry/default/blocks/data-grid/detail-rows";
import "@/app/global.css";

const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));

const columns = Array.from({ length: 4 }, (_, i) => ({ id: `c${i}`, header: `Col ${i}`, accessorKey: "name" as const, type: "text" as const, width: 150 }));

/** The view row at the top of the body and its screen top below the header. */
function firstVisible() {
  const grid = gridElement();
  const header = grid.querySelector('[role="columnheader"]')!.getBoundingClientRect().bottom;
  const rows = [...grid.querySelectorAll<HTMLElement>('[role="row"][data-grid-row-index]')]
    .map((el) => ({ row: Number(el.dataset["gridRowIndex"]), rect: el.getBoundingClientRect() }))
    .filter(({ rect }) => rect.bottom > header + 0.5)
    .sort((a, b) => a.rect.top - b.rect.top);
  return { row: rows[0]!.row, top: Math.round((rows[0]!.rect.top - header) * 100) / 100 };
}

async function scrollDeep(target: number) {
  const grid = gridElement();
  for (let top = 1500; top < target; top += 1500) {
    grid.scrollTop = top;
    await frame();
    await frame();
  }
  grid.scrollTop = target;
  await settle();
}

/** The record at the top of the body and its screen top below the header. */
function firstVisibleRecord() {
  const { row, top } = firstVisible();
  return { name: gridElement().querySelector(`[role="row"][data-grid-row-index="${row}"] [role="gridcell"]`)!.textContent, top };
}

const allRows = makeRows(2000);

function Grid({ apiRef, heights, data = allRows, tall }: { apiRef: { current: DataGridApi<Row> | null }; heights?: boolean; data?: Row[]; tall?: boolean }) {
  return (
    <div style={{ height: 400, width: 700 }}>
      <DataGrid ref={apiRef} data={data} columns={columns} getRowId={(r) => r.id} detailHeight={120} detail={detailRows} renderDetail={() => null} getRowHeight={heights ? (row) => (row.age % 2 ? (tall ? 80 : 50) : 36) : undefined} className="h-100" />
    </div>
  );
}

async function scrolledGrid(heights: boolean) {
  const apiRef = { current: null as DataGridApi<Row> | null };
  const screen = await render(<Grid apiRef={apiRef} heights={heights} />);
  await expect.element(page.getByRole("grid")).toBeInTheDocument();
  await scrollDeep(20_010);
  const before = firstVisibleRecord();
  expect(before.top).toBeLessThan(0);
  const index = Number(before.name!.slice("Person ".length));
  const aboveId = (offset: number) => `row-${index - offset}`;
  const toggle = async (rowId: string) => {
    apiRef.current!.actions.toggleDetail(rowId);
    await settle();
  };
  return { apiRef, screen, before, index, aboveId, toggle };
}

describe.each([
  ["uniform", false],
  ["variable", true],
] as const)("scroll anchoring with %s rows and detail rows above the viewport", (_name, heights) => {
  it("keeps the first visible record in place when one of two open details above it closes", async () => {
    const grid = await scrolledGrid(heights);
    await grid.toggle(grid.aboveId(8));
    await grid.toggle(grid.aboveId(4));
    expect(firstVisibleRecord()).toEqual(grid.before);
    await grid.toggle(grid.aboveId(8));
    expect(firstVisibleRecord()).toEqual(grid.before);
    await grid.screen.unmount();
  });

  it("keeps the first visible record in place when rows above it change height while a detail is open", async () => {
    const grid = await scrolledGrid(heights);
    await grid.toggle(grid.aboveId(4));
    await grid.screen.rerender(<Grid apiRef={grid.apiRef} heights tall />);
    await settle();
    expect(firstVisibleRecord()).toEqual(grid.before);
    await grid.screen.unmount();
  });

  // Anchoring keeps the view row, not the record: a delete above moves the next record into the first visible place.
  it("keeps the first visible view row in place when a row above it is deleted, also one with an open detail", async () => {
    const grid = await scrolledGrid(heights);
    await grid.toggle(grid.aboveId(4));
    const without = (...ids: string[]) => allRows.filter((row) => !ids.includes(row.id));
    const shifted = (by: number) => ({ name: `Person ${grid.index + by}`, top: grid.before.top });
    await grid.screen.rerender(<Grid apiRef={grid.apiRef} heights={heights} data={without(grid.aboveId(8))} />);
    await settle();
    expect(firstVisibleRecord()).toEqual(shifted(1));
    await grid.screen.rerender(<Grid apiRef={grid.apiRef} heights={heights} data={without(grid.aboveId(8), grid.aboveId(4))} />);
    await settle();
    expect(firstVisibleRecord()).toEqual(shifted(2));
    await grid.screen.unmount();
  });
});

describe("scroll anchoring across uniform and variable rows", () => {
  it("keeps the first visible row in place on the first open and the last close above the viewport", async () => {
    const apiRef = { current: null as DataGridApi<Row> | null };
    await render(<Grid apiRef={apiRef} />);
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    await scrollDeep(20_010);
    const before = firstVisible();
    expect(before.top).toBeLessThan(0);
    apiRef.current!.actions.toggleDetail(`row-${before.row - 5}`);
    await settle();
    expect(apiRef.current!.store.getState().rowGeometry.uniform).toBeNull();
    expect(firstVisible()).toEqual(before);
    expect(gridElement().scrollTop).toBe(20_010 + 120);
    apiRef.current!.actions.toggleDetail(`row-${before.row - 5}`);
    await settle();
    expect(apiRef.current!.store.getState().rowGeometry.uniform).not.toBeNull();
    expect(firstVisible()).toEqual(before);
    expect(gridElement().scrollTop).toBe(20_010);
  });

  it("keeps the first visible row in place when getRowHeight turns on and off", async () => {
    const apiRef = { current: null as DataGridApi<Row> | null };
    const screen = await render(<Grid apiRef={apiRef} />);
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    await scrollDeep(20_010);
    const before = firstVisible();
    await screen.rerender(<Grid apiRef={apiRef} heights />);
    await settle();
    expect(firstVisible()).toEqual(before);
    await screen.rerender(<Grid apiRef={apiRef} />);
    await settle();
    expect(firstVisible()).toEqual(before);
  });
});
