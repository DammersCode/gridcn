import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createDataGridStore } from "@/registry/default/blocks/data-grid/store/create-store";
import { getInternalActions } from "@/registry/default/blocks/data-grid/store/internal-actions";
import { checkedRowsView } from "@/registry/default/blocks/data-grid/store/checked-rows";
import { copyCells } from "@/registry/default/blocks/data-grid/clipboard/use-grid-clipboard";
import { resolveCopyScope } from "@/registry/default/blocks/data-grid/clipboard/copy-scope";
import { readSelectedRows } from "@/registry/default/blocks/data-grid/store/selected-rows";
import type { InternalSyncProps } from "@/registry/default/blocks/data-grid/store/types";
import { treeData } from "@/registry/default/blocks/data-grid/tree-data";
import { fakeTreeServer, treeRowsOf, type TreeRow } from "./tree-fake-server.test-helper";
import { useDataGridServerRows } from "./use-data-grid-server-rows";

const columns = [{ id: "name", header: "Name", accessorKey: "name" }];

// A server tree in pages mode (pagination by roots) with checkSubtree; the grid store reads the hook's props as the grid would.
function mount(extra: Record<string, unknown> = {}, gridExtra: Record<string, unknown> = {}) {
  const server = fakeTreeServer(treeRowsOf(4));
  const hook = renderHook(() => useDataGridServerRows<TreeRow>({ fetchRows: server.fetchRows, defaultPageSize: 2, getParentId: (row) => row.parent, hasChildren: server.hasChildren, ...extra }));
  const props = () => ({ ...hook.result.current.gridProps, columns, getRowId: (row: TreeRow) => row.id, tree: treeData, checkSubtree: true, ...gridExtra }) as unknown as InternalSyncProps;
  let store: ReturnType<typeof createDataGridStore> | null = null;
  const grid = () => (store ??= createDataGridStore(props()));
  const sync = () => getInternalActions(grid())._syncProps(props());
  const selected = () => readSelectedRows(grid().getState());
  return { hook, grid, sync, selected };
}

afterEach(() => vi.restoreAllMocks());

describe("checkSubtree on a server tree", () => {
  it("on a fully loaded server tree in pages mode the header box checks each held root and sets no all, and a child that loads afterwards shows checked", async () => {
    const t = mount();
    await waitFor(() => expect(t.hook.result.current.gridProps.data.map((row) => row?.id)).toEqual(["r0", "r1"]));
    t.grid().getState().actions.setAllRowsChecked(true);
    expect(t.selected()).toMatchObject({ mode: "tree", all: false, checkedIds: ["r0", "r1"], count: null });
    act(() => t.hook.result.current.gridProps.onExpandedChange?.({ mode: "collapsed", ids: ["r0"] }));
    act(() => t.hook.result.current.gridProps.onRenderedRowsChange?.({ start: 0, end: 10 }));
    await waitFor(() => expect(t.hook.result.current.gridProps.data.map((row) => row?.id)).toContain("r0.c0"));
    t.sync();
    expect(t.grid().getState().treeChecks?.checkedIds).toContain("r0.c0");
  });

  it("a filter change turns a checked parent into an exact decision and ends all", async () => {
    const t = mount();
    await waitFor(() => expect(t.hook.result.current.gridProps.data).toHaveLength(2));
    t.grid().getState().actions.setRowChecked("r0", true);
    act(() => t.grid().getState().actions.setFilterState([{ columnId: "name", operator: "contains", value: "root" }]));
    t.sync();
    expect(t.selected()).toMatchObject({ mode: "tree", all: false, exactIds: ["r0"] });
  });

  it("a sort change keeps the parent cascading", async () => {
    const t = mount();
    await waitFor(() => expect(t.hook.result.current.gridProps.data).toHaveLength(2));
    t.grid().getState().actions.setRowChecked("r0", true);
    act(() => t.grid().getState().actions.setSortState([{ columnId: "name", direction: "desc" }]));
    t.sync();
    expect(t.selected()).toMatchObject({ mode: "tree", checkedIds: ["r0"], exactIds: [] });
  });

  it("server tree clear refuses, and copy announces the left-out rows", async () => {
    const t = mount();
    await waitFor(() => expect(t.hook.result.current.gridProps.data).toHaveLength(2));
    const store = t.grid();
    store.getState().actions.setRowChecked("r0", true);
    const before = store.getState().data;
    store.getState().actions.deleteSelection();
    expect(store.getState().data).toBe(before);
    expect(store.getState().liveAnnouncement?.kind).toBe("checkedRowsUnloaded");
    store.setState({ liveAnnouncement: null });
    const s = checkedRowsView(store.getState());
    expect(copyCells(store, s, resolveCopyScope(s)!).map((cells) => cells[0])).toEqual(["root 0"]);
    expect(store.getState().liveAnnouncement?.kind).toBe("checkedRowsUnloaded");
  });

  it("a server tree check with unloaded children announces the approximate loaded count", async () => {
    const t = mount();
    await waitFor(() => expect(t.hook.result.current.gridProps.data).toHaveLength(2));
    t.grid().getState().actions.setRowChecked("r0", true);
    expect(t.grid().getState().liveAnnouncement).toMatchObject({ kind: "rowsChecked", count: 1, partial: true });
  });

  it("a server tree echo keeps the unloaded subtree", async () => {
    const t = mount();
    await waitFor(() => expect(t.hook.result.current.gridProps.data).toHaveLength(2));
    const store = t.grid();
    store.getState().actions.setRowChecked("r0", true);
    const before = store.getState().treeChecks;
    store.getState().actions.setSelection({ rowIds: ["r0"], columnIds: [] } as never);
    expect(store.getState().treeChecks).toBe(before);
    expect(t.selected()).toMatchObject({ mode: "tree", checkedIds: ["r0"], count: null });
  });

  it("isRowSelectable keeps an unselectable root out of the header check and refuses selectAllMatching", async () => {
    const t = mount({}, { isRowSelectable: (row: TreeRow) => row.id !== "r1" });
    await waitFor(() => expect(t.hook.result.current.gridProps.data.map((row) => row?.id)).toEqual(["r0", "r1"]));
    t.grid().getState().actions.setAllRowsChecked(true);
    expect(t.selected()).toMatchObject({ mode: "tree", all: false, checkedIds: ["r0"] });
    expect(t.grid().getState().actions.selectAllMatching()).toEqual({ ok: false, reason: "disabled" });
  });

  it("selectAllMatching while server-held returns server-held (guard)", async () => {
    const t = mount();
    await waitFor(() => expect(t.hook.result.current.gridProps.data).toHaveLength(2));
    t.grid().setState({ serverHeld: true });
    expect(t.grid().getState().actions.selectAllMatching()).toEqual({ ok: false, reason: "server-held" });
  });
});
