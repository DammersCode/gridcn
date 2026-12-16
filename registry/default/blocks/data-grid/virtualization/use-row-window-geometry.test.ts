import { renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { uniformGeometry, variableGeometry, type RowGeometry } from "./row-geometry";
import { anchoredScrollTop } from "./scroll-anchor";
import { MAX_RENDERED_ROWS, useRowWindow } from "./use-row-window";
import { getElementStore } from "./use-scroll-snapshot";

const HEADER_HEIGHT = 36;
const ROW_COUNT = 10_000;
// Rows alternate 20 and 60 px, so every pair of rows is 80 px.
const alternating = (count = ROW_COUNT, extraFirst = 0) => variableGeometry(count, (i) => (i % 2 === 0 ? 20 : 60) + (i === 0 ? extraFirst : 0), 36);

function makeScrollElement(scrollTop: number, clientHeight: number): HTMLDivElement {
  const el = document.createElement("div");
  Object.defineProperty(el, "scrollTop", { value: scrollTop, writable: true, configurable: true });
  Object.defineProperty(el, "clientHeight", { value: clientHeight, writable: true, configurable: true });
  document.body.appendChild(el);
  return el;
}

const windowAt = (scrollTop: number, rowGeometry: RowGeometry, clientHeight = 360) => {
  const ref = { current: makeScrollElement(scrollTop, clientHeight) };
  return renderHook(() => useRowWindow(ref, { rowCount: rowGeometry.count, rowHeight: 36, dataRowTop: HEADER_HEIGHT, rowGeometry })).result.current;
};

describe("useRowWindow with variable row heights", () => {
  it("finds the window edges through the prefix offsets and places the window at offsetOf(start)", () => {
    const geometry = alternating();
    // offset 40000 is the top of row 1000; the bottom edge 40360 falls in row 1009
    const window = windowAt(HEADER_HEIGHT + 40_000, geometry);
    expect(window.start).toBe(999);
    expect(window.end).toBe(1011);
    expect(window.windowTop).toBe(geometry.offsetOf(999));
  });

  it("caps the window at the rendered-row limit for very short rows", () => {
    const window = windowAt(HEADER_HEIGHT + 5000, variableGeometry(ROW_COUNT, () => 1, 36), 600);
    expect(window.end - window.start).toBe(MAX_RENDERED_ROWS);
  });

  it("reaches the last row at the end of the scroll range from the geometry total", () => {
    const window = windowAt(10_000_000, alternating());
    expect(window.end).toBe(ROW_COUNT);
  });

  it("keeps the uniform arithmetic for a uniform geometry", () => {
    const window = windowAt(HEADER_HEIGHT + 1000 * 36, uniformGeometry(ROW_COUNT, 36));
    expect(window).toMatchObject({ start: 999, end: 1011, windowTop: 999 * 36 });
  });

  it("moves the scroll by the height change above the first visible row", () => {
    const el = makeScrollElement(40_036, 360);
    const ref = { current: el };
    const { rerender } = renderHook(({ rowGeometry }) => useRowWindow(ref, { rowCount: ROW_COUNT, rowHeight: 36, dataRowTop: HEADER_HEIGHT, rowGeometry }), {
      initialProps: { rowGeometry: alternating() },
    });
    rerender({ rowGeometry: alternating(ROW_COUNT, 100) });
    expect(el.scrollTop).toBe(40_136);
  });

  const mountAt = (scrollTop: number, rowGeometry: RowGeometry) => {
    const el = makeScrollElement(scrollTop, 360);
    const ref = { current: el };
    const view = renderHook(({ rowGeometry: g }) => useRowWindow(ref, { rowCount: ROW_COUNT, rowHeight: 36, dataRowTop: HEADER_HEIGHT, rowGeometry: g }), { initialProps: { rowGeometry } });
    return { el, rerender: (next: RowGeometry) => view.rerender({ rowGeometry: next }) };
  };
  // The largest scrollTop of a geometry in the 360 px viewport.
  const maxTopOf = (g: RowGeometry) => HEADER_HEIGHT + g.total - 360;

  it("moves the scroll when the rows turn variable and back to uniform above the first visible row", () => {
    const uniform = uniformGeometry(ROW_COUNT, 36);
    const { el, rerender } = mountAt(36_000, uniform);
    rerender(variableGeometry(ROW_COUNT, () => 36, 36, { detailOf: (i) => (i === 5 ? 100 : 0) }));
    expect(el.scrollTop).toBe(36_100);
    rerender(uniformGeometry(ROW_COUNT, 36));
    expect(el.scrollTop).toBe(36_000);
  });

  it("reads no scroll position when one uniform geometry replaces another", () => {
    const { el, rerender } = mountAt(36_000, uniformGeometry(ROW_COUNT, 36));
    // A second subscriber keeps the element store from re-reading its geometry on the re-subscribe.
    getElementStore(el).subscribe(() => {});
    let reads = 0;
    let top = el.scrollTop;
    Object.defineProperty(el, "scrollTop", { get: () => (reads++, top), set: (value: number) => {
      top = value;
    }, configurable: true });
    rerender(uniformGeometry(ROW_COUNT + 1, 36));
    expect(reads).toBe(0);
  });

  it("anchors from the last scroll event when the browser already clamped the scroll at the end of shorter content", () => {
    const tall = alternating(ROW_COUNT, 100);
    const short = alternating();
    const { el, rerender } = mountAt(maxTopOf(tall), tall);
    // The browser clamps the live position to the shorter content before any scroll event reaches the store.
    el.scrollTop = maxTopOf(short);
    rerender(short);
    expect(el.scrollTop).toBe(maxTopOf(short));
  });

  it("anchors from a direct scroll write that no scroll event reported yet", () => {
    const { el, rerender } = mountAt(40_036, alternating());
    // A scroll-into-view write in the same task as the height change.
    el.scrollTop = 200_036;
    rerender(alternating(ROW_COUNT, 100));
    expect(el.scrollTop).toBe(200_136);
  });
});

describe("anchoredScrollTop", () => {
  it("shifts by the offset delta of the first visible row and keeps the offset inside it", () => {
    expect(anchoredScrollTop(alternating(), alternating(ROW_COUNT, 100), 40_036)).toBe(40_136);
  });

  it("leaves the scroll alone for a change below the first visible row", () => {
    const below = variableGeometry(ROW_COUNT, (i) => (i % 2 === 0 ? 20 : 60) + (i === 5000 ? 100 : 0), 36);
    expect(anchoredScrollTop(alternating(), below, 40_036)).toBeNull();
  });

  it("leaves the scroll alone between uniform geometries, at the top, and without a previous geometry", () => {
    expect(anchoredScrollTop(uniformGeometry(ROW_COUNT, 36), uniformGeometry(ROW_COUNT, 28), 5000)).toBeNull();
    expect(anchoredScrollTop(alternating(), alternating(ROW_COUNT, 100), 0)).toBeNull();
    expect(anchoredScrollTop(undefined, alternating(), 5000)).toBeNull();
  });

  it("anchors to the last row when the view shrinks below the first visible row", () => {
    expect(anchoredScrollTop(alternating(), alternating(10, 100), 40_036)).toBe(alternating(10, 100).total);
  });
});

describe("anchoredScrollTop on a scroll back up", () => {
  it("holds the first whole row when the row cut by the top edge grows, and the cut row without a viewport", () => {
    const before = variableGeometry(10, () => 50, 36);
    const after = variableGeometry(10, (i) => (i === 2 ? 150 : 50), 36);
    // scrollTop 120 cuts row 2 (100-150); it grows by 100
    expect(anchoredScrollTop(before, after, 120, 400)).toBe(220);
    expect(anchoredScrollTop(before, after, 120)).toBeNull();
  });
});
