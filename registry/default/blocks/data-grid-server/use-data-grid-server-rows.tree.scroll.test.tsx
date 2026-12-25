import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ExpandedState } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { fakeTreeServer, treeRowsOf, type TreeRow } from "./tree-fake-server.test-helper";
import { useDataGridServerRows } from "./use-data-grid-server-rows";

const open = (...ids: string[]): ExpandedState => ({ mode: "collapsed", ids });
const getParentId = (row: TreeRow) => row.parent;

function mount(server: ReturnType<typeof fakeTreeServer>, extra: Record<string, unknown> = {}) {
  const hook = renderHook(
    (props: Record<string, unknown>) =>
      useDataGridServerRows<TreeRow>({ mode: "scroll", fetchRows: server.fetchRows, blockSize: 20, overscan: 0, loadDelayMs: 0, getParentId, hasChildren: server.hasChildren, ...extra, ...props }),
    { initialProps: {} },
  );
  const view = () => hook.result.current.gridProps;
  const ids = () => view().data.map((row) => row?.id);
  const tree = () => view().groupLayout!.tree!;
  const show = (start: number, end: number) => act(() => view().onRenderedRowsChange?.({ start, end }));
  const toggle = (next: ExpandedState) => act(() => view().onExpandedChange!(next));
  return { ...hook, view, ids, tree, show, toggle };
}

afterEach(() => vi.restoreAllMocks());

describe("a server tree in scroll mode", () => {
  it("asks for the roots with tree.parentId null and no group fields, and lays them out as a tree", async () => {
    const server = fakeTreeServer(treeRowsOf(4));
    const t = mount(server);
    await waitFor(() => expect(t.ids()).toEqual(["r0", "r1", "r2", "r3"]));
    expect(server.calls[0]).toMatchObject({ start: 0, end: 20, tree: { parentId: null } });
    expect(server.calls[0]).not.toHaveProperty("groupPath");
    expect(server.calls[0]).not.toHaveProperty("childKind");
    expect(t.view()).toMatchObject({ groupMode: "server", groupBy: [], getParentId });
    expect([...t.tree().level]).toEqual([1, 1, 1, 1]);
    expect([...t.tree().setSize]).toEqual([4, 4, 4, 4]);
    expect([...t.tree().expandable]).toEqual([1, 0, 1, 0]);
    expect(t.result.current.totalRowCount).toBe(4);
  });

  it("loads the children of an open parent from its own list and lays them under it", async () => {
    const server = fakeTreeServer(treeRowsOf(4));
    const t = mount(server, { defaultExpanded: open("r0", "r0.c0") });
    t.show(0, 20);
    await waitFor(() => expect(t.ids()).toEqual(["r0", "r0.c0", "r0.c0.g0", "r0.c0.g1", "r0.c1", "r0.c2", "r1", "r2", "r3"]));
    expect(server.parentsOf(server.calls)).toEqual([null, "r0", "r0.c0"]);
    expect([...t.tree().level]).toEqual([1, 2, 3, 3, 2, 2, 1, 1, 1]);
    expect([...t.tree().parentViewRow]).toEqual([-1, 0, 1, 1, 0, 0, -1, -1, -1]);
    expect([...t.tree().posInSet]).toEqual([1, 1, 1, 2, 2, 3, 2, 3, 4]);
    expect([...t.tree().expanded]).toEqual([1, 1, 0, 0, 0, 0, 0, 0, 0]);
  });

  it("sizes the placeholders of an open parent from hasChildren: true is one row, a number is that many, false is a leaf", async () => {
    const rows = treeRowsOf(3);
    const forms: Record<string, boolean | number | undefined> = { r0: true, r1: undefined, r2: 3 };
    const server = fakeTreeServer(rows, { hold: (request) => request.tree?.parentId !== null });
    const t = mount(server, { hasChildren: (row: TreeRow) => forms[row.id], defaultExpanded: open("r0", "r1", "r2") });
    await waitFor(() => expect(t.ids()).toEqual(["r0", undefined, "r1", "r2", undefined, undefined, undefined]));
    expect([...t.tree().expandable]).toEqual([1, 0, 0, 1, 0, 0, 0]);
    t.show(0, 7);
    await waitFor(() => expect(t.tree().status[0]).toBe("loading"));
    expect(server.parked).toHaveLength(2);
    act(() => server.release());
    await waitFor(() => expect(t.ids()).toEqual(["r0", "r0.c0", "r0.c1", "r0.c2", "r1", "r2", "r2.c0", "r2.c1", "r2.c2"]));
  });

  it.each(["scroll", "pages"] as const)("asks once for a top level that a search empties, and shows it empty, in %s mode", async (mode) => {
    const server = fakeTreeServer(treeRowsOf(4));
    let calls = 0;
    const fetchRows = (request: Parameters<typeof server.fetchRows>[0]) => {
      if (request.spec.searchText !== "zzz") return server.fetchRows(request);
      calls++;
      return Promise.resolve({ rows: [], totalRowCount: 0 });
    };
    const t = mount(server, { fetchRows, mode, ...(mode === "pages" ? { pageSize: 20 } : {}) });
    await waitFor(() => expect(t.ids()).toEqual(["r0", "r1", "r2", "r3"]));
    act(() => t.view().onSearchTextChange("zzz"));
    await waitFor(() => expect(t.ids()).toEqual([]));
    await act(() => new Promise((resolve) => setTimeout(resolve, 200)));
    expect(calls).toBe(1);
    expect(t.result.current.status).not.toBe("loading");
  });

  it("asks only for the lists whose placeholders are in the rendered rows", async () => {
    const server = fakeTreeServer(treeRowsOf(60, 2));
    const t = mount(server, { defaultExpanded: open(...Array.from({ length: 30 }, (_, i) => `r${i * 2}`)) });
    t.show(0, 6);
    await waitFor(() => expect(t.ids().slice(0, 4)).toEqual(["r0", "r0.c0", "r0.c1", "r1"]));
    const parents = server.parentsOf(server.calls);
    expect(parents).toContain("r2");
    expect(parents).not.toContain("r40");
  });

  it("closes a parent whose list failed, keeps the other rows, and opens and asks again on retry", async () => {
    const server = fakeTreeServer(treeRowsOf(4), { hold: (request) => request.tree?.parentId === "r2" });
    const onExpandedChange = vi.fn();
    const t = mount(server, { defaultExpanded: open("r2"), onExpandedChange });
    t.show(0, 10);
    await waitFor(() => expect(server.parked).toHaveLength(1));
    act(() => server.release(new Error("down")));
    await waitFor(() => expect(t.result.current.error).toBeInstanceOf(Error));
    expect(onExpandedChange).toHaveBeenLastCalledWith(open());
    expect(t.ids()).toEqual(["r0", "r1", "r2", "r3"]);
    expect(t.tree().expanded[2]).toBe(0);
    act(() => t.result.current.retry());
    expect(onExpandedChange).toHaveBeenLastCalledWith(open("r2"));
    await waitFor(() => expect(server.parked).toHaveLength(1));
    act(() => server.release());
    await waitFor(() => expect(t.ids()).toEqual(["r0", "r1", "r2", "r2.c0", "r2.c1", "r2.c2", "r3"]));
    expect(t.result.current.error).toBeNull();
  });

  it("keeps the loaded children of an open parent on screen when a later request of its list fails", async () => {
    let fail = false;
    const server = fakeTreeServer(treeRowsOf(4), { hold: (request) => request.tree?.parentId === "r2" && fail });
    const onExpandedChange = vi.fn();
    const t = mount(server, { defaultExpanded: open("r2"), onExpandedChange });
    t.show(0, 10);
    await waitFor(() => expect(t.ids()).toEqual(["r0", "r1", "r2", "r2.c0", "r2.c1", "r2.c2", "r3"]));
    fail = true;
    act(() => t.result.current.refresh());
    await waitFor(() => expect(server.parked).toHaveLength(1));
    act(() => server.release(new Error("down")));
    await waitFor(() => expect(t.result.current.error).toBeInstanceOf(Error));
    await waitFor(() => expect(t.tree().status[2]).toBe("failed"));
    expect(t.ids()).toEqual(["r0", "r1", "r2", "r2.c0", "r2.c1", "r2.c2", "r3"]);
    expect(t.tree().expanded[2]).toBe(1);
    expect(onExpandedChange).not.toHaveBeenCalled();
  });

  it("closes every parent whose list failed in the same tick", async () => {
    const server = fakeTreeServer(treeRowsOf(4), { hold: (request) => request.tree?.parentId !== null });
    const onExpandedChange = vi.fn();
    const t = mount(server, { defaultExpanded: open("r0", "r2"), onExpandedChange });
    t.show(0, 12);
    await waitFor(() => expect(server.parked).toHaveLength(2));
    act(() => server.release(new Error("down")));
    await waitFor(() => expect(t.view().expanded).toEqual(open()));
    expect(onExpandedChange).toHaveBeenLastCalledWith(open());
    expect(t.ids()).toEqual(["r0", "r1", "r2", "r3"]);
  });

  it("holds the old rows across a sort change until the roots and the open children in view land", async () => {
    let parking = false;
    const server = fakeTreeServer(treeRowsOf(4), { hold: () => parking });
    const t = mount(server, { defaultExpanded: open("r0") });
    t.show(0, 10);
    await waitFor(() => expect(t.ids()).toEqual(["r0", "r0.c0", "r0.c1", "r0.c2", "r1", "r2", "r3"]));
    const shown = t.ids();
    parking = true;
    act(() => t.view().onSortStateChange?.([{ columnId: "n", direction: "desc" }]));
    await waitFor(() => expect(server.parked.map((gate) => gate.request.tree?.parentId)).toEqual([null]));
    expect(t.view().serverHeld).toBe(true);
    act(() => server.release());
    await waitFor(() => expect(server.parked.map((gate) => gate.request.tree?.parentId)).toEqual(["r0"]));
    expect(t.ids()).toEqual(shown);
    expect(t.view().serverHeld).toBe(true);
    parking = false;
    act(() => server.release());
    await waitFor(() => expect(t.view().serverHeld).toBeUndefined());
    expect(t.ids()).toEqual(["r0", "r0.c0", "r0.c1", "r0.c2", "r1", "r2", "r3"]);
    expect(server.calls.at(-1)?.spec.sorts).toEqual([{ columnId: "n", direction: "desc" }]);
  });

  it("asks a failed list again when its parent opens again", async () => {
    let fail = true;
    const server = fakeTreeServer(treeRowsOf(4), { hold: (request) => request.tree?.parentId === "r2" && fail });
    const t = mount(server, { defaultExpanded: open("r2") });
    t.show(0, 10);
    await waitFor(() => expect(server.parked).toHaveLength(1));
    act(() => server.release(new Error("down")));
    await waitFor(() => expect(t.view().expanded).toEqual(open()));
    fail = false;
    t.toggle(open("r2"));
    await waitFor(() => expect(t.ids()).toEqual(["r0", "r1", "r2", "r2.c0", "r2.c1", "r2.c2", "r3"]));
  });

  it("keeps an open parent and its children when evict unloads the block that holds the parent", async () => {
    const server = fakeTreeServer(treeRowsOf(4));
    const t = mount(server, { defaultExpanded: open("r0") });
    t.show(0, 10);
    await waitFor(() => expect(t.ids()).toEqual(["r0", "r0.c0", "r0.c1", "r0.c2", "r1", "r2", "r3"]));
    act(() => t.result.current.evict({ start: 0, end: 1 }));
    expect(t.ids()).toEqual(["r0", "r0.c0", "r0.c1", "r0.c2", undefined, undefined, undefined]);
    expect(t.tree().expanded[0]).toBe(1);
  });

  // The parent sits in the third block of roots: the first block of roots is always wanted, so no path evicts it.
  const openFar = async (t: ReturnType<typeof mount>) => {
    t.show(40, 44);
    await waitFor(() => expect(t.ids().slice(40, 43)).toEqual(["r40", "r40.c0", "r40.c1"]));
  };
  const expectParentKept = (t: ReturnType<typeof mount>, length: number) => {
    expect(t.ids()).toHaveLength(length);
    expect(t.ids().slice(40, 43)).toEqual(["r40", undefined, undefined]);
    expect(t.ids()[39]).toBeUndefined();
    expect(t.tree().expanded[40]).toBe(1);
    expect([...t.tree().level.subarray(40, 44)]).toEqual([1, 2, 2, 1]);
  };

  it("keeps an open parent loaded and its children as placeholder rows when the held-row budget evicts their blocks", async () => {
    const server = fakeTreeServer(treeRowsOf(200, 2));
    const t = mount(server, { defaultExpanded: open("r40"), maxLoadedRows: 40 });
    await openFar(t);
    for (const start of [100, 140, 180]) {
      t.show(start, start + 4);
      await waitFor(() => expect(t.ids()[start]).toBeDefined());
    }
    expectParentKept(t, 202);
  });

  it("keeps an open parent loaded and its children as placeholder rows when refresh unloads the blocks out of view", async () => {
    const server = fakeTreeServer(treeRowsOf(60, 2));
    const t = mount(server, { defaultExpanded: open("r40") });
    await openFar(t);
    t.show(0, 4);
    const before = server.calls.length;
    act(() => t.result.current.refresh());
    await waitFor(() => expect(server.calls.length).toBeGreaterThan(before));
    await waitFor(() => expect(t.ids()[41]).toBeUndefined());
    expectParentKept(t, 62);
  });

  it("opens every parent the server returns while a filter is set, without changing expanded", async () => {
    const server = fakeTreeServer(treeRowsOf(4));
    const t = mount(server, { defaultSpec: { filters: [{ columnId: "name", operator: "contains", value: "grandchild" }] } });
    t.show(0, 10);
    await waitFor(() => expect(t.ids()).toEqual(["r0", "r0.c0", "r0.c0.g0", "r0.c0.g1"]));
    expect(t.view().expanded).toEqual(open());
  });

  it("warns once in development about a row whose getParentId names another parent, and files it under the requested one", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const rows = treeRowsOf(2);
    const server = fakeTreeServer(rows);
    const t = mount(server, { defaultExpanded: open("r0"), getParentId: (row: TreeRow) => (row.id === "r0.c1" ? "r1" : row.parent) });
    t.show(0, 10);
    await waitFor(() => expect(t.ids()).toEqual(["r0", "r0.c0", "r0.c1", "r0.c2", "r1"]));
    expect(warn.mock.calls.filter(([message]) => String(message).includes("names another parent"))).toHaveLength(1);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("Answer with the children of tree.parentId only, or fix getParentId"));
  });

  it("counts the rows it received for an answer without totalRowCount, after one warning", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const server = fakeTreeServer(treeRowsOf(4));
    const fetchRows = (request: Parameters<typeof server.fetchRows>[0]) => server.fetchRows(request).then(({ rows }) => ({ rows }));
    const t = mount(server, { fetchRows, defaultExpanded: open("r0") });
    t.show(0, 10);
    await waitFor(() => expect(t.ids()).toEqual(["r0", "r0.c0", "r0.c1", "r0.c2", "r1", "r2", "r3"]));
    expect(warn.mock.calls.filter(([message]) => String(message).includes("without totalRowCount"))).toHaveLength(1);
  });

  it("loads the next block of a list whose full answer had no totalRowCount", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const server = fakeTreeServer(treeRowsOf(2, 25));
    const fetchRows = (request: Parameters<typeof server.fetchRows>[0]) => server.fetchRows(request).then(({ rows }) => ({ rows }));
    const t = mount(server, { fetchRows, hasChildren: (row: TreeRow) => server.hasChildren(row) > 0, defaultExpanded: open("r0") });
    t.show(0, 40);
    await waitFor(() => expect(t.ids()).toHaveLength(27));
    await waitFor(() => expect(t.ids().slice(1, 26)).toEqual(Array.from({ length: 25 }, (_, k) => `r0.c${k}`)));
    expect(t.ids().at(-1)).toBe("r1");
    expect(server.calls.filter((call) => call.tree?.parentId === "r0").map((call) => call.start)).toEqual([0, 20]);
  });

  it("drops the rows a short answer without totalRowCount no longer holds", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const server = fakeTreeServer(treeRowsOf(2, 5));
    const fetchRows = (request: Parameters<typeof server.fetchRows>[0]) => server.fetchRows(request).then(({ rows }) => ({ rows }));
    const t = mount(server, { fetchRows, defaultExpanded: open("r0") });
    t.show(0, 10);
    await waitFor(() => expect(t.ids()).toEqual(["r0", "r0.c0", "r0.c1", "r0.c2", "r0.c3", "r0.c4", "r1"]));
    server.rows.splice(server.rows.findIndex((row) => row.id === "r0.c1"), 1);
    server.rows.splice(server.rows.findIndex((row) => row.id === "r0.c3"), 1);
    act(() => t.result.current.refresh());
    await waitFor(() => expect(t.ids()).toEqual(["r0", "r0.c0", "r0.c2", "r0.c4", "r1"]));
  });

  it("clears the loading state of a parent whose list request leaves the rendered rows", async () => {
    const server = fakeTreeServer(treeRowsOf(60, 2), { hold: (request) => request.tree?.parentId === "r0" });
    const t = mount(server, { defaultExpanded: open("r0") });
    t.show(0, 4);
    await waitFor(() => expect(t.tree().status[0]).toBe("loading"));
    t.show(40, 44);
    await waitFor(() => expect(t.tree().status[0]).toBeUndefined());
  });

  it("opens every parent the server returns while a search is set", async () => {
    const server = fakeTreeServer(treeRowsOf(4));
    const t = mount(server, { defaultSpec: { searchText: "root" } });
    t.show(0, 10);
    await waitFor(() => expect(t.ids()).toEqual(["r0", "r0.c0", "r0.c0.g0", "r0.c0.g1", "r0.c1", "r0.c2", "r1", "r2", "r2.c0", "r2.c1", "r2.c2", "r3"]));
    expect(t.view().expanded).toEqual(open());
  });

  it("refuses mode expanded as the group engine does: every parent stays closed", async () => {
    const server = fakeTreeServer(treeRowsOf(4));
    const t = mount(server, { defaultExpanded: { mode: "expanded", ids: [] } });
    t.show(0, 10);
    await waitFor(() => expect(t.ids()).toEqual(["r0", "r1", "r2", "r3"]));
    expect(server.parentsOf(server.calls)).toEqual([null]);
  });

  it("shows the rows flat with one warning when getParentId is missing", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const server = fakeTreeServer(treeRowsOf(2));
    const t = mount(server, { getParentId: undefined });
    await waitFor(() => expect(t.ids()).toEqual(["r0", "r1"]));
    expect(server.calls[0]).not.toHaveProperty("tree");
    expect(t.view().groupLayout).toBeUndefined();
    expect(warn.mock.calls.filter(([message]) => String(message).includes("needs both hasChildren and getParentId"))).toHaveLength(1);
  });
});
