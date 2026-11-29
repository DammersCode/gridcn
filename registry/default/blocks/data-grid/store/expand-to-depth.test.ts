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

const grouped = (props: Partial<InternalSyncProps> = {}) => make({ tree: treeData, getParentId: undefined, defaultGroupBy: ["region", "team"], ...props });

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

  it("stores the form with fewer ids, and acts as collapseAll at 0 and expandAll at Infinity", () => {
    const { state, actions } = make();
    expect(actions.expandToDepth(1)).toEqual({ ok: true });
    expect(state().expanded).toEqual({ mode: "expanded", ids: ["a1"] });
    actions.expandToDepth(0);
    expect(state().expanded).toEqual(COLLAPSED);
    actions.expandToDepth(Infinity);
    expect(state().expanded).toEqual(EXPANDED);
  });

  it("emits once under a controlled expanded and applies at once", () => {
    const onExpandedChange = vi.fn();
    const { actions, ids } = make({ expanded: COLLAPSED, onExpandedChange });
    actions.expandToDepth(1);
    expect(onExpandedChange.mock.calls).toEqual([[{ mode: "expanded", ids: ["a1"] }]]);
    expect(ids()).toEqual(["a", "a1", "a2", "b", "b1", "c"]);
  });

  it("keeps the parents that a filter holds open and counts the parents the filter hides", () => {
    const { actions, ids } = make();
    actions.setFilters([{ columnId: "name", operator: "equals", value: "Axe" }]);
    actions.expandToDepth(0);
    expect(ids()).toEqual(["a", "a1", "a1x"]);
    actions.expandToDepth(1);
    actions.setFilters([]);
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

  it("refuses a cut that needs more than 10,000 ids in both forms and announces it", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const count = 10_001;
    const rows: Row[] = [];
    for (let i = 0; i < count; i++) {
      rows.push({ id: `r${i}`, parent: null, name: "", region: "", team: "" });
      rows.push({ id: `c${i}`, parent: `r${i}`, name: "", region: "", team: "" });
      rows.push({ id: `g${i}`, parent: `c${i}`, name: "", region: "", team: "" });
    }
    const { state, actions } = make({ defaultData: rows });
    expect(actions.expandToDepth(1)).toEqual({ ok: false, reason: "limit" });
    expect(state().expanded).toEqual(COLLAPSED);
    expect(state().liveAnnouncement?.kind).toBe("groupTooManyOpen");
    expect(warn.mock.calls).toEqual([["[data-grid] expandToDepth(1) needs more than 10,000 ids in the expanded state, so the grid keeps the open rows. Pass a smaller depth, or filter the rows first."]]);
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
  });
});

describe("expandToDepth under a pivot", () => {
  it("opens and closes the group rows and keeps the pivot", () => {
    const { state, actions } = make({ tree: treeData, getParentId: undefined, defaultGroupBy: ["region", "team"], defaultPivot: { columnIds: ["name"] }, defaultExpanded: { mode: "collapsed", ids: [] } });
    expect(state().viewIndex).toHaveLength(2);
    actions.expandToDepth(1);
    expect(state().pivotColumnIds).toEqual(["name"]);
    expect(state().viewIndex).toHaveLength(6);
    actions.expandToDepth(0);
    expect(state().viewIndex).toHaveLength(2);
  });
});

describe("expandToDepth on the server", () => {
  it("does nothing on a server tree and on server groups, and warns once", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const onExpandedChange = vi.fn();
    for (const grid of [make({ groupMode: "server", onExpandedChange }), grouped({ groupMode: "server", groupLayout: { rows: [], leafCount: 0 }, onExpandedChange })]) {
      expect(grid.actions.expandToDepth(1)).toEqual({ ok: false, reason: "server-groups" });
      grid.actions.expandToDepth(2);
      expect(grid.state().expanded).toEqual(COLLAPSED);
    }
    expect(onExpandedChange).not.toHaveBeenCalled();
    expect(warn.mock.calls.filter(([message]) => String(message).includes("expandToDepth"))).toEqual([
      ['[data-grid] expandToDepth is not available under groupMode="server", because server groups and server trees open one parent at a time. Open a parent with toggleGroup(id).'],
      ['[data-grid] expandToDepth is not available under groupMode="server", because server groups and server trees open one parent at a time. Open a parent with toggleGroup(id).'],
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
