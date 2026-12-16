import { page } from "vitest/browser";
import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { DataGrid, type DataGridApi } from "../data-grid";
import { detailRows } from "../detail-rows";
import { getElementStore } from "../virtualization/use-scroll-snapshot";
import { makeRows, type Row } from "./perf-probe.test-helper";
import { gridElement, settle } from "./scroll-origin.test-helper";
import "@/app/global.css";

const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
const columns = [{ id: "name", header: "Name", accessorKey: "name" as const, type: "text" as const, width: 200 }];
const rowsOf = new Map<number, Row[]>();
const data = (count: number) => rowsOf.get(count) ?? (rowsOf.set(count, makeRows(count)), rowsOf.get(count)!);
const indexOf = (row: Row) => Number(row.id.slice("row-".length));

/** The view row at the top of the body and its screen top below the header. */
function firstVisible() {
  const grid = gridElement();
  const header = grid.querySelector('[role="columnheader"]')!.getBoundingClientRect().bottom;
  const rows = [...grid.querySelectorAll<HTMLElement>('[role="row"][data-grid-row-index]')]
    .map((el) => ({ row: Number(el.dataset["gridRowIndex"]), rect: el.getBoundingClientRect() }))
    .filter(({ rect }) => rect.bottom > header + 0.5)
    .sort((a, b) => a.rect.top - b.rect.top);
  return { row: rows[0]!.row, top: Math.round(rows[0]!.rect.top - header) };
}

function Grid({ count, api, getRowHeight }: { count: number; api: { current: DataGridApi<Row> | null }; getRowHeight?: (row: Row) => number }) {
  return (
    <div style={{ height: 400, width: 700 }}>
      <DataGrid ref={api} data={data(count)} columns={columns} getRowId={(r) => r.id} detail={detailRows} detailHeight={120} renderDetail={() => null} getRowHeight={getRowHeight} className="h-100" />
    </div>
  );
}

async function mount(count: number, getRowHeight?: (row: Row) => number) {
  const api = { current: null as DataGridApi<Row> | null };
  const screen = await render(<Grid count={count} api={api} getRowHeight={getRowHeight} />);
  await expect.element(page.getByRole("grid")).toBeInTheDocument();
  await settle();
  return { api, screen };
}

/** Records each scrollTop write with the store's isScrolling at that moment. */
function recordWrites(grid: HTMLElement) {
  const descriptor = Object.getOwnPropertyDescriptor(Element.prototype, "scrollTop")!;
  const whileScrolling: boolean[] = [];
  Object.defineProperty(grid, "scrollTop", {
    configurable: true,
    get: () => descriptor.get!.call(grid),
    set: (value: number) => {
      whileScrolling.push(getElementStore(grid).getSnapshot().isScrolling);
      descriptor.set!.call(grid, value);
    },
  });
  return { whileScrolling, restore: () => delete (grid as { scrollTop?: number }).scrollTop };
}

describe("scroll anchoring during an active scroll", () => {
  it.each([2_000, 1_000_000])("keeps the first visible row in place without a scrollTop write before the settle (%i rows)", async (count) => {
    const { api } = await mount(count);
    const grid = gridElement();
    grid.scrollTop = Math.round((grid.scrollHeight - grid.clientHeight) * 0.4);
    await settle();
    // A scroll event without movement holds isScrolling for the debounce, like a wheel series between two ticks.
    grid.dispatchEvent(new Event("scroll"));
    expect(getElementStore(grid).getSnapshot().isScrolling).toBe(true);
    const before = firstVisible();
    const writes = recordWrites(grid);
    api.current!.actions.toggleDetail(`row-${before.row - 5}`);
    await frame();
    await frame();
    expect(firstVisible()).toEqual(before);
    await settle();
    writes.restore();
    expect(writes.whileScrolling.filter(Boolean)).toHaveLength(0);
    expect(firstVisible()).toEqual(before);
  });

  it("lands the anchor after the rows below grow back from a clamped write", async () => {
    const cut = { at: Infinity };
    const tallAbove = (row: Row) => (indexOf(row) < cut.at ? 50 : 36);
    const { api, screen } = await mount(2_000, () => 36);
    const grid = gridElement();
    grid.scrollTop = grid.scrollHeight;
    await settle();
    const before = firstVisible();
    cut.at = before.row;
    // Rows above grow by 14 px each and the rows after the anchor row shrink to 30 px: the anchor lies past the new end.
    await screen.rerender(<Grid count={2_000} api={api} getRowHeight={(row) => (indexOf(row) < cut.at ? 50 : indexOf(row) === cut.at ? 36 : 30)} />);
    await settle();
    expect(firstVisible().row).toBeLessThan(before.row);
    await screen.rerender(<Grid count={2_000} api={api} getRowHeight={tallAbove} />);
    await settle();
    expect(firstVisible()).toEqual(before);
  });

  it("drops a clamped anchor when the user scrolls before the rows grow back", async () => {
    const cut = { at: Infinity };
    const { api, screen } = await mount(2_000, () => 36);
    const grid = gridElement();
    grid.scrollTop = grid.scrollHeight;
    await settle();
    cut.at = firstVisible().row;
    await screen.rerender(<Grid count={2_000} api={api} getRowHeight={(row) => (indexOf(row) < cut.at ? 50 : indexOf(row) === cut.at ? 36 : 30)} />);
    await settle();
    grid.scrollTop -= 500;
    await settle();
    const scrolled = firstVisible();
    await screen.rerender(<Grid count={2_000} api={api} getRowHeight={(row) => (indexOf(row) < cut.at ? 50 : 36)} />);
    await settle();
    expect(firstVisible()).toEqual(scrolled);
  });

  it("keeps the first visible row in place when a detail above opens at the end of a scaled range", async () => {
    const { api } = await mount(1_000_000);
    const grid = gridElement();
    grid.scrollTop = grid.scrollHeight;
    await settle();
    const before = firstVisible();
    api.current!.actions.toggleDetail(`row-${before.row - 5}`);
    await settle();
    expect(firstVisible()).toEqual(before);
  });
});
