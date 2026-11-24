import { describe, expect, it, vi } from "vitest";
import { createDataGridStore } from "../store/create-store";
import { getInternalActions } from "../store/internal-actions";
import type { InternalSyncProps } from "../store/types";
import { variableGeometry } from "../virtualization/row-geometry";
import { dispatchGridAction } from "./dispatch-grid-action";
import { pointerToCell, pointerToCoord, scrollCellIntoView, type InteractionLayout } from "./pointer-geometry";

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
    function pageDownFrom0(props: Record<string, unknown>): number {
      const store = createDataGridStore({
        columns: [{ id: "n", header: "N", accessorKey: "n" }],
        getRowId: (row: unknown) => (row as { id: string }).id,
        defaultData: Array.from({ length: 20 }, (_, n) => ({ id: `r${n}`, n })),
        renderDetail: () => null,
        ...props,
      } as unknown as InternalSyncProps);
      getInternalActions(store)._setRowHeight(36);
      store.getState().actions.setActiveCellAt({ row: 0, col: 0 });
      dispatchGridAction({ action: "pageDown", actions: store.getState().actions, storeApi: store, scrollRef: { current: scrollElement(400) }, scrollCellIntoView: () => {}, preventDefault: vi.fn() });
      return store.getState().activeCell!.row;
    }

    it("steps the same rows for fixed heights and for equal variable heights", () => {
      expect(pageDownFrom0({})).toBe(11 - 4);
      expect(pageDownFrom0({ getRowHeight: () => 36 })).toBe(11 - 4);
    });

    it("counts the full height of a row with an open detail row", () => {
      // Offsets 0, 136, 172, ...: 400 px from row 0 reach row 8, minus the margin of four rows.
      expect(pageDownFrom0({ detailHeight: 100, defaultDetailExpanded: { mode: "collapsed", ids: ["r0"] } })).toBe(8 - 4);
    });
  });
});
