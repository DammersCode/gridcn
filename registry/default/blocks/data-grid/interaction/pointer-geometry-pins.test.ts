import { describe, expect, it } from "vitest";
import { variableGeometry } from "../virtualization/row-geometry";
import { pointerToCoord, scrollCellIntoView, type InteractionLayout } from "./pointer-geometry";

// A 40 px marker, col 0 pinned to the start, cols 1-8 in the middle, col 9 pinned to the end.
const widths = [100, 200, 200, 200, 200, 200, 200, 200, 200, 100];
const lefts = widths.map((_, i) => 40 + widths.slice(0, i).reduce((a, b) => a + b, 0));
const layout: InteractionLayout = {
  trackLefts: lefts,
  trackRights: lefts.map((l, i) => l + (widths[i] ?? 0)),
  rowGeometry: variableGeometry(50, () => 36, 36),
  dataRowTop: 36,
  pinnedBottomHeight: 0,
  pinnedLeftWidth: 140,
  pinnedRightWidth: 100,
  pins: ["start", undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, "end"],
};

function scroller(scrollLeft: number): HTMLElement {
  const el = document.createElement("div");
  Object.defineProperty(el, "clientWidth", { value: 600, configurable: true });
  Object.defineProperty(el, "clientHeight", { value: 400, configurable: true });
  el.scrollLeft = scrollLeft;
  return el;
}

describe("pointerToCoord with two end pins and content narrower than the viewport", () => {
  it.each([
    [50, 0],
    [150, 1],
    [250, 2],
    [450, 2],
  ])("finds the column at x %i", (x, col) => {
    const narrow: InteractionLayout = { ...layout, trackLefts: [0, 100, 200], trackRights: [100, 200, 300], pinnedLeftWidth: 0, pinnedRightWidth: 200, pins: [undefined, "end", "end"] };
    expect(pointerToCoord(x, 100, scroller(0), narrow, 50).col).toBe(col);
  });
});

describe("scrollCellIntoView with pinned columns", () => {
  it.each([
    ["start", 0],
    ["end", 9],
  ])("keeps the sideways scroll for a cell pinned to the %s", (_, col) => {
    const el = scroller(500);
    scrollCellIntoView(el, { col, row: 0 }, layout);
    expect(el.scrollLeft).toBe(500);
  });

  it("still scrolls a pinned cell into view vertically", () => {
    const el = scroller(500);
    scrollCellIntoView(el, { col: 0, row: 40 }, layout);
    expect(el.scrollLeft).toBe(500);
    expect(el.scrollTop).toBe(41 * 36 - (400 - 36));
  });

  it("scrolls a middle cell sideways past the start band", () => {
    const el = scroller(500);
    scrollCellIntoView(el, { col: 1, row: 0 }, layout);
    expect(el.scrollLeft).toBe(0);
  });
});
