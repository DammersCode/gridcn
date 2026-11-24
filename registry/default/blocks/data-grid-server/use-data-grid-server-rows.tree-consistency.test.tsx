import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ExpandedState } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { fakeTreeServer, type TreeRow } from "./tree-fake-server.test-helper";
import { useDataGridServerRows } from "./use-data-grid-server-rows";

const open = (...ids: string[]): ExpandedState => ({ mode: "collapsed", ids });
const node = (id: string, parent: string | null): TreeRow => ({ id, name: id, n: 0, parent });
const children = (parent: string, count: number) => Array.from({ length: count }, (_, k) => node(`${parent}.c${k}`, parent));
const roots = (count: number) => Array.from({ length: count }, (_, i) => node(`r${i}`, null));
const frame = () => act(async () => void (await new Promise((resolve) => requestAnimationFrame(resolve))));
const repeated = (ids: readonly (string | undefined)[]) => ids.filter((id, at) => id !== undefined && ids.indexOf(id) !== at);

function mount(server: ReturnType<typeof fakeTreeServer>, extra: Record<string, unknown> = {}) {
  const hook = renderHook(() => useDataGridServerRows<TreeRow>({ mode: "scroll", fetchRows: server.fetchRows as never, blockSize: 20, overscan: 0, loadDelayMs: 0, getParentId: (row) => row.parent, hasChildren: server.hasChildren, ...extra }));
  const view = () => hook.result.current.gridProps;
  const ids = () => view().data.map((row) => row?.id);
  const show = (start: number, end: number) => act(() => view().onRenderedRowsChange?.({ start, end }));
  /** Waits until a frame passes with no new request and nothing loading. */
  const settle = async () => {
    for (let calls = -1, tries = 0; tries < 50; tries++) {
      await frame();
      if (calls === server.calls.length && !hook.result.current.loading) return;
      calls = server.calls.length;
    }
    throw new Error("the tree kept fetching");
  };
  return { ...hook, view, ids, show, settle };
}

const withoutTotal = (server: ReturnType<typeof fakeTreeServer>) => (request: Parameters<typeof server.fetchRows>[0]) => server.fetchRows(request).then(({ rows }) => ({ rows }));

afterEach(() => vi.restoreAllMocks());

describe("a server tree after the server changes its lists", () => {
  it("keeps the end a short answer set when a later empty block lands in the same frame", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    let parking = false;
    const server = fakeTreeServer([...roots(2), ...children("r0", 45)], { hold: (request) => parking && request.tree?.parentId === "r0" });
    const t = mount(server, { fetchRows: withoutTotal(server), defaultExpanded: open("r0") });
    t.show(0, 60);
    await waitFor(() => expect(t.ids()).toHaveLength(47));
    await t.settle();
    server.rows.splice(server.rows.findIndex((row) => row.id === "r0.c22"), 23);
    parking = true;
    act(() => t.result.current.refresh());
    await waitFor(() => expect(server.parked).toHaveLength(3));
    parking = false;
    await act(async () => {
      server.release(undefined, (request) => request.start === 20);
      server.release(undefined, (request) => request.start === 40);
      server.release();
    });
    await t.settle();
    const calls = server.calls.length;
    await t.settle();
    expect(t.ids()).toEqual(["r0", ...children("r0", 22).map((row) => row.id), "r1"]);
    expect(server.calls.length).toBe(calls);
  });

  it.each([
    ["in one frame", true],
    ["in separate frames", false],
  ])("shrinks a list without totalRowCount to a whole number of blocks when the empty last block lands first, %s", async (_, together) => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    let parking = false;
    const server = fakeTreeServer([...roots(2), ...children("r0", 45)], { hold: (request) => parking && request.tree?.parentId === "r0" });
    const t = mount(server, { fetchRows: withoutTotal(server), defaultExpanded: open("r0") });
    t.show(0, 60);
    await waitFor(() => expect(t.ids()).toHaveLength(47));
    await t.settle();
    server.rows.splice(server.rows.findIndex((row) => row.id === "r0.c40"), 5);
    parking = true;
    act(() => t.result.current.refresh());
    await waitFor(() => expect(server.parked).toHaveLength(3));
    parking = false;
    await act(async () => server.release(undefined, (request) => request.start === 40));
    if (!together) await frame();
    await act(async () => server.release());
    await t.settle();
    t.show(30, 60);
    await t.settle();
    const calls = server.calls.length;
    await t.settle();
    expect(t.ids()).toEqual(["r0", ...children("r0", 40).map((row) => row.id), "r1"]);
    expect(server.calls.length).toBe(calls);
  });

  it("loads the tail of a list without totalRowCount that grows back after a shrink", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const server = fakeTreeServer([...roots(2), ...children("r0", 45)]);
    const t = mount(server, { fetchRows: withoutTotal(server), defaultExpanded: open("r0") });
    t.show(0, 60);
    await waitFor(() => expect(t.ids()).toHaveLength(47));
    const removed = server.rows.splice(server.rows.findIndex((row) => row.id === "r0.c22"), 23);
    act(() => t.result.current.refresh());
    await waitFor(() => expect(t.ids()).toHaveLength(24));
    server.rows.push(...removed);
    act(() => t.result.current.refresh());
    await waitFor(() => expect(t.ids()).toEqual(["r0", ...children("r0", 45).map((row) => row.id), "r1"]));
  });

  it("shows an open parent once after the server moves it, kept from an evicted block, under another open parent", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const server = fakeTreeServer([...roots(200), ...children("r0", 2), ...children("r40", 2)]);
    const t = mount(server, { defaultExpanded: open("r0", "r40"), maxLoadedRows: 40 });
    t.show(42, 46);
    await waitFor(() => expect(t.ids().slice(42, 45)).toEqual(["r40", "r40.c0", "r40.c1"]));
    for (const start of [100, 140, 180]) {
      t.show(start, start + 4);
      await waitFor(() => expect(t.ids()[start + 2]).toBeDefined());
    }
    expect(t.ids()[41]).toBeUndefined();
    server.rows.find((row) => row.id === "r40")!.parent = "r0";
    t.show(0, 10);
    act(() => t.result.current.refresh());
    await t.settle();
    t.show(0, 10);
    await t.settle();
    expect(repeated(t.ids())).toEqual([]);
    expect(t.ids().slice(0, 6)).toEqual(["r0", "r40", "r40.c0", "r40.c1", "r0.c0", "r0.c1"]);
  });

  it("keeps an open grandchild list on screen when the lists in view exceed the held-row budget", async () => {
    const server = fakeTreeServer([...roots(200), ...children("r40", 30), ...children("r40.c0", 2)]);
    const t = mount(server, { defaultExpanded: open("r40", "r40.c0"), maxLoadedRows: 40 });
    t.show(40, 46);
    await waitFor(() => expect(t.ids().slice(40, 44)).toEqual(["r40", "r40.c0", "r40.c0.c0", "r40.c0.c1"]));
    const calls = server.calls.length;
    await t.settle();
    await t.settle();
    expect(t.ids().slice(40, 44)).toEqual(["r40", "r40.c0", "r40.c0.c0", "r40.c0.c1"]);
    expect(server.calls.length).toBe(calls);
  });

  it("opens a parent again after a refresh once its emptied list gets children back", async () => {
    const server = fakeTreeServer([...roots(3), ...children("r1", 3)]);
    const t = mount(server, { defaultExpanded: open("r1") });
    t.show(0, 10);
    await waitFor(() => expect(t.ids()).toEqual(["r0", "r1", "r1.c0", "r1.c1", "r1.c2", "r2"]));
    server.rows.splice(server.rows.findIndex((row) => row.id === "r1.c0"), 3);
    act(() => t.result.current.refresh());
    await waitFor(() => expect(t.ids()).toEqual(["r0", "r1", "r2"]));
    server.rows.push(...children("r1", 2));
    act(() => t.result.current.refresh());
    await waitFor(() => expect(t.ids()).toEqual(["r0", "r1", "r1.c0", "r1.c1", "r2"]));
  });

  it("asks again for an emptied list when its parent closes and opens", async () => {
    const hint: Record<string, number> = { r1: 3 };
    const server = fakeTreeServer(roots(3));
    const t = mount(server, { defaultExpanded: open("r1"), hasChildren: (row: TreeRow) => hint[row.id] ?? 0 });
    t.show(0, 10);
    await waitFor(() => expect(server.parentsOf(server.calls)).toContain("r1"));
    await waitFor(() => expect(t.ids()).toEqual(["r0", "r1", "r2"]));
    server.rows.push(...children("r1", 2));
    hint["r1"] = 2;
    act(() => t.view().onExpandedChange!(open()));
    act(() => t.view().onExpandedChange!(open("r1")));
    await waitFor(() => expect(t.ids()).toEqual(["r0", "r1", "r1.c0", "r1.c1", "r2"]));
  });

  it("asks again for a failed later block of an open parent through its toggle, without closing it", async () => {
    let failing = true;
    const server = fakeTreeServer([...roots(4), ...children("r2", 25)], { hold: (request) => failing && request.tree?.parentId === "r2" && request.start === 20 });
    const t = mount(server);
    act(() => t.view().onExpandedChange!(open("r2")));
    t.show(0, 40);
    await waitFor(() => expect(server.parked).toHaveLength(1));
    act(() => server.release(new Error("down")));
    await waitFor(() => expect(t.view().groupLayout!.tree!.status[2]).toBe("failed"));
    failing = false;
    act(() => t.view().groupLayout!.tree!.retry!("r2"));
    await waitFor(() => expect(t.ids().filter((id) => id?.startsWith("r2."))).toHaveLength(25));
    expect(t.view().expanded).toEqual(open("r2"));
  });

  it("shows a row the server lists under two open parents once, under the first, with a warning that names it", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const server = fakeTreeServer([...roots(2), node("x", "r0"), node("x.c0", "x")], {});
    const fetchRows = (request: Parameters<typeof server.fetchRows>[0]) => (request.tree?.parentId === "r1" ? Promise.resolve({ rows: [node("x", "r1")], totalRowCount: 1 }) : server.fetchRows(request));
    const t = mount(server, { fetchRows, hasChildren: (row: TreeRow) => (row.id === "r1" ? 1 : server.hasChildren(row)), defaultExpanded: open("r0", "r1", "x") });
    t.show(0, 10);
    await waitFor(() => expect(t.ids()).toEqual(["r0", "x", "x.c0", "r1"]));
    expect(warn.mock.calls.some(([message]) => String(message).includes('"x" came back under a second parent'))).toBe(true);
  });
});
