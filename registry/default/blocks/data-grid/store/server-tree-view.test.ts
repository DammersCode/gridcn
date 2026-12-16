import { afterEach, describe, expect, it, vi } from "vitest";
import type { ColumnDef } from "../types";
import type { ServerGroupLayout, ServerTreeLayout } from "../group-types";
import { createDataGridStore } from "./create-store";
import { dispatchGridAction } from "../interaction/dispatch-grid-action";
import { treeCellMetaAt } from "../rows/tree-cell-meta";
import { matchingRowTotal } from "./matching-total";
import { treeParentsHeldOpen } from "./feature-slots";
import { rowIdAtViewRow } from "./view-rows";
import { viewPositionAt, viewShapeOf } from "./view-shape";
import type { InternalSyncProps } from "./types";
import { treeData } from "@/registry/default/blocks/data-grid/tree-data";

type Row = { id: string; parent: string | null };

const columns: ColumnDef<Row, unknown>[] = [{ id: "id", header: "Id", accessorKey: "id" }];

/** Roots a and d; a is open with b (a leaf) and c (closed, two children); view row 4 is an unloaded root. */
const data = (): (Row | undefined)[] => [{ id: "a", parent: null }, { id: "b", parent: "a" }, { id: "c", parent: "a" }, { id: "d", parent: null }, undefined];

const tree = (overrides: Partial<ServerTreeLayout> = {}): ServerTreeLayout => ({
  level: Int32Array.from([1, 2, 2, 1, 1]),
  posInSet: Int32Array.from([1, 1, 2, 2, 3]),
  setSize: Int32Array.from([3, 2, 2, 3, 3]),
  expandable: Uint8Array.from([1, 0, 1, 0, 0]),
  expanded: Uint8Array.from([1, 0, 0, 0, 0]),
  parentViewRow: Int32Array.from([-1, 0, 0, -1, -1]),
  childCount: Int32Array.from([2, 0, -1, 0, 0]),
  status: [undefined, undefined, undefined, undefined, undefined],
  ...overrides,
});

const layout = (t: ServerTreeLayout = tree()): ServerGroupLayout => ({ rows: [], leafCount: 3, tree: t });

function make(props: Partial<InternalSyncProps> = {}) {
  const store = createDataGridStore({
    data: data(),
    columns,
    getRowId: (row: Row | undefined, index: number) => row?.id ?? `hole-${index}`,
    tree: treeData, getParentId: (row: Row) => row.parent,
    totalRowCount: 5,
    sortMode: "server",
    filterMode: "server",
    groupMode: "server",
    groupLayout: layout(),
    expanded: { mode: "collapsed", ids: ["a"] },
    ...props,
  } as unknown as InternalSyncProps);
  return { store, state: () => store.getState() };
}

afterEach(() => vi.restoreAllMocks());

describe("server tree view", () => {
  it("shows the rows in data order and describes them through the layout", () => {
    const { state } = make();
    expect(state().viewIndex).toEqual([0, 1, 2, 3, 4]);
    expect(state().viewIndex.map((_, row) => rowIdAtViewRow(state(), row))).toEqual(["a", "b", "c", "d", undefined]);
    expect(state().groupLayout).toBeNull();
    expect(viewShapeOf(state())).not.toBeNull();
    expect([0, 1, 2, 3].map((row) => viewPositionAt(state(), row))).toEqual([
      { level: 1, posInSet: 1, setSize: 3 },
      { level: 2, posInSet: 1, setSize: 2 },
      { level: 2, posInSet: 2, setSize: 2 },
      { level: 1, posInSet: 2, setSize: 3 },
    ]);
    const shape = viewShapeOf(state())!;
    expect([0, 1, 2].map((row) => [shape.expandable(state(), row), shape.expanded(state(), row), shape.parentViewRow(state().viewIndex, row)])).toEqual([
      [true, true, -1],
      [false, false, 0],
      [true, false, 0],
    ]);
  });

  it("searches only the rows in the view", () => {
    const { state } = make();
    state().actions.setSearchText("c");
    expect(state().searchMatches).toEqual([{ row: 2, columnId: "id", rowId: "c" }]);
  });

  it("emits a toggle of a parent and ignores a toggle of a leaf", () => {
    const onExpandedChange = vi.fn();
    const { state } = make({ onExpandedChange });
    state().actions.toggleGroup("b");
    expect(onExpandedChange).not.toHaveBeenCalled();
    state().actions.toggleGroup("c");
    expect(onExpandedChange).toHaveBeenLastCalledWith({ mode: "collapsed", ids: ["a", "c"] });
  });

  it("announces a toggle with the child count, and without a number while only hasChildren: true is known", () => {
    const { state } = make();
    state().actions.toggleGroup("a");
    expect(state().liveAnnouncement).toMatchObject({ kind: "groupCollapsed", count: 2, label: "a" });
    state().actions.toggleGroup("c");
    expect(state().liveAnnouncement).toMatchObject({ kind: "groupExpanded", count: -1, label: "c" });
  });

  it("announces a closed parent whose child list newly failed, once", () => {
    const { store, state } = make();
    const failed = () => layout(tree({ status: [undefined, undefined, "failed", undefined, undefined] }));
    store.setState({ serverGroupLayout: failed() });
    expect(state().liveAnnouncement).toMatchObject({ kind: "groupFailed", label: "c" });
    const seq = state().liveAnnouncement!.seq;
    store.setState({ serverGroupLayout: failed() });
    expect(state().liveAnnouncement!.seq).toBe(seq);
  });

  it("announces every parent that newly failed in one layout, in one message", () => {
    const { store, state } = make();
    store.setState({ serverGroupLayout: layout(tree({ status: ["failed", undefined, "failed", undefined, undefined] })) });
    expect(state().liveAnnouncement).toMatchObject({ kind: "groupFailed", label: "a, c" });
  });

  it("joins the names of the failed parents in the grid locale", () => {
    const { store, state } = make({ locale: "de-DE", labels: { grouping: { loadFailedMore: (names, count) => `${names} und ${count} weitere` } } });
    store.setState({ serverGroupLayout: layout(tree({ status: ["failed", "failed", "failed", "failed", undefined] })) });
    expect(state().liveAnnouncement).toMatchObject({ kind: "groupFailed", label: "a, b und c und 1 weitere" });
  });

  it("names at most 3 newly failed parents and counts the rest", () => {
    const { store, state } = make();
    store.setState({ serverGroupLayout: layout(tree({ status: ["failed", "failed", "failed", "failed", undefined] })) });
    expect(state().liveAnnouncement).toMatchObject({ kind: "groupFailed", label: "a, b, c and 1 more" });
  });

  it("does not announce a failed parent again when it comes back with a page", () => {
    const { store, state } = make();
    const before = state().liveAnnouncement;
    store.setState({ serverGroupLayout: layout(tree()), data: [{ id: "x", parent: null }, { id: "y", parent: null }, { id: "z", parent: null }, { id: "w", parent: null }, undefined] as never });
    store.setState({ serverGroupLayout: layout(tree({ status: [undefined, undefined, "failed", undefined, undefined] })), data: data() });
    expect(state().liveAnnouncement).toBe(before);
  });

  describe("an open parent whose later child block failed", () => {
    const failedOpen = () => {
      const onExpandedChange = vi.fn();
      const retry = vi.fn();
      // A read-only tree cell leaves Enter and Space to the toggle.
      const grid = make({ onExpandedChange, columns: [{ ...columns[0]!, readOnly: true }] as InternalSyncProps["columns"], groupLayout: layout(tree({ status: ["failed", undefined, undefined, undefined, undefined], retry })) });
      grid.store.setState({ activeCell: { row: 0, col: 0 } });
      const press = (action: "collapseGroupRow" | "toggleGroupRow") =>
        dispatchGridAction({ action, actions: grid.state().actions, storeApi: grid.store, scrollRef: { current: null }, scrollCellIntoView: () => {}, rowHeight: 32, preventDefault: () => {} } as never);
      return { ...grid, onExpandedChange, retry, press };
    };

    it.each([
      ["toggleGroup, which the menu's Collapse item calls", (t: ReturnType<typeof failedOpen>) => t.state().actions.toggleGroup("a")],
      ["the collapse key", (t: ReturnType<typeof failedOpen>) => t.press("collapseGroupRow")],
    ])("closes through %s and asks nothing", (_name, close) => {
      const t = failedOpen();
      close(t);
      expect(t.retry).not.toHaveBeenCalled();
      expect(t.onExpandedChange).toHaveBeenCalledTimes(1);
      expect(t.onExpandedChange.mock.calls[0]![0].ids).not.toContain("a");
    });

    it("asks again through the toggle key, whose cell names the toggle Retry loading, and stays open", () => {
      const t = failedOpen();
      t.press("toggleGroupRow");
      expect(t.retry).toHaveBeenCalledWith("a");
      expect(t.onExpandedChange).not.toHaveBeenCalled();
    });
  });

  it("keeps a failed parent toggleable under a server search, so its toggle retries", () => {
    const { state } = make({ searchText: "x", groupLayout: layout(tree({ status: [undefined, undefined, "failed", undefined, undefined] })) });
    expect(treeCellMetaAt(state(), 0)?.held).toBe(true);
    expect(treeCellMetaAt(state(), 2)).toMatchObject({ held: false, expanded: false, status: "failed" });
  });

  it("gives the tree cell the status of its parent's child list", () => {
    const { state } = make({ groupLayout: layout(tree({ status: ["loading", undefined, "failed", undefined, undefined] })) });
    expect(treeCellMetaAt(state(), 0)).toMatchObject({ expanded: true, status: "loading", held: false });
    expect(treeCellMetaAt(state(), 2)?.status).toBe("failed");
    expect(treeCellMetaAt(state(), 1)).not.toHaveProperty("status");
  });

  it("holds every parent open under a server search, and announces no toggle then", () => {
    const { state } = make({ searchText: "x" });
    expect(treeParentsHeldOpen(state())).toBe(true);
    expect(treeCellMetaAt(state(), 0)?.held).toBe(true);
    const before = state().liveAnnouncement;
    state().actions.toggleGroup("a");
    expect(state().liveAnnouncement).toBe(before);
    expect(treeParentsHeldOpen({ ...state(), groupMode: "client", serverGroupLayout: null })).toBe(false);
  });

  it.each([
    ["no search", "", 1],
    ["a server search", "x", 0],
  ])("toggles an open parent with the collapse key under %s", (_, searchText, toggles) => {
    const { store, state } = make({ searchText });
    store.setState({ activeCell: { row: 0, col: 0 } });
    const toggleGroup = vi.fn();
    const actions = { ...state().actions, toggleGroup };
    dispatchGridAction({ action: "collapseGroupRow", actions, storeApi: store, scrollRef: { current: null }, scrollCellIntoView: () => {}, rowHeight: 32, preventDefault: () => {} } as never);
    expect(toggleGroup).toHaveBeenCalledTimes(toggles);
  });

  it("refuses expandAll, does nothing on reveal, and refuses row moves the server places", () => {
    const onExpandedChange = vi.fn();
    const { state } = make({ onExpandedChange });
    expect(state().actions.expandAll()).toEqual({ ok: false, reason: "server-groups" });
    state().actions.reveal("b");
    expect(onExpandedChange).not.toHaveBeenCalled();
    expect(state().actions.deleteRows(["b"])).toMatchObject({ ok: false, reason: "server-groups" });
  });

  it("counts all matching rows by totalRowCount", () => {
    expect(matchingRowTotal(make().state())).toBe(5);
  });

  it("shows the rows flat with one warning for a layout that does not fit the data", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { state } = make({ groupLayout: layout(tree({ parentViewRow: Int32Array.from([-1, 3, 0, -1, -1]) })) });
    expect(viewShapeOf(state())).toBeNull();
    expect(state().viewIndex).toEqual([0, 1, 2, 3, 4]);
    expect(warn.mock.calls.filter(([message]) => String(message).includes("so the grid shows the rows flat. Pass the groupLayout that useDataGridServerRows returns."))).toHaveLength(1);
    expect(warn.mock.calls.some(([message]) => String(message).includes("getParentId needs every row"))).toBe(false);
  });
});
