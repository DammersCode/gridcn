import { describe, expect, it, vi } from "vitest";
import { createDataGridStore } from "../store/create-store";
import { getInternalActions } from "../store/internal-actions";
import type { InternalSyncProps } from "../store/types";
import { variableGeometry } from "../virtualization/row-geometry";
import { dispatchGridAction } from "./dispatch-grid-action";
import { pointerToCell, pointerToCoord, scrollCellIntoView, type InteractionLayout } from "./pointer-geometry";
import { detailRows } from "@/registry/default/blocks/data-grid/detail-rows";

const HEADER = 36;
// Row 1 has an open 100 px detail row: data parts at 0-36, 36-72, 172-208, 208-244.
const layout: InteractionLayout = {
  trackLefts: [0, 100],
  trackRights: [100, 200],
  rowGeometry: variableGeometry(4, () => 36, 36, { detailOf: (i) => (i === 1 ? 100 : 0) }),
  dataRowTop: HEADER,
  pinnedBottomHeight: 0,
  pinnedLeftWidth: 0,
  pinnedRightWidth: 0,
  pins: [undefined, undefined],
};

function scrollElement(clientHeight: number, scrollTop = 0): HTMLElement {
  const el = document.createElement("div");
  Object.defineProperty(el, "clientWidth", { value: 200, configurable: true });
  Object.defineProperty(el, "clientHeight", { value: clientHeight, configurable: true });
  el.scrollTop = scrollTop;
  el.getBoundingClientRect = () => ({ left: 0, top: 0, right: 200, bottom: clientHeight, width: 200, height: clientHeight, x: 0, y: 0, toJSON: () => ({}) });
  return el;
}

describe("pointer geometry with an open detail row", () => {
  it("names no cell over a detail row, while a drag resolves to the row it belongs to", () => {
    const el = scrollElement(400);
    const insideDetail = HEADER + 72 + 50;
    expect(pointerToCell(150, insideDetail, el, layout, 4)).toBeNull();
    expect(pointerToCoord(150, insideDetail, el, layout, 4)).toEqual({ col: 1, row: 1 });
    expect(pointerToCell(150, HEADER + 40, el, layout, 4)).toEqual({ col: 1, row: 1 });
    expect(pointerToCell(150, HEADER + 172, el, layout, 4)).toEqual({ col: 1, row: 2 });
  });

  it("scrolls the data part of a row into view, never its detail row", () => {
    // 100 px of data rows below the header: the data part of row 1 fits, its detail row does not.
    const el = scrollElement(HEADER + 100);
    scrollCellIntoView(el, { col: 0, row: 1 }, layout);
    expect(el.scrollTop).toBe(0);
    scrollCellIntoView(el, { col: 0, row: 2 }, layout);
    expect(el.scrollTop).toBe(208 - 100);
    scrollCellIntoView(el, { col: 0, row: 1 }, layout);
    expect(el.scrollTop).toBe(36);
  });

  it("names no cell below the last row, with and without a detail row on it", () => {
    const el = scrollElement(400);
    const plain: InteractionLayout = { ...layout, rowGeometry: variableGeometry(2, () => 36, 36) };
    expect(pointerToCell(150, HEADER + 71, el, plain, 2)).toEqual({ col: 1, row: 1 });
    expect(pointerToCell(150, HEADER + 72, el, plain, 2)).toBeNull();
    const lastOpen: InteractionLayout = { ...layout, rowGeometry: variableGeometry(2, () => 36, 36, { detailOf: (i) => (i === 1 ? 100 : 0) }) };
    expect(pointerToCell(150, HEADER + 71, el, lastOpen, 2)).toEqual({ col: 1, row: 1 });
    expect(pointerToCell(150, HEADER + 72, el, lastOpen, 2)).toBeNull();
    expect(pointerToCell(150, HEADER + 172, el, lastOpen, 2)).toBeNull();
    expect(pointerToCoord(150, HEADER + 172, el, lastOpen, 2)).toEqual({ col: 1, row: 1 });
  });

  describe("page keys", () => {
    type Page = { layout?: { dataRowTop: number; pinnedBottomHeight: number }; action?: "pageUp" | "pageDown"; from?: number; rowHeight?: number; viewport?: number };
    function pageFrom(props: Record<string, unknown>, { layout, action = "pageDown", from = 0, rowHeight = 36, viewport = 400 }: Page = {}): number {
      const store = createDataGridStore({
        columns: [{ id: "n", header: "N", accessorKey: "n" }],
        getRowId: (row: unknown) => (row as { id: string }).id,
        defaultData: Array.from({ length: 60 }, (_, n) => ({ id: `r${n}`, n })),
        detail: detailRows, renderDetail: () => null,
        ...props,
      } as unknown as InternalSyncProps);
      getInternalActions(store)._setRowHeight(rowHeight);
      store.getState().actions.setActiveCellAt({ row: from, col: 0 });
      dispatchGridAction({ action, actions: store.getState().actions, storeApi: store, scrollRef: { current: scrollElement(viewport) }, scrollCellIntoView: () => {}, preventDefault: vi.fn(), layout });
      return store.getState().activeCell!.row;
    }
    const pageDownFrom0 = (props: Record<string, unknown>, layout?: Page["layout"]) => pageFrom(props, { layout });

    const bands = { dataRowTop: 36, pinnedBottomHeight: 36 };

    it("steps one data viewport for fixed heights, like equal variable heights", () => {
      expect(pageDownFrom0({})).toBe(11);
      expect(pageDownFrom0({}, bands)).toBe(9);
    });

    it("keeps the step when a detail row outside the viewport opens", () => {
      const farOpen = { detailHeight: 100, defaultDetailExpanded: { mode: "collapsed", ids: ["r50"] } };
      expect(pageDownFrom0(farOpen, bands)).toBe(pageDownFrom0({}, bands));
    });

    it("moves PageUp and PageDown by the same rows on equal heights", () => {
      // A 360 px data viewport holds 11.25 rows of 32 px.
      const page = { rowHeight: 32, viewport: 360, from: 30 };
      expect(30 - pageFrom({}, { ...page, action: "pageUp" })).toBe(11);
      expect(pageFrom({}, { ...page, action: "pageDown" }) - 30).toBe(11);
      expect(30 - pageFrom({ getRowHeight: () => 32 }, { ...page, action: "pageUp" })).toBe(11);
      expect(pageFrom({ getRowHeight: () => 32 }, { ...page, action: "pageDown" }) - 30).toBe(11);
    });

    it("steps by the viewport height without the header and the pinned bands for variable heights", () => {
      expect(pageDownFrom0({ getRowHeight: () => 36 })).toBe(11);
      // 400 - 72 px from row 0 reach row 9
      expect(pageDownFrom0({ getRowHeight: () => 36 }, bands)).toBe(9);
      expect(pageDownFrom0({ getRowHeight: () => 120 }, bands)).toBe(2);
      expect(pageDownFrom0({ getRowHeight: () => 500 }, bands)).toBe(1);
    });

    it("counts the full height of a row with an open detail row", () => {
      // Offsets 0, 136, 172, ...: 400 px from row 0 reach row 8, and 328 px reach row 6.
      const open = { detailHeight: 100, defaultDetailExpanded: { mode: "collapsed", ids: ["r0"] } };
      expect(pageDownFrom0(open)).toBe(8);
      expect(pageDownFrom0(open, bands)).toBe(6);
    });
  });
});
