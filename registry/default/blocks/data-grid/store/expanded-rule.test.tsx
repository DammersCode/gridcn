import { act, render } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DataGridBody, DataGridProvider, DataGridRoot, type ColumnDef } from "../data-grid";
import { useDataGridStoreApi } from ".";
import { detailRows } from "@/registry/default/blocks/data-grid/detail-rows";
import { treeData } from "@/registry/default/blocks/data-grid/tree-data";
import { createDataGridStore } from "./create-store";
import { getInternalActions } from "./internal-actions";
import type { InternalSyncProps } from "./types";
import { groupRowMetaAt } from "./group-positions";
import { rowIdAtViewRow } from "./view-rows";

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
  const base = { data: seed(), columns, getRowId: (row: Row) => row.id, tree: treeData, getParentId: (row: Row) => row.parent, ...props } as unknown as InternalSyncProps;
  const store = createDataGridStore(base);
  const state = () => store.getState();
  const ids = () => state().viewIndex.map((_, row) => rowIdAtViewRow(state(), row));
  const sync = (next: Partial<InternalSyncProps>) => {
    getInternalActions(store)._syncConfig({ ...base, ...next } as InternalSyncProps);
    getInternalActions(store)._syncProps({ ...base, ...next } as InternalSyncProps);
  };
  return { state, actions: state().actions, ids, sync };
}

const startsWithA = ({ row }: { row: unknown }) => (row as Row | undefined)?.name.startsWith("A") === true;

afterEach(() => vi.restoreAllMocks());

describe("expanded mode depth", () => {
  it("opens the levels up to depth, and an id flips its parent", () => {
    expect(make({ defaultExpanded: { mode: "depth", depth: 1, ids: [] } }).ids()).toEqual(["a", "a1", "a2", "b", "b1", "c"]);
    expect(make({ defaultExpanded: { mode: "depth", depth: 1, ids: ["b", "a1"] } }).ids()).toEqual(["a", "a1", "a1x", "a2", "b", "c"]);
  });

  it("toggles a parent into ids and keeps the depth", () => {
    const onExpandedChange = vi.fn();
    const { actions, ids } = make({ defaultExpanded: { mode: "depth", depth: 1, ids: [] }, onExpandedChange });
    actions.toggleGroup("a");
    expect(onExpandedChange).toHaveBeenLastCalledWith({ mode: "depth", depth: 1, ids: ["a"] });
    expect(ids()).toEqual(["a", "b", "b1", "c"]);
  });

  it("applies a controlled change of the depth alone", () => {
    const { ids, sync } = make({ expanded: { mode: "depth", depth: 1, ids: [] } });
    sync({ expanded: { mode: "depth", depth: 2, ids: [] } });
    expect(ids()).toEqual(["a", "a1", "a1x", "a2", "b", "b1", "c"]);
  });

  it("opens the rows of a later data array at their level", () => {
    const { ids, sync } = make({ defaultExpanded: { mode: "depth", depth: 1, ids: [] } });
    sync({ data: [...seed(), { id: "c1", parent: "c", name: "Cocoa", region: "north", team: "x" }] });
    expect(ids().slice(-2)).toEqual(["c", "c1"]);
  });

  it("opens two-column groups down to the depth", () => {
    const grouped = (depth: number) => make({ getParentId: undefined, defaultGroupBy: ["region", "team"], defaultExpanded: { mode: "depth", depth, ids: [] } }).state().viewIndex.length;
    expect([0, 1, 2].map(grouped)).toEqual([2, 6, 13]);
  });

  it("reads a depth that is no whole number from 0 as collapsed, and Infinity as expanded", () => {
    expect(make({ defaultExpanded: { mode: "depth", depth: -1, ids: [] } }).state().expanded).toEqual({ mode: "collapsed", ids: [] });
    expect(make({ defaultExpanded: { mode: "depth", depth: Infinity, ids: [] } }).state().expanded).toEqual({ mode: "expanded", ids: [] });
  });
});

describe("isExpandedByDefault", () => {
  it("starts in mode rule and opens the parents it picks, with the level and the row", () => {
    const rule = vi.fn(startsWithA);
    const { state, ids } = make({ isExpandedByDefault: rule });
    expect(state().expanded).toEqual({ mode: "rule", ids: [] });
    expect(ids()).toEqual(["a", "a1", "a1x", "a2", "b", "c"]);
    expect(rule).toHaveBeenCalledWith({ rowId: "a1", level: 2, row: expect.objectContaining({ id: "a1" }) });
  });

  it("follows the rule for rows that arrive later", () => {
    const { ids, sync } = make({ isExpandedByDefault: startsWithA });
    const late = [...seed(), { id: "d", parent: null, name: "Apricot", region: "north", team: "x" }, { id: "d1", parent: "d", name: "Date", region: "north", team: "x" }];
    sync({ data: late, isExpandedByDefault: startsWithA });
    expect(ids().slice(-2)).toEqual(["d", "d1"]);
  });

  it("flips the rule for the ids on top of it", () => {
    expect(make({ isExpandedByDefault: startsWithA, defaultExpanded: { mode: "rule", ids: ["a", "b"] } }).ids()).toEqual(["a", "b", "b1", "c"]);
  });

  it("passes the group level and no row for a group row", () => {
    const rule = vi.fn(({ level }: { level: number }) => level === 1);
    const { state } = make({ getParentId: undefined, defaultGroupBy: ["region", "team"], isExpandedByDefault: rule });
    expect(state().viewIndex).toHaveLength(6);
    expect(rule).toHaveBeenCalledWith({ rowId: expect.stringContaining("region=north"), level: 1, row: undefined });
  });

  it("keeps the view when only the function identity changes, and uses the latest function on the next full layout", () => {
    const { state, sync, actions } = make({ isExpandedByDefault: startsWithA });
    const view = state().viewIndex;
    const next = vi.fn(() => false);
    sync({ isExpandedByDefault: next });
    expect(state().viewIndex).toBe(view);
    expect(next).not.toHaveBeenCalled();
    actions.setSorts([{ columnId: "name", direction: "desc" }]);
    expect(next).toHaveBeenCalled();
  });

  it("calls the rule of the latest render through the provider when only the function changed", () => {
    let api: ReturnType<typeof useDataGridStoreApi> | null = null;
    function Probe() {
      api = useDataGridStoreApi();
      return null;
    }
    const tree = (rule: (ctx: { row: unknown }) => boolean) => (
      <DataGridProvider columns={columns} defaultData={seed()} getRowId={(row: Row) => row.id} tree={treeData} getParentId={(row: Row) => row.parent} isExpandedByDefault={rule}>
        <Probe />
      </DataGridProvider>
    );
    const view = render(tree(startsWithA));
    const latest = vi.fn(() => false);
    view.rerender(tree(latest));
    act(() => api!.getState().actions.setSorts([{ columnId: "name", direction: "desc" }]));
    expect(latest).toHaveBeenCalled();
    view.unmount();
  });

  it("answers aria-expanded and a toggle from the rows as laid out, after the rule changes its answer", () => {
    let openA = true;
    const tree = make({ isExpandedByDefault: ({ rowId }: { rowId: string }) => rowId === "a" && openA });
    expect(tree.ids()).toEqual(["a", "a1", "a2", "b", "c"]);
    openA = false;
    tree.actions.toggleGroup("a");
    expect(tree.ids()).toEqual(["a", "b", "c"]);
    expect(tree.state().expanded).toEqual({ mode: "rule", ids: ["a"] });

    let openGroups = true;
    const grouped = make({ getParentId: undefined, defaultGroupBy: ["region"], isExpandedByDefault: () => openGroups });
    const shown = grouped.state().viewIndex.length;
    openGroups = false;
    expect(groupRowMetaAt(grouped.state(), 0)?.expanded).toBe(true);
    grouped.actions.toggleGroup(grouped.state().groupLayout!.rows[0]!.id);
    expect(grouped.state().viewIndex.length).toBeLessThan(shown);
  });

  it("keeps a row closed when the rule throws, and reports once", () => {
    const reportError = vi.fn();
    vi.stubGlobal("reportError", reportError);
    const { ids } = make({ isExpandedByDefault: () => { throw new Error("boom"); } });
    expect(ids()).toEqual(["a", "b", "c"]);
    return new Promise<void>((resolve) => queueMicrotask(() => {
      expect(reportError).toHaveBeenCalledTimes(1);
      vi.unstubAllGlobals();
      resolve();
    }));
  });

  it("keeps a row closed when the rule returns a promise, and warns once", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { ids } = make({ isExpandedByDefault: (() => Promise.resolve(true)) as never });
    expect(ids()).toEqual(["a", "b", "c"]);
    expect(warn.mock.calls).toEqual([["[data-grid] isExpandedByDefault returned a promise, so the row stays closed. Return true or false directly."]]);
  });

  it("renders the open rows in the server HTML", () => {
    const html = (props: Record<string, unknown>) =>
      renderToString(
        <DataGridProvider columns={columns} defaultData={seed()} getRowId={(row: Row) => row.id} tree={treeData} getParentId={(row: Row) => row.parent} {...props}>
          <DataGridRoot aria-label="Fruit">
            <DataGridBody />
          </DataGridRoot>
        </DataGridProvider>,
      );
    expect(html({})).not.toContain("Apple");
    expect(html({ defaultExpanded: { mode: "depth", depth: 1, ids: [] } })).toContain("Apple");
    expect(html({ isExpandedByDefault: startsWithA })).toContain("Axe");
  });
});

describe("a bad depth", () => {
  it("reads as collapsed and warns once per grid", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { state, actions } = make({ defaultExpanded: { mode: "depth", depth: 1.5, ids: [] } });
    actions.setExpanded({ mode: "depth", depth: -1, ids: [] });
    expect(state().expanded).toEqual({ mode: "collapsed", ids: [] });
    expect(warn.mock.calls.filter(([message]) => String(message).includes('expanded mode "depth"'))).toEqual([
      ['[data-grid] expanded mode "depth" takes a whole number from 0 as depth; got 1.5, so the grid reads it as mode "collapsed". Pass a whole number, or mode "expanded" for every level.'],
    ]);
  });
});

describe("detail rows", () => {
  it("read mode depth and rule as every detail row closed, and warn once", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { state, actions } = make({ getParentId: undefined, tree: undefined, detail: detailRows, renderDetail: () => null, defaultDetailExpanded: { mode: "depth", depth: 1, ids: [] } } as unknown as Partial<InternalSyncProps>);
    expect(state().detailExpanded).toEqual({ mode: "collapsed", ids: [] });
    actions.setDetailExpanded({ mode: "rule", ids: [] });
    expect(state().detailExpanded).toEqual({ mode: "collapsed", ids: [] });
    expect(warn.mock.calls.filter(([message]) => String(message).includes("detailExpanded"))).toHaveLength(1);
  });
});
