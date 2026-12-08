import { cleanup, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { ExpandedState } from "@/registry/default/blocks/data-grid/group-types";
import { ALL_MODES, makeRows, mountMode, type Mounted } from "./modes";
import { detailRows } from "@/registry/default/blocks/data-grid/detail-rows";

const DETAIL = 120;
const renderDetail = () => null;
const open = (...ids: string[]): ExpandedState => ({ mode: "collapsed", ids });

/** Each shown view row has a detail row exactly when its id is open. */
function expectDetailsFollowView(grid: Mounted, openIds: readonly string[]) {
  const geometry = grid.state().rowGeometry;
  const ids = grid.viewIds();
  expect(ids.map((_, i) => geometry.detailOf(i))).toEqual(ids.map((id) => (openIds.includes(id) ? DETAIL : 0)));
}

beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 360 });
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 800 });
});

afterEach(cleanup);

describe.each(ALL_MODES)("detail rows in mode %s", (mode) => {
  const mount = (props: Record<string, unknown> = {}, extra: Parameters<typeof mountMode>[1] = {}) => mountMode(mode, { ...extra, props: { detailHeight: DETAIL, detail: detailRows, renderDetail, ...props } });

  it("opens a detail row under its row and keeps it with the row through a sort and a filter", async () => {
    const grid = await mount();
    grid.act(() => grid.state().actions.toggleDetail("r1"));
    expectDetailsFollowView(grid, ["r1"]);
    grid.setSortState([{ columnId: "n", direction: "desc" }]);
    await grid.settle();
    expectDetailsFollowView(grid, ["r1"]);
    grid.setFilterState([{ columnId: "n", operator: "gt", value: "2" }]);
    await grid.settle();
    expectDetailsFollowView(grid, ["r1"]);
    grid.setFilterState([]);
    await grid.settle();
    expectDetailsFollowView(grid, ["r1"]);
    expect(grid.state().detailExpanded).toEqual(open("r1"));
  });

  it("keeps the open id of a row that leaves the data, without an emit, and opens it when the row returns", async () => {
    const onDetailExpandedChange = vi.fn();
    const grid = await mount({ defaultDetailExpanded: open("r1", "r2"), onDetailExpandedChange });
    expectDetailsFollowView(grid, ["r1", "r2"]);
    if (mode === "L" || mode === "Z") grid.act(() => void grid.state().actions.deleteRows(["r1"]));
    else grid.replaceData(grid.held().filter((row) => row.id !== "r1"));
    await waitFor(() => expect(grid.dataIds()).not.toContain("r1"));
    await grid.settle();
    expectDetailsFollowView(grid, ["r2"]);
    if (mode !== "L" && mode !== "Z") {
      grid.replaceData(makeRows().slice(0, grid.mode === "PS" ? 4 : 6));
      await waitFor(() => expect(grid.dataIds()).toContain("r1"));
      expectDetailsFollowView(grid, ["r1", "r2"]);
    }
    expect(grid.state().detailExpanded).toEqual(open("r1", "r2"));
    expect(onDetailExpandedChange).not.toHaveBeenCalled();
  });

  it("keeps a controlled state equal to a prop whose parent ignores the emits while rows leave and return", async () => {
    const prop = open("r1");
    const grid = await mount({ detailExpanded: prop, onDetailExpandedChange: () => {} });
    // Uncontrolled data (L) and the lazy hook (Z) replace no rows here; the server-mode cases below cover Z.
    if (mode !== "L" && mode !== "Z") {
      grid.replaceData(grid.held().filter((row) => row.id !== "r1"));
      await grid.settle();
      grid.replaceData(makeRows().slice(0, mode === "PS" ? 4 : 6));
      await grid.settle();
    }
    expect(grid.state().detailExpanded).toEqual(prop);
    expectDetailsFollowView(grid, ["r1"]);
  });

  it("follows a controlled detailExpanded and keeps a toggle whose echo comes back", async () => {
    let grid: Mounted | null = null;
    const onDetailExpandedChange = (next: ExpandedState) => grid!.setProps({ detailExpanded: next });
    grid = await mount({ detailExpanded: open("r2"), onDetailExpandedChange });
    expectDetailsFollowView(grid, ["r2"]);
    grid.act(() => grid.state().actions.toggleDetail("r0"));
    await grid.settle();
    expect(grid.state().detailExpanded).toEqual(open("r2", "r0"));
    expectDetailsFollowView(grid, ["r0", "r2"]);
    grid.setProps({ detailExpanded: open("r3") });
    await grid.settle();
    expectDetailsFollowView(grid, ["r3"]);
  });

  it("opens every loaded row in mode expanded", async () => {
    const grid = await mount({ defaultDetailExpanded: { mode: "expanded", ids: ["r0"] } });
    expectDetailsFollowView(grid, grid.viewIds().filter((id) => id !== "r0"));
  });
});

describe("server modes", () => {
  it("keeps the detail row of a server page through a page swap and back (PS)", async () => {
    const onDetailExpandedChange = vi.fn();
    const all = makeRows(8);
    const grid = await mountMode("PS", { rows: all, props: { detailHeight: DETAIL, detail: detailRows, renderDetail, defaultDetailExpanded: open("r1"), onDetailExpandedChange } });
    grid.replaceData(all.slice(4, 8));
    await waitFor(() => expect(grid.viewIds()).toEqual(["r4", "r5", "r6", "r7"]));
    expect(grid.state().rowGeometry.uniform).toBe(36);
    grid.replaceData(all.slice(0, 4));
    await waitFor(() => expect(grid.viewIds()).toContain("r1"));
    expectDetailsFollowView(grid, ["r1"]);
    expect(onDetailExpandedChange).not.toHaveBeenCalled();
  });

  it("opens the detail row again when a server filter drops its row and then clears (FS)", async () => {
    const onDetailExpandedChange = vi.fn();
    const all = makeRows();
    const grid = await mountMode("FS", { rows: all, props: { detailHeight: DETAIL, detail: detailRows, renderDetail, defaultDetailExpanded: open("r1"), onDetailExpandedChange } });
    grid.setFilterState([{ columnId: "n", operator: "gt", value: "2" }]);
    grid.replaceData(all.filter((row) => row.n > 2));
    await waitFor(() => expect(grid.viewIds()).not.toContain("r1"));
    expect(grid.state().rowGeometry.uniform).toBe(36);
    grid.setFilterState([]);
    grid.replaceData(all);
    await waitFor(() => expect(grid.viewIds()).toContain("r1"));
    expectDetailsFollowView(grid, ["r1"]);
    expect(onDetailExpandedChange).not.toHaveBeenCalled();
  });

  it("keeps the detail row of a row whose block unloads and opens it when the block loads again (Z)", async () => {
    const onDetailExpandedChange = vi.fn();
    const grid = await mountMode("Z", { rows: makeRows(100), initialLoad: 10, serverOptions: { maxLoadedRows: 10 }, props: { detailHeight: DETAIL, detail: detailRows, renderDetail, defaultDetailExpanded: open("r1"), onDetailExpandedChange } });
    await waitFor(() => expect(grid.state().rowGeometry.detailOf(1)).toBe(DETAIL));
    await grid.load(80, 90);
    await grid.load(90, 100);
    await waitFor(() => expect(grid.dataIds()[1]).toBe(""));
    expect(grid.state().rowGeometry.detailOf(1)).toBe(0);
    await grid.load(0, 10);
    await waitFor(() => expect(grid.dataIds()[1]).toBe("r1"));
    expect(grid.state().rowGeometry.detailOf(1)).toBe(DETAIL);
    expect(grid.state().detailExpanded).toEqual(open("r1"));
    expect(onDetailExpandedChange).not.toHaveBeenCalled();
  });
});

describe("lazy holes", () => {
  it("gives an unloaded row no detail row until its block loads", async () => {
    const grid = await mountMode("Z", { rows: makeRows(8), initialLoad: 4, props: { detailHeight: DETAIL, detail: detailRows, renderDetail, defaultDetailExpanded: { mode: "expanded", ids: [] } } });
    const geometry = grid.state().rowGeometry;
    expect(geometry.count).toBe(8);
    expect([3, 4, 5].map((i) => geometry.detailOf(i))).toEqual([DETAIL, 0, 0]);
    await grid.load(4, 8);
    await waitFor(() => expect(grid.viewIds()[5]).toBe("r5"));
    expect(grid.state().rowGeometry.detailOf(5)).toBe(DETAIL);
  });
});
