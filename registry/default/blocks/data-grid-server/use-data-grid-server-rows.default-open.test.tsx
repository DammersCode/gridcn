import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ExpandedState } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { fakeServer, rowsOf, type Row } from "./group-fake-server.test-helper";
import { fakeTreeServer, treeRowsOf, type TreeRow } from "./tree-fake-server.test-helper";
import { useDataGridServerRows } from "./use-data-grid-server-rows";

const depth = (n: number, ...ids: string[]): ExpandedState => ({ mode: "depth", depth: n, ids });
const getParentId = (row: TreeRow) => row.parent;

function mountTree(server: ReturnType<typeof fakeTreeServer>, extra: Record<string, unknown> = {}) {
  const hook = renderHook(
    (props: Record<string, unknown>) =>
      useDataGridServerRows<TreeRow>({ mode: "scroll", fetchRows: server.fetchRows as never, blockSize: 20, overscan: 0, loadDelayMs: 0, getParentId, hasChildren: server.hasChildren, ...extra, ...props }),
    { initialProps: {} },
  );
  const view = () => hook.result.current.gridProps;
  const ids = () => view().data.map((row) => row?.id);
  const show = (start: number, end: number) => act(() => view().onRenderedRowsChange?.({ start, end }));
  return { ...hook, view, ids, show };
}

/** Mounts a tree of `roots` roots, shows the first rows, and returns the parent of each request once the window settles. */
async function settledTreeRequests(roots: number, extra: Record<string, unknown>) {
  const server = fakeTreeServer(treeRowsOf(roots, 2));
  const t = mountTree(server, extra);
  t.show(0, 6);
  await waitFor(() => expect(t.ids().slice(0, 4)).toEqual(["r0", "r0.c0", "r0.c1", "r1"]));
  await waitFor(() => expect(t.result.current.loading).toBe(false));
  t.unmount();
  return server.parentsOf(server.calls);
}

afterEach(() => vi.restoreAllMocks());

describe("a server tree opened by depth or by rule", () => {
  it("asks only for the lists in the window, the same requests for 100 and 10,000 roots", async () => {
    const small = await settledTreeRequests(100, { defaultExpanded: depth(1) });
    const large = await settledTreeRequests(10_000, { defaultExpanded: depth(1) });
    expect(large).toEqual(small);
    expect(small.length).toBeLessThanOrEqual(4);
    expect(small).toContain("r0");
    expect(small).not.toContain("r0.c0");
    expect(small).not.toContain("r20");
  });

  it("opens the parents that isExpandedByDefault picks, from the level and the row, in the same bounded requests", async () => {
    const rule = vi.fn(({ level, row }: { rowId: string; row: TreeRow | undefined; level: number }) => level === 1 && row !== undefined && row.n % 2 === 0);
    const small = await settledTreeRequests(100, { isExpandedByDefault: rule });
    const large = await settledTreeRequests(10_000, { isExpandedByDefault: rule });
    expect(large).toEqual(small);
    expect(small.length).toBeLessThanOrEqual(4);
    expect(rule).toHaveBeenCalledWith(expect.objectContaining({ rowId: "r0", level: 1, row: expect.objectContaining({ id: "r0" }) }));
  });

  it("closes a depth-open parent whose list failed by naming it in ids, and asks again only on retry", async () => {
    const server = fakeTreeServer(treeRowsOf(4), { hold: (request) => request.tree?.parentId === "r2" });
    const onExpandedChange = vi.fn();
    const t = mountTree(server, { defaultExpanded: depth(1), onExpandedChange });
    t.show(0, 10);
    await waitFor(() => expect(server.parked).toHaveLength(1));
    act(() => server.release(new Error("down")));
    await waitFor(() => expect(onExpandedChange).toHaveBeenLastCalledWith(depth(1, "r2")));
    await waitFor(() => expect(t.ids()).toEqual(["r0", "r0.c0", "r0.c1", "r0.c2", "r1", "r2", "r3"]));
    const asked = server.calls.length;
    act(() => t.view().onExpandedChange!(depth(1, "r2", "r0")));
    await waitFor(() => expect(t.ids()).toEqual(["r0", "r1", "r2", "r3"]));
    expect(server.calls.length).toBe(asked);
    act(() => t.result.current.retry());
    expect(onExpandedChange).toHaveBeenLastCalledWith(depth(1, "r0"));
    await waitFor(() => expect(server.parked).toHaveLength(1));
  });
});

describe("a server tree after a change of mode or depth", () => {
  it("asks again for a failed list whose parent the new depth opens", async () => {
    const server = fakeTreeServer(treeRowsOf(4), { hold: (request) => request.tree?.parentId === "r2" });
    const t = mountTree(server, { defaultExpanded: { mode: "collapsed", ids: ["r2"] } });
    t.show(0, 10);
    await waitFor(() => expect(server.parked).toHaveLength(1));
    act(() => server.release(new Error("down")));
    await waitFor(() => expect(t.result.current.error).toBeInstanceOf(Error));
    act(() => t.view().onExpandedChange!(depth(1)));
    await waitFor(() => expect(server.parked).toHaveLength(1));
  });

  it("keeps the loaded empty list of a parent that the new depth still opens", async () => {
    const server = fakeTreeServer(treeRowsOf(4));
    const t = mountTree(server, { defaultExpanded: depth(1), hasChildren: (row: TreeRow) => (row.id === "r1" ? true : server.hasChildren(row)) });
    t.show(0, 10);
    await waitFor(() => expect(server.parentsOf(server.calls)).toContain("r1"));
    await waitFor(() => expect(t.result.current.loading).toBe(false));
    act(() => t.view().onExpandedChange!(depth(2)));
    await waitFor(() => expect(t.result.current.loading).toBe(false));
    expect(server.parentsOf(server.calls).filter((parent) => parent === "r1")).toHaveLength(1);
  });
});

describe("server groups opened by depth", () => {
  it("asks only for the group lists in the window, the same count for 4 and 400 regions", async () => {
    const requestsFor = async (regions: number) => {
      const server = fakeServer(rowsOf(Object.fromEntries(Array.from({ length: regions }, (_, i) => [`g${String(i).padStart(3, "0")}`, 4]))));
      const hook = renderHook(() =>
        useDataGridServerRows<Row>({ mode: "scroll", fetchRows: server.fetchRows as never, blockSize: 20, overscan: 0, loadDelayMs: 0, defaultSpec: { groupBy: ["region", "city"] }, defaultExpanded: depth(1) }),
      );
      act(() => hook.result.current.gridProps.onRenderedRowsChange?.({ start: 0, end: 6 }));
      await waitFor(() => expect(hook.result.current.gridProps.groupLayout?.rows.slice(0, 2).map((row) => row.path.length)).toEqual([1, 2]));
      await waitFor(() => expect(hook.result.current.loading).toBe(false));
      hook.unmount();
      return server.calls.length;
    };
    const small = await requestsFor(4);
    const large = await requestsFor(400);
    expect(large).toBe(small);
    expect(small).toBeLessThanOrEqual(4);
  });
});

describe("server groups opened by rule", () => {
  it("asks isExpandedByDefault with the group level and no row, in the same bounded requests", async () => {
    const rule = vi.fn(({ level }: { rowId: string; row: unknown; level: number }) => level === 1);
    const requestsFor = async (regions: number) => {
      const server = fakeServer(rowsOf(Object.fromEntries(Array.from({ length: regions }, (_, i) => [`g${String(i).padStart(3, "0")}`, 4]))));
      const hook = renderHook(() =>
        useDataGridServerRows<Row>({ mode: "scroll", fetchRows: server.fetchRows as never, blockSize: 20, overscan: 0, loadDelayMs: 0, defaultSpec: { groupBy: ["region", "city"] }, isExpandedByDefault: rule }),
      );
      act(() => hook.result.current.gridProps.onRenderedRowsChange?.({ start: 0, end: 6 }));
      await waitFor(() => expect(hook.result.current.gridProps.groupLayout?.rows.slice(0, 2).map((row) => row.path.length)).toEqual([1, 2]));
      await waitFor(() => expect(hook.result.current.loading).toBe(false));
      hook.unmount();
      return server.calls.length;
    };
    const small = await requestsFor(4);
    expect(await requestsFor(400)).toBe(small);
    expect(small).toBeLessThanOrEqual(4);
    expect(rule).toHaveBeenCalledWith({ rowId: expect.stringContaining("region=g000"), level: 1, row: undefined });
  });
});
