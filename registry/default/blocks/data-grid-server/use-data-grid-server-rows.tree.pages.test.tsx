import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ExpandedState } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import type { ServerRowsPageRequest } from "./read-answer";
import { fakeTreeServer, treeRowsOf, type TreeRow } from "./tree-fake-server.test-helper";
import { useDataGridServerRows } from "./use-data-grid-server-rows";

const open = (...ids: string[]): ExpandedState => ({ mode: "collapsed", ids });

function mount(server: ReturnType<typeof fakeTreeServer>, extra: Record<string, unknown> = {}) {
  const hook = renderHook(() => useDataGridServerRows<TreeRow>({ fetchRows: server.fetchRows, defaultPageSize: 2, pageSizeOptions: [2, 3], getParentId: (row) => row.parent, hasChildren: server.hasChildren, ...extra }));
  const ids = () => hook.result.current.gridProps.data.map((row) => row?.id);
  const show = (start: number, end: number) => act(() => hook.result.current.gridProps.onRenderedRowsChange?.({ start, end }));
  return { ...hook, ids, show };
}

afterEach(() => vi.restoreAllMocks());

describe("a server tree in pages mode", () => {
  it("shows one page of roots and counts the pages in roots", async () => {
    const server = fakeTreeServer(treeRowsOf(5));
    const t = mount(server);
    await waitFor(() => expect(t.ids()).toEqual(["r0", "r1"]));
    expect(server.calls[0]).toMatchObject({ start: 0, end: 2, page: 1, pageSize: 2, tree: { parentId: null } });
    const { pager } = t.result.current;
    expect([pager.page, pager.pageCount, pager.totalRowCount, pager.unit]).toEqual([1, 3, 5, "roots"]);
    act(() => t.result.current.pager.onPageChange(2));
    await waitFor(() => expect(t.ids()).toEqual(["r2", "r3"]));
    expect([...t.result.current.gridProps.groupLayout!.tree!.posInSet]).toEqual([1, 2]);
    expect([...t.result.current.gridProps.groupLayout!.tree!.setSize]).toEqual([2, 2]);
  });

  it("counts the pages from the roots it received when an answer has no totalRowCount", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const server = fakeTreeServer(treeRowsOf(5));
    const fetchRows = (request: Parameters<typeof server.fetchRows>[0]) => server.fetchRows(request).then(({ rows }) => ({ rows }));
    const t = mount(server, { fetchRows });
    await waitFor(() => expect(t.ids()).toEqual(["r0", "r1"]));
    expect(t.result.current.pager.pageCount).toBe(2);
    act(() => t.result.current.pager.onPageChange(2));
    await waitFor(() => expect(t.ids()).toEqual(["r2", "r3"]));
    expect(t.result.current.pager.pageCount).toBe(3);
    act(() => t.result.current.pager.onPageChange(3));
    await waitFor(() => expect(t.ids()).toEqual(["r4"]));
    expect(t.result.current.pager.pageCount).toBe(3);
  });

  it.each(["a refresh empties the table", "the table is empty from the start"])("stops asking on page 3 when %s", async (label) => {
    const server = fakeTreeServer(treeRowsOf(5));
    let empty = label.endsWith("start");
    const calls: number[] = [];
    const fetchRows = (request: ServerRowsPageRequest<never>) => {
      if (!empty) return server.fetchRows(request);
      calls.push(request.page);
      return Promise.resolve({ rows: [], totalRowCount: 0 });
    };
    const t = mount(server, { fetchRows, defaultPage: 3 });
    if (!empty) {
      await waitFor(() => expect(t.ids()).toEqual(["r4"]));
      empty = true;
      act(() => t.result.current.refresh());
    }
    await waitFor(() => expect(t.result.current.pager.totalRowCount).toBe(0));
    await act(() => new Promise((resolve) => setTimeout(resolve, 200)));
    expect(calls).toEqual([3, 1]);
    expect(t.ids()).toEqual([]);
  });

  it("loads the open children beside the page in blocks of pageSize, outside the page count", async () => {
    const server = fakeTreeServer(treeRowsOf(5));
    const t = mount(server, { defaultExpanded: open("r0") });
    t.show(0, 10);
    await waitFor(() => expect(t.ids()).toEqual(["r0", "r0.c0", "r0.c1", "r0.c2", "r1"]));
    const children = (server.calls as unknown as ServerRowsPageRequest<never>[]).filter((call) => call.tree?.parentId === "r0").sort((a, b) => a.start - b.start);
    expect(children.map(({ start, end, page, pageSize }) => [start, end, page, pageSize])).toEqual([
      [0, 2, 1, 2],
      [2, 4, 2, 2],
    ]);
    expect(t.result.current.pager.pageCount).toBe(3);
  });

  it("shows the rows flat with one warning that names the fix when getParentId is missing", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const server = fakeTreeServer(treeRowsOf(2));
    const t = mount(server, { getParentId: undefined });
    await waitFor(() => expect(t.ids()).toEqual(["r0", "r1"]));
    expect(server.calls[0]).not.toHaveProperty("tree");
    expect(warn.mock.calls.filter(([message]) => String(message).includes("needs both hasChildren and getParentId; with one of them the rows show flat. Pass both, or neither."))).toHaveLength(1);
  });
});
