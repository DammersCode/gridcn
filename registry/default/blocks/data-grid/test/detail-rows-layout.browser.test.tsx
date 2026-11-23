import { page } from "vitest/browser";
import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { DataGrid, type DataGridApi } from "../data-grid";
import { makeRows, type Row } from "./perf-probe.test-helper";
import { cellAt, gridElement, rowAt, settle } from "./scroll-origin.test-helper";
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

async function mount({ rtl = false, rowCount = 2000, openIds = [] as string[] } = {}) {
  const apiRef: { current: DataGridApi<Row> | null } = { current: null };
  await render(
    <div style={{ height: 400, width: 800 }}>
      <DataGrid ref={apiRef} data={makeRows(rowCount)} columns={columns} getRowId={(r) => r.id} detailHeight={DETAIL} renderDetail={renderDetail} defaultDetailExpanded={{ mode: "collapsed", ids: openIds }} direction={rtl ? "rtl" : "ltr"} className="h-100 w-200" />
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

  it("paints no blank or shifted frame while details open and close mid-list", async () => {
    const api = await mount();
    for (let top = 1500; top < 20_010; top += 1500) await scrollTo("scrollTop", top);
    await scrollTo("scrollTop", 20_010);
    await settle();
    const first = Number(firstVisible().split("@")[0]);
    const above = await record(api, () => api.actions.toggleDetail(`row-${first - 5}`));
    expect(above).toEqual({ maxGap: 0, maxOff: 0, firsts: [above.firsts[0]] });
    await settle();
    for (const rowId of [`row-${first + 3}`, `row-${first + 1}`, `row-${first + 3}`, `row-${first - 5}`, `row-${first + 1}`]) {
      const result = await record(api, () => api.actions.toggleDetail(rowId));
      expect(result.maxGap, rowId).toBe(0);
      expect(result.maxOff, rowId).toBeLessThan(0.02);
      await settle();
    }
  });
});
