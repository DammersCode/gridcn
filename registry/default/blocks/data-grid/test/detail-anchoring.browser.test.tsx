import { page } from "vitest/browser";
import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { DataGrid, type DataGridApi } from "../data-grid";
import { makeRows, type Row } from "./perf-probe.test-helper";
import { gridElement, settle } from "./scroll-origin.test-helper";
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

function Grid({ apiRef, heights }: { apiRef: { current: DataGridApi<Row> | null }; heights?: boolean }) {
  return (
    <div style={{ height: 400, width: 700 }}>
      <DataGrid ref={apiRef} data={makeRows(2000)} columns={columns} getRowId={(r) => r.id} detailHeight={120} renderDetail={() => null} getRowHeight={heights ? (_row, i) => (i % 2 ? 50 : 36) : undefined} className="h-100" />
    </div>
  );
}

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
