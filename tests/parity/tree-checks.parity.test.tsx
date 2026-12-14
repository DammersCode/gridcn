import { act, cleanup, render, waitFor } from "@testing-library/react";
import type { StoreApi } from "zustand/vanilla";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { DataGridBody, DataGridProvider, DataGridRoot } from "@/registry/default/blocks/data-grid/data-grid";
import { useDataGridStoreApi } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import type { DataGridStoreState } from "@/registry/default/blocks/data-grid/store";
import { readSelectedRows } from "@/registry/default/blocks/data-grid/store/selected-rows";
import { COLLAPSED } from "@/registry/default/blocks/data-grid/store/group-state";
import { fakeTreeServer } from "@/registry/default/blocks/data-grid-server/tree-fake-server.test-helper";
import { useDataGridServerRows, type UseDataGridServerRowsResult } from "@/registry/default/blocks/data-grid-server/use-data-grid-server-rows";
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
const CLIENT_MODES = Object.keys(MOUNT) as ModeId[];

type TreeRow = Row & { parent: string | null };

const rows: TreeRow[] = [
  { id: "r0", name: "alpha", n: 3, parent: null },
  { id: "r1", name: "apple", n: 1, parent: "r0" },
  { id: "r2", name: "axe", n: 2, parent: "r1" },
  { id: "r3", name: "beta", n: 1, parent: null },
  { id: "r4", name: "banana", n: 4, parent: "r3" },
];

const getParentId = (row: Row) => (row as TreeRow).parent;

beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 360 });
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 800 });
});

afterEach(cleanup);

describe.each(CLIENT_MODES)("checkSubtree in mode %s", (mode) => {
  const mount = () => MOUNT[mode]!({ rows, Child: DataGridBody, props: { tree: treeData, getParentId, defaultExpanded: COLLAPSED, checkSubtree: true } });

  it("a checked closed parent checks its subtree, and an unchecked child makes it mixed", async () => {
    const grid = await mount();
    act(() => grid.state().actions.setRowChecked("r0", true));
    expect(readSelectedRows(grid.state())).toMatchObject({ mode: "ids", ids: ["r0", "r1", "r2"] });
    act(() => grid.state().actions.setRowChecked("r2", false));
    expect(readSelectedRows(grid.state())).toMatchObject({ mode: "ids", ids: [] });
    expect(grid.state().treeChecks?.mixed.hasIndex(0)).toBe(true);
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
    } as never) as unknown as UseDataGridServerRowsResult<TreeRow>;
    return (
      <DataGridProvider {...hook.providerProps} tree={treeData} checkSubtree columns={columns as never}>
        <DataGridRoot aria-label="Rows" {...hook.rootProps}>
          <DataGridBody />
          <Probe />
        </DataGridRoot>
      </DataGridProvider>
    );
  }
  render(<Harness />);
  // the hook holds the page on render; the store adopts it in a passive effect after it
  await waitFor(() => {
    expect(hook.providerProps.data.filter((row) => row !== undefined)).toHaveLength(2);
    expect(store.getState().data).toBe(hook.providerProps.data);
  });
  return { state: () => store.getState() };
}

const SERVER_TITLES: Record<ServerKind, string> = {
  PS: "checkSubtree in mode PS (a server pages the roots)",
  Z: "checkSubtree in mode Z (a server lists the roots in blocks)",
};

describe.each((Object.keys(SERVER_TITLES) as ServerKind[]).map((kind) => ({ kind, title: SERVER_TITLES[kind] })))("$title", ({ kind }) => {
  it("a checked closed parent sends mode tree with an unknown count while its children are unloaded", async () => {
    const grid = await mountServerTree(kind);
    act(() => grid.state().actions.setRowChecked("r0", true));
    expect(readSelectedRows(grid.state())).toMatchObject({ mode: "tree", all: false, checkedIds: ["r0"], count: null });
  });
});
