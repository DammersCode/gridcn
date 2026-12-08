import { act, cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { StoreApi } from "zustand/vanilla";
import { DataGridProvider, DataGridRoot, type DataChange, type SaveAck } from "@/registry/default/blocks/data-grid/data-grid";
import { useDataGridStoreApi } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import type { DataGridStoreState } from "@/registry/default/blocks/data-grid/store";
import { fakeTreeServer, treeRowsOf, type TreeRow } from "./tree-fake-server.test-helper";
import { useDataGridServerRows, type UseDataGridServerRowsResult } from "./use-data-grid-server-rows";
import { treeData } from "@/registry/default/blocks/data-grid/tree-data";

// The parent field is nullable, which no typed text column takes; the edits in these tests write only text.
const columns = [
  { id: "name", header: "Name", accessorKey: "name", type: "text" },
  { id: "parent", header: "Parent", accessorKey: "parent", type: "text" },
] as never;

beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 360 });
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 800 });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function setup(mode: "scroll" | "pages", options: { rows?: TreeRow[]; expanded?: string[]; extra?: Record<string, unknown> } = {}) {
  const server = fakeTreeServer(options.rows ?? treeRowsOf(4));
  const onSave = async (change: DataChange<TreeRow>): Promise<SaveAck<TreeRow>> => {
    for (const op of change.ops) {
      if (op.type !== "update") continue;
      const at = server.rows.findIndex((row) => row.id === op.rowId);
      if (at >= 0) server.rows[at] = { ...(op.row) };
    }
  };
  let hook!: UseDataGridServerRowsResult<TreeRow>;
  let store!: StoreApi<DataGridStoreState>;
  function Probe() {
    store = useDataGridStoreApi() as unknown as StoreApi<DataGridStoreState>;
    return null;
  }
  function Harness() {
    hook = useDataGridServerRows<TreeRow>({
      ...(mode === "pages" ? { defaultPageSize: 10 } : { mode: "scroll" as const, blockSize: 20, overscan: 0, loadDelayMs: 0 }),
      fetchRows: server.fetchRows as never,
      getParentId: (row: TreeRow) => row.parent,
      hasChildren: server.hasChildren,
      defaultExpanded: { mode: "collapsed", ids: options.expanded ?? ["r0", "r2"] },
      onSave,
      ...options.extra,
    } as never) as unknown as UseDataGridServerRowsResult<TreeRow>;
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
  return { server, hook: () => hook, store: () => store.getState(), ids };
}

describe("a server tree after a save", () => {
  it.each(["scroll", "pages"] as const)("reloads the lists of both parents when a write names another parent (%s)", async (mode) => {
    const t = setup(mode);
    act(() => t.hook().gridProps.onRenderedRowsChange?.({ start: 0, end: 20 }));
    await waitFor(() => expect(t.ids()).toEqual(["r0", "r0.c0", "r0.c1", "r0.c2", "r1", "r2", "r2.c0", "r2.c1", "r2.c2", "r3"]));
    const before = t.server.calls.length;
    act(() => void t.store().actions.applyCellUpdates([{ viewRowIndex: 2, columnId: "parent", value: "r2" }], { source: "edit" }));
    await waitFor(() => expect(t.ids()).toEqual(["r0", "r0.c0", "r0.c2", "r1", "r2", "r0.c1", "r2.c0", "r2.c1", "r2.c2", "r3"]));
    const reloaded = t.server.parentsOf(t.server.calls.slice(before));
    expect(reloaded).toEqual(expect.arrayContaining(["r0", "r2"]));
    expect(t.hook().gridProps.groupLayout!.tree!.level[5]).toBe(2);
  });

  it("reloads only the list of a row whose write keeps its parent", async () => {
    const t = setup("scroll");
    act(() => t.hook().gridProps.onRenderedRowsChange?.({ start: 0, end: 20 }));
    await waitFor(() => expect(t.ids()).toEqual(["r0", "r0.c0", "r0.c1", "r0.c2", "r1", "r2", "r2.c0", "r2.c1", "r2.c2", "r3"]));
    const before = t.server.calls.length;
    act(() => void t.store().actions.applyCellUpdates([{ viewRowIndex: 2, columnId: "name", value: "renamed" }], { source: "edit" }));
    await waitFor(() => expect(t.server.calls.length).toBeGreaterThan(before));
    await waitFor(() => expect(t.hook().loading).toBe(false));
    expect(t.server.parentsOf(t.server.calls.slice(before))).toEqual(["r0"]);
    expect(t.hook().gridProps.data[2]?.name).toBe("renamed");
  });

  it("shows a parent once after a save moves it, kept from an evicted block, under another open parent", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const node = (id: string, parent: string | null): TreeRow => ({ id, name: id, n: 0, parent });
    const rows = [...Array.from({ length: 200 }, (_, i) => node(`r${i}`, null)), node("r0.c0", "r0"), node("r40.c0", "r40")];
    const t = setup("scroll", { rows, expanded: ["r0", "r40"], extra: { maxLoadedRows: 40 } });
    act(() => t.hook().gridProps.onRenderedRowsChange?.({ start: 0, end: 4 }));
    await waitFor(() => expect(t.ids().slice(0, 2)).toEqual(["r0", "r0.c0"]));
    act(() => t.hook().gridProps.onRenderedRowsChange?.({ start: 41, end: 44 }));
    await waitFor(() => expect(t.ids().slice(41, 43)).toEqual(["r40", "r40.c0"]));
    for (const start of [100, 140, 180]) {
      act(() => t.hook().gridProps.onRenderedRowsChange?.({ start, end: start + 4 }));
      await waitFor(() => expect(t.ids()[start + 2]).toBeDefined());
    }
    expect(t.ids()[40]).toBeUndefined();
    act(() => t.hook().gridProps.onRenderedRowsChange?.({ start: 0, end: 4 }));
    act(() => void t.store().actions.applyCellUpdates([{ viewRowIndex: 41, columnId: "parent", value: "r0" }], { source: "edit" }));
    await waitFor(() => expect(t.ids().slice(0, 4)).toEqual(["r0", "r40", "r40.c0", "r0.c0"]));
    const ids = t.ids();
    expect(ids.filter((id, at) => id !== undefined && ids.indexOf(id) !== at)).toEqual([]);
  });
});
