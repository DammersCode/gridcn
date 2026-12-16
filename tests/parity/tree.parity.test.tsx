import { act, cleanup, render, waitFor } from "@testing-library/react";
import type { StoreApi } from "zustand/vanilla";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { DataGridBody, DataGridProvider, DataGridRoot } from "@/registry/default/blocks/data-grid/data-grid";
import { useDataGridStoreApi } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import type { DataGridStoreState } from "@/registry/default/blocks/data-grid/store";
import { fakeTreeServer } from "@/registry/default/blocks/data-grid-server/tree-fake-server.test-helper";
import { useDataGridServerRows, type UseDataGridServerRowsResult } from "@/registry/default/blocks/data-grid-server/use-data-grid-server-rows";
import { fullViewOf } from "@/registry/default/blocks/data-grid/store/compute";
import { pageUnitsOf } from "@/registry/default/blocks/data-grid/store/view-paging";
import { EXPANDED } from "@/registry/default/blocks/data-grid/store/group-state";
import { rowIdAtViewRow } from "@/registry/default/blocks/data-grid/store/view-rows";
import { columns, mountMode, type ModeId, type MountOptions, type Mounted, type Row } from "./modes";
import { treeData } from "@/registry/default/blocks/data-grid/tree-data";

const MOUNT: Partial<Record<ModeId, (options: MountOptions) => Promise<Mounted>>> = {
  L: (options) => mountMode("L", options),
  C: (options) => mountMode("C", options),
  API: (options) => mountMode("API", options),
  PC: (options) => mountMode("PC", options),
  SS: (options) => mountMode("SS", options),
  FS: (options) => mountMode("FS", options),
};
const TREE_MODES = Object.keys(MOUNT) as ModeId[];

type TreeRow = Row & { parent: string | null };

const rows: TreeRow[] = [
  { id: "r0", name: "alpha", n: 3, parent: null },
  { id: "r1", name: "apple", n: 1, parent: "r0" },
  { id: "r2", name: "axe", n: 2, parent: "r1" },
  { id: "r3", name: "beta", n: 1, parent: null },
  { id: "r4", name: "banana", n: 4, parent: "r3" },
];

const getParentId = (row: Row) => (row as TreeRow).parent;

const idsOf = (grid: Mounted) => grid.state().viewIndex.map((_, row) => rowIdAtViewRow(grid.state(), row));

beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 360 });
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 800 });
});

afterEach(cleanup);

describe.each(TREE_MODES)("tree data in mode %s", (mode) => {
  const mount = (props: Record<string, unknown> = {}) => MOUNT[mode]!({ rows, Child: DataGridBody, props: { tree: treeData, getParentId, defaultExpanded: EXPANDED, ...props } });

  it("shows each parent before its children and describes the rows through ARIA", async () => {
    const grid = await mount();
    expect(idsOf(grid)).toEqual(["r0", "r1", "r2", "r3", "r4"]);
    expect(document.querySelector('[role="treegrid"]')).not.toBeNull();
    const shown = [...document.querySelectorAll('[role="row"][data-grid-row-index]')];
    expect(shown.map((row) => row.getAttribute("aria-level"))).toEqual(["1", "2", "3", "1", "2"]);
    expect(shown.map((row) => row.getAttribute("aria-setsize"))).toEqual(["2", "1", "1", "2", "1"]);
  });

  it("closes a parent through toggleGroup", async () => {
    const grid = await mount();
    grid.act(() => grid.state().actions.toggleGroup("r0"));
    expect(idsOf(grid)).toEqual(["r0", "r3", "r4"]);
  });

  it("reports a write in a child row through onDataChange and keeps it under its parent", async () => {
    const grid = await mount();
    grid.act(() => void grid.state().actions.updateCells([{ rowId: "r2", columnId: "n", value: 10 }], { source: "paste" }));
    await grid.settle();
    expect(grid.changes.at(-1)?.source).toBe("paste");
    expect(grid.cell("r2", "n")).toBe(10);
    expect(idsOf(grid)).toEqual(["r0", "r1", "r2", "r3", "r4"]);
  });

  it("keeps the ancestors of a filter match", async () => {
    const grid = await mount({ defaultExpanded: undefined });
    grid.setFilterState([{ columnId: "name", operator: "equals", value: "axe" }]);
    await grid.settle();
    // A server filter leaves the rows to the server; the grid keeps them all and opens the parents.
    expect(idsOf(grid)).toEqual(mode === "FS" ? ["r0", "r1", "r2", "r3", "r4"] : ["r0", "r1", "r2"]);
  });

  it("orders siblings by a sort, and keeps the data order under sortMode server", async () => {
    const grid = await mount();
    grid.setSortState([{ columnId: "n", direction: "asc" }]);
    await grid.settle();
    expect(idsOf(grid)).toEqual(mode === "SS" ? ["r0", "r1", "r2", "r3", "r4"] : ["r3", "r4", "r0", "r1", "r2"]);
  });
});

describe("tree data in mode PC", () => {
  it("pages by root subtrees", async () => {
    const many: TreeRow[] = Array.from({ length: 5 }, (_, i) => [
      { id: `p${i}`, name: `parent ${i}`, n: i, parent: null },
      { id: `p${i}c`, name: `child ${i}`, n: i, parent: `p${i}` },
    ]).flat();
    const grid = await mountMode("PC", { rows: many, Child: DataGridBody, props: { tree: treeData, getParentId, defaultExpanded: EXPANDED } });
    expect(pageUnitsOf(fullViewOf(grid.state().viewIndex))).toBe(5);
    expect(idsOf(grid)).toEqual(["p0", "p0c", "p1", "p1c", "p2", "p2c", "p3", "p3c"]);
    grid.goToPage(2);
    await grid.settle();
    expect(idsOf(grid)).toEqual(["p4", "p4c"]);
    expect(document.querySelector('[role="row"][data-grid-row-index]')?.getAttribute("aria-setsize")).toBe("1");
  });
});

type ServerKind = "PS" | "Z";

const SERVER_OPTIONS: Record<ServerKind, Record<string, unknown>> = {
  PS: { defaultPageSize: 10 },
  Z: { mode: "scroll", blockSize: 20, overscan: 0, loadDelayMs: 0 },
};

async function mountServerTree(kind: ServerKind) {
  const server = fakeTreeServer(rows.map((row) => ({ ...row })));
  let store!: StoreApi<DataGridStoreState>;
  let hook!: UseDataGridServerRowsResult<TreeRow>;
  function Probe() {
    store = useDataGridStoreApi() as unknown as StoreApi<DataGridStoreState>;
    return null;
  }
  function Harness() {
    hook = useDataGridServerRows<TreeRow>({
      ...SERVER_OPTIONS[kind],
      fetchRows: server.fetchRows as never,
      getParentId: (row: TreeRow) => row.parent,
      hasChildren: server.hasChildren,
      defaultExpanded: { mode: "collapsed", ids: ["r0", "r1", "r3"] },
    } as never) as unknown as UseDataGridServerRowsResult<TreeRow>;
    return (
      <DataGridProvider {...hook.providerProps} tree={treeData} columns={columns as never}>
        <DataGridRoot aria-label="Rows" {...hook.rootProps}>
          <DataGridBody />
          <Probe />
        </DataGridRoot>
      </DataGridProvider>
    );
  }
  render(<Harness />);
  await waitFor(() => expect(hook.providerProps.data.length).toBeGreaterThan(0));
  act(() => hook.providerProps.onRenderedRowsChange?.({ start: 0, end: 12 }));
  // the hook holds the page on render; the store adopts it in a passive effect after it
  await waitFor(() => {
    expect(hook.providerProps.data.filter((row) => row !== undefined)).toHaveLength(5);
    expect(store.getState().data).toBe(hook.providerProps.data);
  });
  const state = () => store.getState();
  return { server, state, ids: () => state().viewIndex.map((_, row) => rowIdAtViewRow(state(), row)) };
}

const SERVER_TITLES: Record<ServerKind, string> = {
  PS: "tree data in mode PS (a server pages the roots and lists the children)",
  Z: "tree data in mode Z (a server lists the roots and the children in blocks)",
};

describe.each((Object.keys(SERVER_TITLES) as ServerKind[]).map((kind) => ({ kind, title: SERVER_TITLES[kind] })))("$title", ({ kind }) => {
  it("shows each parent before its children and describes the rows through ARIA", async () => {
    const grid = await mountServerTree(kind);
    expect(grid.ids()).toEqual(["r0", "r1", "r2", "r3", "r4"]);
    expect(document.querySelector('[role="treegrid"]')).not.toBeNull();
    const shown = [...document.querySelectorAll('[role="row"][data-grid-row-index]')];
    expect(shown.map((row) => row.getAttribute("aria-level"))).toEqual(["1", "2", "3", "1", "2"]);
    expect(shown.map((row) => row.getAttribute("aria-setsize"))).toEqual(["2", "1", "1", "2", "1"]);
  });

  it("asks for each open parent's children with tree.parentId", async () => {
    const grid = await mountServerTree(kind);
    expect(grid.server.parentsOf(grid.server.calls).sort()).toEqual([null, "r0", "r1", "r3"].sort());
    expect(grid.server.calls.every((call) => call.groupPath === undefined && call.childKind === undefined)).toBe(true);
  });

  it("closes a parent through toggleGroup and keeps the other rows", async () => {
    const grid = await mountServerTree(kind);
    act(() => grid.state().actions.toggleGroup("r0"));
    await waitFor(() => expect(grid.ids()).toEqual(["r0", "r3", "r4"]));
  });

  it("refuses expandAll and keeps the rows", async () => {
    const grid = await mountServerTree(kind);
    let verdict: unknown;
    act(() => void (verdict = grid.state().actions.expandAll()));
    expect(verdict).toEqual({ ok: false, reason: "server-groups" });
    expect(grid.ids()).toEqual(["r0", "r1", "r2", "r3", "r4"]);
  });
});
