import { cleanup, waitFor } from "@testing-library/react";
import { memo } from "react";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { useDataGridStore } from "@/registry/default/blocks/data-grid/store";
import { ALL_MODES, makeRows, mountMode, type Mounted, type Row } from "./modes";

const ROW_HEIGHT = 36;
const getRowHeight = (row: Row) => 30 + row.n * 10;

/** The height each shown view row must have: its row's `getRowHeight`, or the root row height for a hole. */
function expectHeightsFollowView(grid: Mounted) {
  const ids = grid.viewIds();
  const geometry = grid.state().rowGeometry;
  expect(geometry.count).toBe(ids.length);
  const expected = ids.map((id) => (id === "" ? ROW_HEIGHT : getRowHeight({ id, name: "", n: grid.cell(id, "n") as number })));
  expect(ids.map((_, i) => geometry.heightOf(i))).toEqual(expected);
}

beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 360 });
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 800 });
});

afterEach(cleanup);

describe.each(ALL_MODES)("row heights in mode %s", (mode) => {
  const mount = (props: Record<string, unknown> = {}, extra: Parameters<typeof mountMode>[1] = {}) => mountMode(mode, { ...extra, props: { getRowHeight, ...props } });

  it("lays out the shown rows by getRowHeight", async () => {
    const grid = await mount();
    expect(grid.state().rowGeometry.uniform).toBeNull();
    expectHeightsFollowView(grid);
  });

  it("keeps each height with its row through a sort and a filter", async () => {
    const grid = await mount();
    grid.setSortState([{ columnId: "n", direction: "desc" }]);
    await grid.settle();
    expectHeightsFollowView(grid);
    grid.setFilterState([{ columnId: "n", operator: "gt", value: "1" }]);
    await grid.settle();
    expectHeightsFollowView(grid);
  });

  it("re-lays a row whose write changes its height", async () => {
    const grid = await mount();
    const before = grid.state().rowGeometry;
    grid.act(() => void grid.state().actions.updateCells([{ rowId: "r1", columnId: "n", value: 9 }], { source: "paste" }));
    await grid.settle();
    expect(grid.cell("r1", "n")).toBe(9);
    expect(grid.state().rowGeometry).not.toBe(before);
    expectHeightsFollowView(grid);
  });

  it("keeps the geometry for a new inline getRowHeight with the same heights", async () => {
    const grid = await mount();
    const before = grid.state().rowGeometry;
    grid.setProps({ getRowHeight: (row: Row) => getRowHeight(row) });
    await grid.settle();
    expect(grid.state().rowGeometry).toBe(before);
  });

  it("refills the heights of a new page, a data swap, or a loaded block", async () => {
    const all = makeRows(8);
    const grid = await mount({}, { rows: all, initialLoad: 4 });
    expectHeightsFollowView(grid);
    const before = { ids: grid.viewIds().join(), geometry: grid.state().rowGeometry };
    if (mode === "PC") grid.goToPage(2);
    else if (mode === "Z") await grid.load(4, 8);
    // Uncontrolled local data changes through a row operation.
    else if (mode === "L") grid.act(() => void grid.state().actions.deleteRows(["r0", "r1", "r2", "r3"]));
    else grid.replaceData(all.slice(4, 8));
    await waitFor(() => expect(grid.viewIds().join()).not.toBe(before.ids));
    expect(grid.viewIds()).not.toContain("");
    expect(grid.state().rowGeometry).not.toBe(before.geometry);
    expectHeightsFollowView(grid);
  });

  it("keeps a uniform geometry that no write or re-render replaces without getRowHeight", async () => {
    let renders = 0;
    // memo: only a store change, not a parent re-render, may render the reader.
    const Reader = memo(function Reader() {
      useDataGridStore((s) => s.rowGeometry);
      renders++;
      return null;
    });
    const grid = await mountMode(mode, { Child: Reader });
    const geometry = grid.state().rowGeometry;
    const rendered = renders;
    expect(geometry.uniform).toBe(ROW_HEIGHT);
    grid.setProps({ readOnly: false });
    grid.act(() => void grid.state().actions.updateCells([{ rowId: "r1", columnId: "n", value: 9 }], { source: "stream" }));
    await grid.settle();
    expect(grid.state().rowGeometry).toBe(geometry);
    expect(renders).toBe(rendered);
  });
});

describe("lazy holes", () => {
  it("gives an unloaded row the root row height until its block loads", async () => {
    const grid = await mountMode("Z", { rows: makeRows(8), initialLoad: 4, props: { getRowHeight } });
    const geometry = grid.state().rowGeometry;
    expect(geometry.count).toBe(8);
    expect(geometry.heightOf(5)).toBe(ROW_HEIGHT);
    await grid.load(4, 8);
    await waitFor(() => expect(grid.viewIds()[5]).toBe("r5"));
    expect(grid.state().rowGeometry.heightOf(5)).toBe(getRowHeight({ id: "r5", name: "", n: 5 }));
  });
});
