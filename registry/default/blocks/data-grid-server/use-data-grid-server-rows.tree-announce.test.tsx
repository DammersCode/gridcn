import { act, cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { StoreApi } from "zustand/vanilla";
import { DataGridProvider, DataGridRoot, defineColumns } from "@/registry/default/blocks/data-grid/data-grid";
import { useDataGridStoreApi } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import type { DataGridStoreState } from "@/registry/default/blocks/data-grid/store";
import { treeCellMetaAt } from "@/registry/default/blocks/data-grid/rows/tree-cell-meta";
import { fakeTreeServer, treeRowsOf, type TreeRow } from "./tree-fake-server.test-helper";
import { useDataGridServerRows, type UseDataGridServerRowsScrollResult } from "./use-data-grid-server-rows";
import { treeData } from "@/registry/default/blocks/data-grid/tree-data";

const columns = defineColumns<TreeRow>()([{ id: "name", header: "Name", accessorKey: "name", type: "text" }] as const);

beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 360 });
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 800 });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function setup(extra: Record<string, unknown> = {}) {
  let fail = true;
  const server = fakeTreeServer(treeRowsOf(4), { hold: (request) => request.tree?.parentId === "r2" && fail });
  let hook!: UseDataGridServerRowsScrollResult<TreeRow>;
  let store!: StoreApi<DataGridStoreState>;
  function Probe() {
    store = useDataGridStoreApi() as unknown as StoreApi<DataGridStoreState>;
    return null;
  }
  function Harness() {
    hook = useDataGridServerRows<TreeRow>({ mode: "scroll", blockSize: 20, overscan: 0, loadDelayMs: 0, fetchRows: server.fetchRows as never, getParentId: (row) => row.parent, hasChildren: server.hasChildren, defaultExpanded: { mode: "collapsed", ids: ["r2"] }, ...extra });
    return (
      <DataGridProvider {...hook.gridProps} tree={treeData} columns={columns}>
        <DataGridRoot aria-label="Tree">
          <Probe />
        </DataGridRoot>
      </DataGridProvider>
    );
  }
  render(<Harness />);
  const ids = () => hook.gridProps.data.map((row) => row?.id);
  return { server, hook: () => hook, state: () => store.getState(), ids, succeed: () => void (fail = false) };
}

describe("a server tree parent whose first child list fails", () => {
  it("announces groupFailed with its name, keeps it collapsed, and retries through its toggle", async () => {
    const t = setup();
    act(() => t.hook().gridProps.onRenderedRowsChange?.({ start: 0, end: 10 }));
    await waitFor(() => expect(t.server.parked).toHaveLength(1));
    act(() => t.server.release(new Error("down")));
    await waitFor(() => expect(t.state().liveAnnouncement).toMatchObject({ kind: "groupFailed", label: "root 2" }));
    expect(t.ids()).toEqual(["r0", "r1", "r2", "r3"]);
    expect(treeCellMetaAt(t.state(), 2)).toMatchObject({ expanded: false, status: "failed", held: false });
    t.succeed();
    act(() => t.state().actions.toggleGroup("r2"));
    await waitFor(() => expect(t.ids()).toEqual(["r0", "r1", "r2", "r2.c0", "r2.c1", "r2.c2", "r3"]));
    expect(treeCellMetaAt(t.state(), 2)).not.toHaveProperty("status");
  });

  it("announces again when a retry of a failed later block fails before the next frame", async () => {
    const server = fakeTreeServer(treeRowsOf(4, 25), { hold: (request) => request.tree?.parentId === "r2" && request.start === 20 });
    let hook!: UseDataGridServerRowsScrollResult<TreeRow>;
    let store!: StoreApi<DataGridStoreState>;
    function Probe() {
      store = useDataGridStoreApi() as unknown as StoreApi<DataGridStoreState>;
      return null;
    }
    function Harness() {
      hook = useDataGridServerRows<TreeRow>({ mode: "scroll", blockSize: 20, overscan: 0, loadDelayMs: 0, fetchRows: server.fetchRows as never, getParentId: (row) => row.parent, hasChildren: server.hasChildren, defaultExpanded: { mode: "collapsed", ids: ["r2"] } });
      return (
        <DataGridProvider {...hook.gridProps} tree={treeData} columns={columns}>
          <DataGridRoot aria-label="Tree">
            <Probe />
          </DataGridRoot>
        </DataGridProvider>
      );
    }
    render(<Harness />);
    act(() => hook.gridProps.onRenderedRowsChange?.({ start: 0, end: 40 }));
    await waitFor(() => expect(server.parked).toHaveLength(1));
    act(() => server.release(new Error("down")));
    await waitFor(() => expect(store.getState().liveAnnouncement).toMatchObject({ kind: "groupFailed", label: "root 2" }));
    const first = store.getState().liveAnnouncement!.seq;
    act(() => store.getState().actions.toggleGroup("r2"));
    await waitFor(() => expect(server.parked).toHaveLength(1));
    act(() => server.release(new Error("down")));
    await waitFor(() => expect(store.getState().liveAnnouncement!.seq).toBeGreaterThan(first));
    expect(store.getState().liveAnnouncement).toMatchObject({ kind: "groupFailed", label: "root 2" });
  });

  it("retries through its toggle while a search holds the other parents open", async () => {
    const t = setup({ defaultSpec: { searchText: "root" }, defaultExpanded: undefined });
    act(() => t.hook().gridProps.onRenderedRowsChange?.({ start: 0, end: 12 }));
    await waitFor(() => expect(t.server.parked).toHaveLength(1));
    act(() => t.server.release(new Error("down")));
    await waitFor(() => expect(t.state().liveAnnouncement).toMatchObject({ kind: "groupFailed", label: "root 2" }));
    const row = t.ids().indexOf("r2");
    expect(treeCellMetaAt(t.state(), row)).toMatchObject({ held: false, status: "failed" });
    expect(treeCellMetaAt(t.state(), 0)?.held).toBe(true);
    t.succeed();
    act(() => t.state().actions.toggleGroup("r2"));
    await waitFor(() => expect(t.ids()).toContain("r2.c2"));
  });
});
