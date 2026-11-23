import { cleanup, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { ExpandedState } from "@/registry/default/blocks/data-grid/group-types";
import { ALL_MODES, makeRows, mountMode, type Mounted } from "./modes";

const DETAIL = 120;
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
  const mount = (props: Record<string, unknown> = {}, extra: Parameters<typeof mountMode>[1] = {}) => mountMode(mode, { ...extra, props: { detailHeight: DETAIL, ...props } });

  it("opens a detail row under its row and keeps it with the row through a sort and a filter", async () => {
    const grid = await mount();
    grid.act(() => grid.state().actions.toggleDetail("r1"));
    expectDetailsFollowView(grid, ["r1"]);
    grid.setSorts([{ columnId: "n", direction: "desc" }]);
    await grid.settle();
    expectDetailsFollowView(grid, ["r1"]);
    grid.setFilters([{ columnId: "n", operator: "gt", value: "2" }]);
    await grid.settle();
    expectDetailsFollowView(grid, ["r1"]);
    grid.setFilters([]);
    await grid.settle();
    expectDetailsFollowView(grid, ["r1"]);
    expect(grid.state().detailExpanded).toEqual(open("r1"));
  });

  it("closes the detail row of a row that leaves the data and keeps the open rows that stay", async () => {
    const onDetailExpandedChange = vi.fn();
    const grid = await mount({ defaultDetailExpanded: open("r1", "r2"), onDetailExpandedChange });
    expectDetailsFollowView(grid, ["r1", "r2"]);
    if (mode === "L" || mode === "Z") grid.act(() => void grid.state().actions.deleteRows(["r1"]));
    else grid.replaceData(grid.held().filter((row) => row.id !== "r1"));
    await waitFor(() => expect(grid.dataIds()).not.toContain("r1"));
    await grid.settle();
    expect(grid.state().detailExpanded).toEqual(open("r2"));
    expect(onDetailExpandedChange).toHaveBeenLastCalledWith(open("r2"));
    expectDetailsFollowView(grid, ["r2"]);
  });

  it("follows a controlled detailExpanded and keeps a toggle whose echo comes back", async () => {
    let grid: Mounted | null = null;
    const onDetailExpandedChange = (next: ExpandedState) => grid!.setProps({ detailExpanded: next });
    grid = await mount({ detailExpanded: open("r2"), onDetailExpandedChange });
    expectDetailsFollowView(grid, ["r2"]);
    grid.act(() => grid!.state().actions.toggleDetail("r0"));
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

describe("lazy holes", () => {
  it("gives an unloaded row no detail row until its block loads", async () => {
    const grid = await mountMode("Z", { rows: makeRows(8), initialLoad: 4, props: { detailHeight: DETAIL, defaultDetailExpanded: { mode: "expanded", ids: [] } } });
    const geometry = grid.state().rowGeometry;
    expect(geometry.count).toBe(8);
    expect([3, 4, 5].map((i) => geometry.detailOf(i))).toEqual([DETAIL, 0, 0]);
    await grid.load(4, 8);
    await waitFor(() => expect(grid.viewIds()[5]).toBe("r5"));
    expect(grid.state().rowGeometry.detailOf(5)).toBe(DETAIL);
  });
});
