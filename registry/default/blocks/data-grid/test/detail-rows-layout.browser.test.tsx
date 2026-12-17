import { page, userEvent } from "vitest/browser";
import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { DataGrid, type DataGridApi } from "../data-grid";
import { aggregateRow, useDataGridPinnedRows } from "@/registry/default/blocks/data-grid-pinned-rows/data-grid-pinned-rows";
import { makeRows, type Row } from "./perf-probe.test-helper";
import { cellAt, gridElement, rowAt, settle } from "./scroll-origin.test-helper";
import { treeData } from "@/registry/default/blocks/data-grid/tree-data";
import { detailRows } from "@/registry/default/blocks/data-grid/detail-rows";
import "@/app/global.css";

const DETAIL = 120;
const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));

const columns = Array.from({ length: 8 }, (_, i) => ({
  id: `c${i}`,
  header: `Col ${i}`,
  accessorKey: "name" as const,
  type: "text" as const,
  width: 150,
  ...(i === 0 ? { pin: "start" as const } : i === 7 ? { pin: "end" as const } : {}),
}));

const renderDetail = ({ rowId }: { rowId: string }) => <div data-detail-content={rowId}>Detail {rowId}</div>;

async function mount({ rtl = false, rowCount = 2000, openIds = [] as string[], detailHeight = DETAIL } = {}) {
  const apiRef: { current: DataGridApi<Row> | null } = { current: null };
  await render(
    <div style={{ height: 400, width: 800 }}>
      <DataGrid ref={apiRef} data={makeRows(rowCount)} columns={columns} getRowId={(r) => r.id} detailHeight={detailHeight} detail={detailRows} renderDetail={renderDetail} defaultDetailExpanded={{ mode: "collapsed", ids: openIds }} direction={rtl ? "rtl" : "ltr"} className="h-100 w-200" />
    </div>,
  );
  await expect.element(page.getByRole("grid")).toBeInTheDocument();
  await settle();
  return apiRef.current!;
}

const panelOf = (rowId: string) => document.querySelector(`[data-detail-content="${rowId}"]`)!.closest<HTMLElement>("[data-grid-detail-panel]")!;
const detailRowOf = (rowId: string) => panelOf(rowId).closest<HTMLElement>('[role="row"]')!;
const relative = (el: Element) => {
  const r = el.getBoundingClientRect();
  const grid = gridElement().getBoundingClientRect();
  return { left: r.left - grid.left, top: r.top - grid.top, width: r.width, height: r.height };
};

async function scrollTo(axis: "scrollLeft" | "scrollTop", value: number) {
  gridElement()[axis] = value;
  await frame();
  await frame();
}

async function toggle(api: DataGridApi<Row>, rowId: string) {
  api.actions.toggleDetail(rowId);
  await frame();
  await frame();
}

describe("detail rows: horizontal placement", () => {
  for (const rtl of [false, true]) {
    it(`keeps one panel per open row at the viewport while the columns scroll, ${rtl ? "RTL" : "LTR"}`, async () => {
      const api = await mount({ rtl });
      const grid = gridElement();
      const scrollWidth = grid.scrollWidth;
      await toggle(api, "row-3");
      await toggle(api, "row-5");
      expect(grid.querySelectorAll("[data-grid-detail-panel]")).toHaveLength(2);
      expect(grid.scrollWidth).toBe(scrollWidth);
      const panel = relative(panelOf("row-3"));
      expect(panel.left).toBe(grid.clientLeft);
      expect(panel.width).toBe(grid.clientWidth);
      const cell = relative(cellAt(3, "c2"));
      const pinnedStart = relative(cellAt(3, "c0"));
      await scrollTo("scrollLeft", rtl ? -300 : 300);
      expect(relative(panelOf("row-3"))).toEqual(panel);
      expect(relative(cellAt(3, "c2")).left).toBe(cell.left + (rtl ? 300 : -300));
      expect(relative(cellAt(3, "c0"))).toEqual(pinnedStart);
      expect(grid.scrollWidth).toBe(scrollWidth);
    });
  }
});

/** The transparent bands of a strip's mask, as `[top, bottom]` px from the strip's top. */
function maskHoles(strip: HTMLElement): Array<[number, number]> {
  // The browser may serialize a two-position stop as two stops.
  return [...strip.style.maskImage.matchAll(/transparent (-?[\d.]+)px,? (?:transparent )?(-?[\d.]+)px/g)].map((m) => [Number(m[1]), Number(m[2])]);
}

describe("detail rows: parked rows", () => {
  it("keeps a tall detail of an active row parked below the window off the rendered rows", async () => {
    const api = await mount({ detailHeight: 5000 });
    for (let top = 1500; top <= 30_000; top += 1500) await scrollTo("scrollTop", top);
    await settle();
    const mounted = () => [...gridElement().querySelectorAll<HTMLElement>('[role="row"][data-grid-row-index]')];
    const viewport = gridElement().getBoundingClientRect();
    // the velocity overscan can still be fling-sized here, so pick from the rows in view, not the mounted ones
    const inView = mounted().filter((el) => {
      const rect = el.getBoundingClientRect();
      return rect.top >= viewport.top + 40 && rect.bottom <= viewport.top + gridElement().clientHeight;
    });
    const rows = inView.map((el) => Number(el.dataset["gridRowIndex"])).sort((a, b) => a - b);
    const parked = rows[Math.floor(rows.length / 2)]!;
    await toggle(api, `row-${parked}`);
    await expect.poll(() => cellAt(parked, "c1")).not.toBeNull();
    await userEvent.click(cellAt(parked, "c1"));
    for (let top = 28_500; top >= 0; top -= 1500) await scrollTo("scrollTop", top);
    await scrollTo("scrollTop", 0);
    await settle();
    const detail = detailRowOf(`row-${parked}`).getBoundingClientRect();
    const grid = gridElement().getBoundingClientRect();
    expect(detail.top).toBeGreaterThanOrEqual(rowAt(parked).getBoundingClientRect().bottom - 0.5);
    expect(detail.top).toBeGreaterThan(grid.bottom);
    for (const row of mounted()) {
      const rect = row.getBoundingClientRect();
      const y = rect.top + rect.height / 2;
      if (y <= grid.top + 40 || y >= grid.top + gridElement().clientHeight) continue;
      const hit = document.elementFromPoint(rect.left + 200, y);
      expect(hit?.closest('[role="row"]'), `row ${row.dataset["gridRowIndex"]}`).toBe(row);
    }
  }, 45_000);
});

describe("detail rows: pin shadows", () => {
  it("cuts the open detail rows out of the inline pin shadows and keeps the shadows on the data rows", async () => {
    const api = await mount();
    await toggle(api, "row-3");
    await scrollTo("scrollLeft", 300);
    const strips = [...gridElement().querySelectorAll<HTMLElement>('[data-grid-pin-shadow="start"], [data-grid-pin-shadow="end"]')];
    expect(strips).toHaveLength(2);
    for (const strip of strips) await expect.poll(() => getComputedStyle(strip).opacity).toBe("1");
    for (const scrollTop of [0, 70]) {
      await scrollTo("scrollTop", scrollTop);
      const detail = detailRowOf("row-3").getBoundingClientRect();
      for (const strip of strips) {
        const top = strip.getBoundingClientRect().top;
        const holes = maskHoles(strip);
        expect(holes, `scrollTop ${scrollTop}`).toHaveLength(1);
        expect(top + holes[0]![0]).toBeCloseTo(Math.max(detail.top, top), 1);
        expect(top + holes[0]![1]).toBeCloseTo(detail.bottom, 1);
        const data = rowAt(3).getBoundingClientRect();
        expect(top + holes[0]![0]).toBeGreaterThanOrEqual(data.bottom - 0.5);
      }
    }
    await toggle(api, "row-3");
    for (const strip of strips) expect(strip.style.maskImage).toBe("");
  });

  it("cuts a detail row that is open at mount out of the pin shadows", async () => {
    await mount({ openIds: ["row-2"] });
    const strip = gridElement().querySelector<HTMLElement>('[data-grid-pin-shadow="start"]')!;
    const detail = detailRowOf("row-2").getBoundingClientRect();
    const holes = maskHoles(strip);
    expect(holes).toHaveLength(1);
    expect(strip.getBoundingClientRect().top + holes[0]![1]).toBeCloseTo(detail.bottom, 1);
  });
});

describe("detail rows: frames", () => {
  /** The view row at the top of the body and its screen top. */
  const firstVisible = () => {
    const grid = gridElement();
    const header = grid.querySelector('[role="columnheader"]')!.getBoundingClientRect().bottom;
    const rows = [...grid.querySelectorAll<HTMLElement>('[role="row"][data-grid-row-index]')]
      .map((el) => ({ row: Number(el.dataset["gridRowIndex"]), rect: el.getBoundingClientRect() }))
      .filter(({ rect }) => rect.bottom > header + 0.5)
      .sort((a, b) => a.rect.top - b.rect.top);
    return `${rows[0]!.row}@${Math.round((rows[0]!.rect.top - header) * 100) / 100}`;
  };

  /** Samples every frame and mutation while `action` runs: the largest uncovered gap in the body and the largest row offset from its geometry. */
  async function record(api: DataGridApi<Row>, action: () => void) {
    const grid = gridElement();
    let maxGap = 0;
    let maxOff = 0;
    const firsts = new Set<string>();
    const sample = () => {
      const header = grid.querySelector('[role="columnheader"]')!.getBoundingClientRect().bottom;
      const bottom = grid.getBoundingClientRect().top + grid.clientHeight;
      const geometry = api.store.getState().rowGeometry;
      const dataTop = header - grid.scrollTop;
      const boxes = [...grid.querySelectorAll<HTMLElement>('[role="row"][data-grid-row-index], [data-grid-detail]')].map((el) => {
        const rect = el.getBoundingClientRect();
        const row = Number(el.dataset["gridRowIndex"]);
        if (Number.isFinite(row) && rect.bottom > header && rect.top < bottom) maxOff = Math.max(maxOff, Math.abs(rect.top - (dataTop + geometry.offsetOf(row))));
        return rect;
      });
      boxes.sort((a, b) => a.top - b.top);
      let covered = header;
      for (const rect of boxes) {
        if (rect.bottom <= covered) continue;
        if (rect.top > covered + 0.5 && covered < bottom) maxGap = Math.max(maxGap, Math.min(rect.top, bottom) - covered);
        covered = Math.max(covered, rect.bottom);
      }
      if (covered < bottom - 0.5) maxGap = Math.max(maxGap, bottom - covered);
      firsts.add(firstVisible());
    };
    const observer = new MutationObserver(sample);
    observer.observe(grid, { subtree: true, attributes: true, childList: true });
    let running = true;
    const loop = () => {
      if (!running) return;
      sample();
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
    sample();
    action();
    for (let i = 0; i < 6; i++) await frame();
    running = false;
    observer.disconnect();
    sample();
    return { maxGap, maxOff, firsts: [...firsts] };
  }

  it("keeps the first visible row in place in every frame while details open and close above and inside the viewport", async () => {
    const api = await mount();
    for (let top = 1500; top < 20_010; top += 1500) await scrollTo("scrollTop", top);
    await scrollTo("scrollTop", 20_010);
    await settle();
    const start = firstVisible();
    const first = Number(start.split("@")[0]);
    // First open above, an open and a close above while variable, toggles inside the viewport, and the last close above.
    const toggles = [first - 5, first - 8, first + 3, first + 1, first + 3, first - 8, first + 1, first - 5];
    for (const row of toggles) {
      const result = await record(api, () => api.actions.toggleDetail(`row-${row}`));
      expect({ maxGap: result.maxGap, firsts: result.firsts }, `row-${row}`).toEqual({ maxGap: 0, firsts: [start] });
      expect(result.maxOff, `row-${row}`).toBeLessThan(0.02);
      await settle();
    }
    expect(api.store.getState().rowGeometry.uniform).not.toBeNull();
  });
});

describe("detail rows: wheel chaining", () => {
  // the Windows WebKit build lacks overscroll-behavior
  it.skipIf(!CSS.supports("overscroll-behavior-y", "auto"))("lets a wheel over the panel scroll the grid when the panel has nothing to scroll", async () => {
    await mount({ openIds: ["row-0"] });
    expect(getComputedStyle(panelOf("row-0")).overscrollBehaviorY).toBe("auto");
  });
});

describe("detail rows: pinned row bands", () => {
  type TreeRow = { id: string; parent: string | null; name: string };
  const treeColumns = [{ id: "name", header: "Name", accessorKey: "name" as const, type: "text" as const, width: 200 }];
  const textLeft = (text: string) => {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node.textContent !== text) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      return range.getBoundingClientRect().left;
    }
    return Number.NaN;
  };
  function BandGrid({ tree, detail }: { tree: boolean; detail: boolean }) {
    const { plugin } = useDataGridPinnedRows({ topRows: [{ id: "t", parent: null, name: "Total" }] });
    const data: TreeRow[] = [{ id: "a", parent: null, name: "Alpha" }, { id: "a1", parent: "a", name: "Apple" }, { id: "b", parent: null, name: "Beta" }];
    return <DataGrid data={data} columns={treeColumns} getRowId={(r) => r.id} tree={treeData} getParentId={tree ? (r) => r.parent : undefined} detail={detailRows} renderDetail={detail ? renderDetail : undefined} plugins={[plugin]} className="h-100 w-200" />;
  }

  it.each([
    [true, true],
    [true, false],
    [false, true],
  ])("lines up the band text with the data rows (tree %s, detail %s)", async (tree, detail) => {
    await render(<div style={{ height: 400, width: 800 }}><BandGrid tree={tree} detail={detail} /></div>);
    await expect.element(page.getByText("Total")).toBeInTheDocument();
    await settle();
    expect(Math.abs(textLeft("Total") - textLeft("Alpha"))).toBeLessThan(1);
    expect(Math.abs(textLeft("Total") - textLeft("Beta"))).toBeLessThan(1);
  });

  it("adds no detail spacer to the band under a pivot, which shows no detail toggle", async () => {
    type PivotRow = { id: string; name: string; kind: string; n: number };
    const pivotColumns = [...treeColumns, { id: "kind", header: "Kind", accessorKey: "kind" as const, type: "text" as const }, { id: "n", header: "N", accessorKey: "n" as const, type: "number" as const, aggregate: "sum" as const }];
    function PivotGrid({ detail }: { detail: boolean }) {
      const { plugin } = useDataGridPinnedRows({ topRows: [aggregateRow({}, { cells: { name: "Total" } })] });
      const data: PivotRow[] = [{ id: "a", name: "Alpha", kind: "x", n: 1 }, { id: "b", name: "Beta", kind: "y", n: 2 }];
      return <DataGrid data={data} columns={pivotColumns} getRowId={(r) => r.id} defaultGroupBy={["name"]} defaultPivot={{ columnIds: ["kind"] }} detail={detailRows} renderDetail={detail ? renderDetail : undefined} plugins={[plugin]} className="h-100 w-200" />;
    }
    const lefts: number[] = [];
    for (const detail of [false, true]) {
      const view = await render(<div style={{ height: 400, width: 800 }}><PivotGrid detail={detail} /></div>);
      await expect.element(page.getByText("Total")).toBeInTheDocument();
      await settle();
      lefts.push(textLeft("Total"));
      await view.unmount();
    }
    expect(Math.abs(lefts[1]! - lefts[0]!)).toBeLessThan(1);
  });
});
