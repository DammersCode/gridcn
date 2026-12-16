import { page, userEvent } from "vitest/browser";
import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { DataGrid, type DataGridApi } from "../data-grid";
import { useDataGridPinnedRows } from "@/registry/default/blocks/data-grid-pinned-rows/use-data-grid-pinned-rows";
import { useDataGridServerRows } from "@/registry/default/blocks/data-grid-server/data-grid-server";
import { detailRows } from "../detail-rows";
import { makeRows, type Row } from "./perf-probe.test-helper";
import { cellAt, gridElement, mountedRows, rowAt, settle } from "./scroll-origin.test-helper";
import { scrollHeightAround } from "./engine.test-helper";
import "@/app/global.css";

const CAP_PX = 15_000_000;
const columns = [{ id: "name", header: "Name", accessorKey: "name" as const, type: "text" as const, width: 200 }];
const rowsOf = new Map<number, Row[]>();
const data = (count: number) => rowsOf.get(count) ?? (rowsOf.set(count, makeRows(count)), rowsOf.get(count)!);
const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));

/** The rows area: below the header and a top band, above a bottom band. */
function rowsArea() {
  const grid = gridElement();
  const box = grid.getBoundingClientRect();
  const header = document.querySelector("[data-grid-header-layer]")!.getBoundingClientRect();
  const top = document.querySelector('[data-grid-pinned-row-band="top"]')?.getBoundingClientRect().bottom ?? header.bottom;
  const bottom = document.querySelector('[data-grid-pinned-row-band="bottom"]')?.getBoundingClientRect().top ?? box.top + grid.clientTop + grid.clientHeight;
  return { top, bottom };
}

function fullyVisible(viewIndex: number): boolean {
  const row = rowAt(viewIndex);
  if (!row) return false;
  const rect = row.getBoundingClientRect();
  const area = rowsArea();
  return rect.top >= area.top - 0.5 && rect.bottom <= area.bottom + 0.5;
}

function firstVisibleRow(): number {
  const area = rowsArea();
  const rows = mountedRows().filter((r) => r.getBoundingClientRect().bottom > area.top + 1);
  rows.sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top);
  return Number(rows[0]?.dataset["gridRowIndex"] ?? -1);
}

/** Waits until scrollTop holds still for four frames, then for the settle. */
async function quiet() {
  const grid = gridElement();
  let last = grid.scrollTop;
  for (let still = 0, n = 0; still < 4 && n < 200; n++) {
    await frame();
    still = grid.scrollTop === last ? still + 1 : 0;
    last = grid.scrollTop;
  }
  await settle();
}

function PinnedGrid({ rows }: { rows: Row[] }) {
  const { plugin } = useDataGridPinnedRows({ topRows: [{ ...rows[0]!, id: "top", name: "Top" }], bottomRows: [{ ...rows[0]!, id: "bottom", name: "Bottom" }] });
  return <DataGrid data={rows} columns={columns} getRowId={(r) => r.id} plugins={[plugin]} className="h-100 w-200" />;
}

function view(count: number, props: { enableScrollScaling?: boolean; api?: { current: DataGridApi<Row> | null }; detail?: boolean; reorder?: boolean } = {}) {
  return (
    <div style={{ height: 400, width: 800 }}>
      <DataGrid
        ref={props.api}
        data={data(count)}
        columns={columns}
        getRowId={(r) => r.id}
        className="h-100 w-200"
        enableScrollScaling={props.enableScrollScaling}
        rowMarkers={props.reorder ? "reorder" : undefined}
        {...(props.detail && { detail: detailRows, detailHeight: 120, renderDetail: () => null })}
      />
    </div>
  );
}

async function mount(count: number, props: Parameters<typeof view>[1] = {}) {
  const screen = await render(view(count, props));
  await expect.element(page.getByRole("grid")).toBeInTheDocument();
  await settle();
  return screen;
}

async function toBottom() {
  const grid = gridElement();
  grid.scrollTop = grid.scrollHeight - grid.clientHeight;
  await quiet();
}

describe("scroll scaling above 15,000,000 px", () => {
  it.each([600_000, 1_000_000])("shows the last of %i rows fully at the end of the scroll range", async (count) => {
    await mount(count);
    expect(gridElement().scrollHeight).toBeLessThanOrEqual(CAP_PX);
    await toBottom();
    expect(fullyVisible(count - 1)).toBe(true);
  });

  it("lands Ctrl+End and Ctrl+Home on the edge rows at 1M rows", async () => {
    await mount(1_000_000);
    await userEvent.click(cellAt(0, "name"));
    await userEvent.keyboard("{Control>}{End}{/Control}");
    await quiet();
    expect(fullyVisible(999_999)).toBe(true);
    await userEvent.keyboard("{Control>}{Home}{/Control}");
    await quiet();
    expect(fullyVisible(0)).toBe(true);
  });

  it("lands api.scrollTo targets fully visible and hit-tests a click at the content offset at 1M rows", async () => {
    const api = { current: null as DataGridApi<Row> | null };
    await mount(1_000_000, { api });
    for (const target of [765_432, 999_998, 123_456]) {
      api.current!.scrollTo({ rowId: `row-${target}`, columnId: "name" });
      await quiet();
      expect(fullyVisible(target), `row ${target}`).toBe(true);
    }
    const grid = gridElement();
    grid.scrollTop = Math.round((grid.scrollHeight - grid.clientHeight) * 0.5);
    await quiet();
    const area = rowsArea();
    const hit = document.elementFromPoint(grid.getBoundingClientRect().left + 50, (area.top + area.bottom) / 2)!.closest<HTMLElement>("[data-grid-row-index]")!;
    await userEvent.click(hit.querySelector('[role="gridcell"]')!);
    expect(api.current!.store.getState().activeCell?.row).toBe(Number(hit.dataset["gridRowIndex"]));
  });

  it("moves the content 1:1 with the wheel and does not jump at the settle", async () => {
    await mount(1_000_000);
    const grid = gridElement();
    grid.scrollTop = Math.round((grid.scrollHeight - grid.clientHeight) * 0.4);
    await quiet();
    for (const [delta, times] of [[100, 1], [100, 3], [-100, 3]] as const) {
      const anchorRow = firstVisibleRow() + (delta > 0 ? 9 : 1);
      const before = rowAt(anchorRow).getBoundingClientRect().top;
      const tops: number[] = [];
      let sampling = true;
      void (async () => {
        while (sampling) {
          const row = rowAt(anchorRow);
          if (row) tops.push(row.getBoundingClientRect().top);
          await frame();
        }
      })();
      await userEvent.wheel(grid, { delta: { y: delta }, times });
      await quiet();
      sampling = false;
      expect(Math.abs(before - rowAt(anchorRow).getBoundingClientRect().top - delta * times)).toBeLessThanOrEqual(1);
      // After the wheel the row moves only toward the wheel direction: a resync jump would move it back.
      for (let i = 1; i < tops.length; i++) expect(Math.sign(delta) * (tops[i]! - tops[i - 1]!)).toBeLessThanOrEqual(1);
    }
  });

  it("maps a thumb drag (stepped scrollTop writes) proportionally and never shows a blank body", async () => {
    await mount(1_000_000);
    const grid = gridElement();
    const realMax = grid.scrollHeight - grid.clientHeight;
    let from = 0;
    for (const fraction of [0.1, 0.5, 0.9, 1]) {
      for (let step = 1; step <= 20; step++) {
        grid.scrollTop = Math.round(from + ((fraction * realMax - from) * step) / 20);
        await frame();
        expect(mountedRows().length).toBeGreaterThan(0);
      }
      from = fraction * realMax;
      await quiet();
      const expected = Math.floor((fraction * (36 * 1_000_000 + 36 - grid.clientHeight)) / 36);
      expect(Math.abs(firstVisibleRow() - expected)).toBeLessThanOrEqual(2);
    }
  });

  it("shows the last row above a pinned bottom band at the end and after Ctrl+End", async () => {
    await render(
      <div style={{ height: 400, width: 800 }}>
        <PinnedGrid rows={data(1_000_000)} />
      </div>,
    );
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    await settle();
    await toBottom();
    expect(fullyVisible(999_999)).toBe(true);
    gridElement().scrollTop = 0;
    await quiet();
    await userEvent.click(cellAt(0, "name"));
    await userEvent.keyboard("{Control>}{End}{/Control}");
    await quiet();
    expect(fullyVisible(999_999)).toBe(true);
  });

  it.each([
    [400_000, 1_000_000],
    [1_000_000, 400_000],
  ])("keeps the first visible row in place when the rows go from %i to %i while scrolled", async (from, to) => {
    const screen = await mount(from);
    const grid = gridElement();
    gridElement().scrollTop = Math.round((grid.scrollHeight - grid.clientHeight) * (from < to ? 0.5 : 0.2));
    await quiet();
    const row = firstVisibleRow() + 2;
    const top = rowAt(row).getBoundingClientRect().top;
    await screen.rerender(view(to));
    await quiet();
    expect(Math.abs(rowAt(row).getBoundingClientRect().top - top)).toBeLessThanOrEqual(1);
  });

  it("lands api.scrollTo when a detail above the target opens in the same tick", async () => {
    const api = { current: null as DataGridApi<Row> | null };
    await mount(1_000_000, { api, detail: true });
    api.current!.scrollTo({ rowId: "row-700000", columnId: "name" });
    api.current!.actions.toggleDetail("row-699900");
    await quiet();
    expect(fullyVisible(700_000)).toBe(true);
  });

  it("keeps the uncapped scroll range with enableScrollScaling={false}", async ({ skip }) => {
    skip(scrollHeightAround(36_000_000) <= CAP_PX, "a 36 million px block gets no height here, so no uncapped range exists (see row-limits)");
    await mount(1_000_000, { enableScrollScaling: false });
    expect(gridElement().scrollHeight).toBeGreaterThan(CAP_PX);
  });

  it("autoscrolls a row reorder drag by content px, not by scaled px", async () => {
    await mount(1_000_000, { reorder: true });
    const grid = gridElement();
    grid.scrollTop = Math.round((grid.scrollHeight - grid.clientHeight) * 0.5);
    await quiet();
    const start = firstVisibleRow() + 1;
    const handle = rowAt(start).querySelector<HTMLElement>("[data-grid-reorder-handle]")!;
    const rect = handle.getBoundingClientRect();
    handle.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 1, clientX: rect.left + 2, clientY: rect.top + rect.height / 2 }));
    const before = firstVisibleRow();
    const frames = 20;
    for (let i = 0; i < frames; i++) {
      document.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: 1, clientX: rect.left + 2, clientY: grid.getBoundingClientRect().bottom - 4 }));
      await frame();
    }
    document.dispatchEvent(new PointerEvent("pointercancel", { bubbles: true, pointerId: 1 }));
    await quiet();
    expect(firstVisibleRow() - before).toBeGreaterThan(0);
    expect(firstVisibleRow() - before).toBeLessThanOrEqual(Math.ceil((frames * 16) / 36) + 1);
  });

  it("reads scrollHeight once and writes the canvas offset at most once per scroll tick while scaled", async () => {
    await mount(1_000_000);
    const grid = gridElement();
    grid.scrollTop = Math.round((grid.scrollHeight - grid.clientHeight) * 0.4);
    await quiet();
    const descriptor = Object.getOwnPropertyDescriptor(Element.prototype, "scrollHeight")!;
    let reads = 0;
    Object.defineProperty(grid, "scrollHeight", { configurable: true, get: () => (window.event?.type === "scroll" && reads++, descriptor.get!.call(grid)) });
    const canvas = document.querySelector("[data-grid-rows-canvas]")!;
    let writes = 0;
    const observer = new MutationObserver((records) => (writes += records.length));
    observer.observe(canvas, { attributes: true, attributeFilter: ["style"] });
    let ticks = 0;
    const onScroll = () => ticks++;
    grid.addEventListener("scroll", onScroll);
    await userEvent.wheel(grid, { delta: { y: 100 }, times: 3 });
    await frame();
    grid.removeEventListener("scroll", onScroll);
    observer.disconnect();
    delete (grid as { scrollHeight?: number }).scrollHeight;
    expect(ticks).toBeGreaterThan(0);
    expect(reads).toBeLessThanOrEqual(ticks);
    expect(writes).toBeLessThanOrEqual(ticks);
  });

  it("autoscrolls a range drag by content px, not by scaled px", async () => {
    const api = { current: null as DataGridApi<Row> | null };
    await mount(1_000_000, { api });
    const grid = gridElement();
    grid.scrollTop = Math.round((grid.scrollHeight - grid.clientHeight) * 0.5);
    await quiet();
    const start = firstVisibleRow() + 1;
    const cell = cellAt(start, "name").getBoundingClientRect();
    const below = grid.getBoundingClientRect().bottom - 4;
    cellAt(start, "name").dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, buttons: 1, pointerId: 1, isPrimary: true, clientX: cell.left + 10, clientY: cell.top + 10 }));
    const before = firstVisibleRow();
    let frames = 0;
    for (; frames < 20; frames++) {
      grid.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, buttons: 1, pointerId: 1, isPrimary: true, clientX: cell.left + 10, clientY: below }));
      await frame();
    }
    document.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0, pointerId: 1, isPrimary: true, clientX: cell.left + 10, clientY: below }));
    await quiet();
    // 16 px per frame: 20 frames move about 9 rows of 36 px; scaled px would move about 2.4 times as far.
    expect(firstVisibleRow() - before).toBeGreaterThan(0);
    expect(firstVisibleRow() - before).toBeLessThanOrEqual(Math.ceil((frames * 16) / 36) + 1);
  });
});

function LazyGrid({ total }: { total: number }) {
  const server = useDataGridServerRows<Row>({
    mode: "scroll",
    fetchRows: ({ start, end }) => Promise.resolve({ rows: Array.from({ length: end - start }, (_, i) => ({ ...data(1)[0]!, id: `row-${start + i}`, name: `Person ${start + i}` })), totalRowCount: total }),
  });
  return (
    <div style={{ height: 400, width: 800 }}>
      <DataGrid {...server.gridProps} columns={columns} getRowId={(r) => r.id} className="h-100 w-200" />
    </div>
  );
}

describe("scroll scaling with a scroll-mode server source", () => {
  it("reaches and loads the last of 1M server rows", async () => {
    await render(<LazyGrid total={1_000_000} />);
    await expect.element(page.getByRole("grid")).toBeInTheDocument();
    await expect.poll(() => gridElement().scrollHeight, { timeout: 10_000 }).toBe(CAP_PX);
    await toBottom();
    await expect.poll(() => rowAt(999_999)?.querySelector('[role="gridcell"]')?.textContent, { timeout: 10_000 }).toBe("Person 999999");
    expect(fullyVisible(999_999)).toBe(true);
  });
});
