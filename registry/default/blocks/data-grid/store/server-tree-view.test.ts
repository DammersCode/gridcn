import { afterEach, describe, expect, it, vi } from "vitest";
import type { ColumnDef } from "../types";
import type { ServerGroupLayout, ServerTreeLayout } from "../group-types";
import { createDataGridStore } from "./create-store";
import { matchingRowTotal } from "./matching-total";
import { rowIdAtViewRow } from "./view-rows";
import { viewPositionAt, viewShapeOf } from "./view-shape";
import type { InternalSyncProps } from "./types";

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
  status: [undefined, undefined, "failed", undefined, undefined],
  ...overrides,
});

const layout = (t: ServerTreeLayout = tree()): ServerGroupLayout => ({ rows: [], leafCount: 3, tree: t });

function make(props: Partial<InternalSyncProps> = {}) {
  const store = createDataGridStore({
    data: data(),
    columns,
    getRowId: (row: Row | undefined, index: number) => row?.id ?? `hole-${index}`,
    getParentId: (row: Row) => row.parent,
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

  it("emits a toggle of a parent and ignores a toggle of a leaf", () => {
    const onExpandedChange = vi.fn();
    const { state } = make({ onExpandedChange });
    state().actions.toggleGroup("b");
    expect(onExpandedChange).not.toHaveBeenCalled();
    state().actions.toggleGroup("c");
    expect(onExpandedChange).toHaveBeenLastCalledWith({ mode: "collapsed", ids: ["a", "c"] });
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
    expect(warn.mock.calls.filter(([message]) => String(message).includes("groupLayout tree is invalid"))).toHaveLength(1);
    expect(warn.mock.calls.some(([message]) => String(message).includes("getParentId needs every row"))).toBe(false);
  });
});
