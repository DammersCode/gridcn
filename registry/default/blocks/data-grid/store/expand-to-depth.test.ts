import { afterEach, describe, expect, it, vi } from "vitest";
import type { ColumnDef } from "../types";
import { createDataGridStore } from "./create-store";
import { COLLAPSED, EXPANDED } from "./group-state";
import type { InternalSyncProps } from "./types";
import { rowIdAtViewRow } from "./view-rows";
import { treeData } from "@/registry/default/blocks/data-grid/tree-data";

type Row = { id: string; parent: string | null; name: string; region: string; team: string };

const columns: ColumnDef<Row, unknown>[] = [
  { id: "name", header: "Name", accessorKey: "name" },
  { id: "region", header: "Region", accessorKey: "region" },
  { id: "team", header: "Team", accessorKey: "team" },
];

// a > a1 > a1x and b > b1: parents a and b at level 1, a1 at level 2.
const seed = (): Row[] => [
  { id: "a", parent: null, name: "Alpha", region: "north", team: "x" },
  { id: "a1", parent: "a", name: "Apple", region: "north", team: "y" },
  { id: "a2", parent: "a", name: "Avocado", region: "south", team: "x" },
  { id: "a1x", parent: "a1", name: "Axe", region: "south", team: "y" },
  { id: "b", parent: null, name: "Beta", region: "north", team: "x" },
  { id: "b1", parent: "b", name: "Banana", region: "south", team: "x" },
  { id: "c", parent: null, name: "Cherry", region: "north", team: "y" },
];

function make(props: Partial<InternalSyncProps> = {}) {
  const store = createDataGridStore({ defaultData: seed(), columns, getRowId: (row: Row) => row.id, tree: treeData, getParentId: (row: Row) => row.parent, ...props } as unknown as InternalSyncProps);
  const state = () => store.getState();
  const ids = () => state().viewIndex.map((_, row) => rowIdAtViewRow(state(), row));
  return { state, actions: state().actions, ids };
}

const grouped = (props: Partial<InternalSyncProps> = {}) => make({ getParentId: undefined, defaultGroupBy: ["region", "team"], ...props });

afterEach(() => vi.restoreAllMocks());

describe("expandToDepth in a tree", () => {
  it.each([
    [0, ["a", "b", "c"]],
    [1, ["a", "a1", "a2", "b", "b1", "c"]],
    [2, ["a", "a1", "a1x", "a2", "b", "b1", "c"]],
    [Infinity, ["a", "a1", "a1x", "a2", "b", "b1", "c"]],
  ])("shows the rows down to level %s + 1", (depth, view) => {
    const { actions, ids } = make({ defaultExpanded: { mode: "collapsed", ids: ["a1"] } });
    actions.expandToDepth(depth);
    expect(ids()).toEqual(view);
  });

  it("stores the depth with no ids, and acts as expandAll at Infinity", () => {
    const { state, actions } = make();
    expect(actions.expandToDepth(1)).toEqual({ ok: true });
    expect(state().expanded).toEqual({ mode: "depth", depth: 1, ids: [] });
    actions.expandToDepth(0);
    expect(state().expanded).toEqual({ mode: "depth", depth: 0, ids: [] });
    actions.expandToDepth(Infinity);
    expect(state().expanded).toEqual(EXPANDED);
  });

  it("emits once under a controlled expanded and applies at once", () => {
    const onExpandedChange = vi.fn();
    const { actions, ids } = make({ expanded: COLLAPSED, onExpandedChange });
    actions.expandToDepth(1);
    expect(onExpandedChange.mock.calls).toEqual([[{ mode: "depth", depth: 1, ids: [] }]]);
    expect(ids()).toEqual(["a", "a1", "a2", "b", "b1", "c"]);
  });

  it("keeps the parents that a filter holds open and counts the parents the filter hides", () => {
    const { actions, ids } = make();
    actions.setFilterState([{ columnId: "name", operator: "equals", value: "Axe" }]);
    actions.expandToDepth(0);
    expect(ids()).toEqual(["a", "a1", "a1x"]);
    actions.expandToDepth(1);
    actions.setFilterState([]);
    expect(ids()).toEqual(["a", "a1", "a2", "b", "b1", "c"]);
  });

  it("changes nothing for a negative or fractional depth and warns once", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const onExpandedChange = vi.fn();
    const { state, actions } = make({ onExpandedChange });
    for (const depth of [-1, 1.5, Number.NaN]) expect(actions.expandToDepth(depth)).toEqual({ ok: false, reason: "invalid" });
    expect(state().expanded).toEqual(COLLAPSED);
    expect(onExpandedChange).not.toHaveBeenCalled();
    expect(warn.mock.calls).toEqual([["[data-grid] expandToDepth takes a whole number from 0, or Infinity; got -1"]]);
  });

  it("opens more than 10,000 parents, because the depth needs no ids", () => {
    const count = 10_001;
    const rows: Row[] = [];
    for (let i = 0; i < count; i++) {
      rows.push({ id: `r${i}`, parent: null, name: "", region: "", team: "" });
      rows.push({ id: `c${i}`, parent: `r${i}`, name: "", region: "", team: "" });
      rows.push({ id: `g${i}`, parent: `c${i}`, name: "", region: "", team: "" });
    }
    const { state, actions } = make({ defaultData: rows });
    expect(actions.expandToDepth(1)).toEqual({ ok: true });
    expect(state().viewIndex).toHaveLength(2 * count);
  });
});

describe("the expanded id cap", () => {
  const manyIds = (count: number) => Array.from({ length: count }, (_, i) => `x${i}`);

  it("keeps 10,000 ids of setExpanded and warns once", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { state, actions } = make();
    actions.setExpanded({ mode: "collapsed", ids: manyIds(10_001) });
    actions.setExpanded({ mode: "collapsed", ids: [...manyIds(10_002)].reverse() });
    expect(state().expanded.ids).toHaveLength(10_000);
    expect(warn.mock.calls).toEqual([["[data-grid] expanded holds more than 10,000 group ids, so the grid keeps the first 10,000"]]);
  });

  it("warns once when toggleGroup cannot open a group at the cap", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { state, actions } = make({ defaultExpanded: { mode: "collapsed", ids: manyIds(10_000) } });
    actions.toggleGroup("a");
    actions.toggleGroup("b");
    expect(state().expanded.ids).not.toContain("a");
    expect(warn.mock.calls).toEqual([["[data-grid] expanded holds 10,000 group ids, so toggleGroup opened nothing. Close groups first, or use mode \"expanded\" and list the closed groups."]]);
  });

  it("announces and warns once when reveal cannot open a parent at the cap", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { state, actions } = make({ defaultExpanded: { mode: "collapsed", ids: manyIds(10_000) } });
    const before = state().liveAnnouncement;
    actions.reveal("a1x");
    expect(state().liveAnnouncement).not.toBe(before);
    actions.reveal("b1");
    expect(state().expanded.ids).not.toContain("a");
    expect(warn.mock.calls).toEqual([["[data-grid] expanded holds 10,000 group ids, so reveal could not open every parent of the row. Close groups first, or use mode \"expanded\" and list the closed groups."]]);
  });
});

describe("expandToDepth on groups", () => {
  it.each([
    [0, 2],
    [1, 6],
    [2, 13],
    [Infinity, 13],
  ])("opens the group levels below %s and closes the deeper ones", (depth, rows) => {
    const { state, actions } = grouped({ defaultExpanded: { mode: "expanded", ids: [] } });
    actions.expandToDepth(depth);
    expect(state().viewIndex).toHaveLength(rows);
  });

  it("walks a group with more child groups than a spread can pass", () => {
    const count = 1_000_000;
    const rows: Row[] = Array.from({ length: count }, (_, i) => ({ id: `r${i}`, parent: null, name: "", region: "north", team: `t${i}` }));
    const { state, actions } = grouped({ defaultData: rows });
    actions.expandToDepth(1);
    expect(state().viewIndex).toHaveLength(count + 1);
  }, 60_000);
});

describe("expandToDepth under a pivot", () => {
  it("opens and closes the group rows and keeps the pivot", () => {
    const { state, actions } = make({ getParentId: undefined, defaultGroupBy: ["region", "team"], defaultPivot: { columnIds: ["name"] }, defaultExpanded: { mode: "collapsed", ids: [] } });
    expect(state().viewIndex).toHaveLength(2);
    actions.expandToDepth(1);
    expect(state().pivotColumnIds).toEqual(["name"]);
    expect(state().viewIndex).toHaveLength(6);
    actions.expandToDepth(0);
    expect(state().viewIndex).toHaveLength(2);
  });
});

describe("expandToDepth on the server", () => {
  it("sets the depth on a server tree and on server groups, and refuses Infinity with one warning", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const onExpandedChange = vi.fn();
    for (const grid of [make({ groupMode: "server", onExpandedChange }), grouped({ groupMode: "server", groupLayout: { rows: [], leafCount: 0 }, onExpandedChange })]) {
      expect(grid.actions.expandToDepth(Infinity)).toEqual({ ok: false, reason: "server-groups" });
      expect(grid.state().expanded).toEqual(COLLAPSED);
      expect(grid.actions.expandToDepth(2)).toEqual({ ok: true });
      expect(grid.state().expanded).toEqual({ mode: "depth", depth: 2, ids: [] });
    }
    expect(onExpandedChange.mock.calls).toEqual([[{ mode: "depth", depth: 2, ids: [] }], [{ mode: "depth", depth: 2, ids: [] }]]);
    expect(warn.mock.calls.filter(([message]) => String(message).includes("expandToDepth"))).toEqual([
      ['[data-grid] expandToDepth(Infinity) is not available under groupMode="server", because Infinity sets mode "expanded", which a server grid keeps collapsed as it does for expandAll(). Pass a whole number, such as the number of levels.'],
      ['[data-grid] expandToDepth(Infinity) is not available under groupMode="server", because Infinity sets mode "expanded", which a server grid keeps collapsed as it does for expandAll(). Pass a whole number, such as the number of levels.'],
    ]);
  });

  it("keeps server groups closed for an expanded mode and names the fix in the warning", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const grid = grouped({ groupMode: "server", groupLayout: { rows: [], leafCount: 0 } });
    grid.actions.setExpanded({ mode: "expanded", ids: [] });
    expect(grid.state().expanded).toEqual(COLLAPSED);
    expect(warn.mock.calls).toEqual([['[data-grid] expanded mode "expanded" is not available under groupMode="server", so the grid keeps every group collapsed. Open a group with toggleGroup(id), or pass mode "collapsed" with the open group ids.']]);
  });
});
