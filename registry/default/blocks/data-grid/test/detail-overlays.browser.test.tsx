import { page } from "vitest/browser";
import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { DataGrid, type DataGridApi, type DataGridPlugin, type OverlayPluginCtx } from "../data-grid";
import { OverlayRect } from "../overlay-rect";
import { makeRows, type Row } from "./perf-probe.test-helper";
import { gridElement, rowAt, settle } from "./scroll-origin.test-helper";
import { DETAIL, ROW, all, boxFrom, expectClearOfDetails, frame, pinnedColumns, toggleDetails } from "./detail-overlay.test-helper";
import { detailRows } from "@/registry/default/blocks/data-grid/detail-rows";
import "@/app/global.css";

const renderDetail = ({ rowId }: { rowId: string }) => <div data-detail-content={rowId}>Detail {rowId}</div>;

async function mount({ rtl = false, rowCount = 40, plugins }: { rtl?: boolean; rowCount?: number; plugins?: DataGridPlugin<Row>[] } = {}) {
  const apiRef: { current: DataGridApi<Row> | null } = { current: null };
  await render(
    <div style={{ height: 400, width: 800 }}>
      <DataGrid ref={apiRef} data={makeRows(rowCount)} columns={pinnedColumns} getRowId={(r) => r.id} detailHeight={DETAIL} detail={detailRows} renderDetail={renderDetail} direction={rtl ? "rtl" : "ltr"} plugins={plugins} className="h-100" />
    </div>,
  );
  await expect.element(page.getByRole("grid")).toBeInTheDocument();
  await settle();
  return apiRef.current!;
}

const ranges = () => all("[data-grid-selection-overlay]");
const unpinned = (els: HTMLElement[]) => els.filter((el) => el.dataset["pinned"] === undefined);
const ring = () => gridElement().querySelector<HTMLElement>("[data-grid-active-cell-overlay]");

async function selectRange(api: DataGridApi<Row>, from: { row: number; col: number }, to: { row: number; col: number }) {
  api.actions.selectCellAt(from);
  api.actions.extendToAt(to);
  await frame();
}

describe.each([false, true])("overlays over open detail rows (rtl %s)", (rtl) => {
  it("splits a range over rows 1-3 after the open row 2 and ends each piece at a data bottom", async () => {
    const api = await mount({ rtl });
    await toggleDetails(api, "row-2");
    await selectRange(api, { row: 1, col: 2 }, { row: 3, col: 3 });
    expect(unpinned(ranges()).map((el) => boxFrom(1, el))).toEqual([
      { top: 0, height: 2 * ROW },
      { top: 2 * ROW + DETAIL, height: ROW },
    ]);
    expectClearOfDetails(ranges());
  });

  it("splits the pinned and the unpinned segments alike", async () => {
    const api = await mount({ rtl });
    await toggleDetails(api, "row-2", "row-4");
    await selectRange(api, { row: 1, col: 0 }, { row: 5, col: 7 });
    const pieces = ranges();
    // 3 pin zones x 3 row pieces: rows 1-2, 3-4, 5.
    expect(pieces).toHaveLength(9);
    expect(pieces.filter((el) => el.dataset["pinned"] !== undefined)).toHaveLength(6);
    const heights = pieces.map((el) => boxFrom(1, el)).sort((a, b) => a.top - b.top);
    expect(heights.map(({ top, height }) => `${top}/${height}`)).toEqual([
      ...Array<string>(3).fill(`0/${2 * ROW}`),
      ...Array<string>(3).fill(`${2 * ROW + DETAIL}/${2 * ROW}`),
      ...Array<string>(3).fill(`${4 * ROW + 2 * DETAIL}/${ROW}`),
    ]);
    expectClearOfDetails(pieces);
  });

  it("ends a range whose last row is open at that row's data bottom, as one piece", async () => {
    const api = await mount({ rtl });
    await toggleDetails(api, "row-2");
    await selectRange(api, { row: 1, col: 2 }, { row: 2, col: 2 });
    expect(unpinned(ranges()).map((el) => boxFrom(1, el))).toEqual([{ top: 0, height: 2 * ROW }]);
  });

  it("ends the active ring on an open row at its data bottom, pinned or not", async () => {
    const api = await mount({ rtl });
    await toggleDetails(api, "row-2");
    api.actions.selectCellAt({ row: 2, col: 3 });
    await frame();
    expect(boxFrom(2, ring()!)).toEqual({ top: 0, height: ROW });
    api.actions.selectCellAt({ row: 2, col: 7 });
    await frame();
    expect(ring()!.dataset["pinned"]).toBe("");
    expect(boxFrom(2, ring()!)).toEqual({ top: 0, height: ROW });
  });

  it("splits row and column bands at open rows", async () => {
    const api = await mount({ rtl });
    await toggleDetails(api, "row-2");
    api.actions.selectColumnAt(3);
    await frame();
    expect(unpinned(ranges()).length).toBeGreaterThan(1);
    expectClearOfDetails(ranges());
    api.actions.selectRowAt(2);
    await frame();
    expect(ranges().length).toBeGreaterThan(0);
    expect(ranges().map((el) => boxFrom(2, el).height)).toEqual(ranges().map(() => ROW));
  });
});

describe("overlays over open detail rows: edges", () => {
  it("re-splits a standing selection when a detail opens and joins it when the detail closes", async () => {
    const api = await mount();
    await selectRange(api, { row: 1, col: 2 }, { row: 3, col: 2 });
    expect(unpinned(ranges()).map((el) => boxFrom(1, el))).toEqual([{ top: 0, height: 3 * ROW }]);
    await toggleDetails(api, "row-2");
    expect(unpinned(ranges()).map((el) => boxFrom(1, el))).toEqual([
      { top: 0, height: 2 * ROW },
      { top: 2 * ROW + DETAIL, height: ROW },
    ]);
    await toggleDetails(api, "row-2");
    expect(unpinned(ranges()).map((el) => boxFrom(1, el))).toEqual([{ top: 0, height: 3 * ROW }]);
    // With no open row the style is the one written before details existed.
    const written = document.createElement("div");
    written.style.cssText = "position: absolute; inset: 0px; grid-area: 2 / 3 / 5 / 4;";
    // compared by longhand: WebKit keeps the order the longhands were set in and never writes grid-area back
    const declarations = (el: HTMLElement) => [...el.style].sort().map((name) => `${name}: ${el.style.getPropertyValue(name)}`);
    expect(unpinned(ranges()).map(declarations)).toEqual([declarations(written)]);
  });

  it("ends a range on the open last row at its data bottom", async () => {
    const api = await mount({ rowCount: 5 });
    await toggleDetails(api, "row-4");
    await selectRange(api, { row: 3, col: 2 }, { row: 4, col: 2 });
    expect(unpinned(ranges()).map((el) => boxFrom(3, el))).toEqual([{ top: 0, height: 2 * ROW }]);
    expectClearOfDetails(ranges());
  });

  it("keeps the ring of a parked open active row on its data part", async () => {
    const api = await mount({ rowCount: 2000 });
    await toggleDetails(api, "row-2");
    api.actions.selectCellAt({ row: 2, col: 3 });
    await frame();
    const scroller = gridElement();
    scroller.scrollTop = 60 * ROW;
    await settle();
    // Above the window but on its own track: the ring still renders there.
    expect(Number(gridElement().querySelector("[data-grid-rows-canvas]")!.getAttribute("data-grid-window-start"))).toBeGreaterThan(2);
    expect(boxFrom(2, ring()!)).toEqual({ top: 0, height: ROW });
    scroller.scrollTop = 15_000;
    await settle();
    // Parked on a borrowed line: no ring, so nothing paints over a foreign track.
    expect(rowAt(2)).not.toBeNull();
    expect(ring()).toBeNull();
  });

  it("splits an OverlayRect of a plugin", async () => {
    const plugin: DataGridPlugin<Row> = {
      name: "tint",
      Overlay: (ctx: OverlayPluginCtx) => <OverlayRect ctx={ctx} rect={{ x: 1, y: 1, width: 6, height: 3 }} className="bg-accent/40" />,
    };
    const api = await mount({ plugins: [plugin] });
    await toggleDetails(api, "row-2");
    const tints = all(".bg-accent\\/40");
    expect(unpinned(tints).map((el) => boxFrom(1, el))).toEqual([
      { top: 0, height: 2 * ROW },
      { top: 2 * ROW + DETAIL, height: ROW },
    ]);
    expectClearOfDetails(tints);
  });
});
