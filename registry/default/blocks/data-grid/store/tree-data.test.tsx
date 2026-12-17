import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { StoreApi } from "zustand/vanilla";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { DataGridBody, DataGridHeader, DataGridRoot, type ColumnDef } from "../data-grid";
import type { ExpandedState } from "../group-types";
import { createDataGridStore } from "./create-store";
import { DataGridProvider } from ".";
import { useDataGridRawStore } from "./provider";
import { getInternalActions } from "./internal-actions";
import { cellErrorKey, fullViewOf } from "./compute";
import { COLLAPSED, EXPANDED } from "./group-state";
import { leafCountOf, leafViewOf } from "./group-readers";
import { matchingRowTotal } from "./matching-total";
import { readSelectedRows } from "./selected-rows";
import { allRowsSelectedState } from "./hooks";
import { rowOperationTargets } from "./row-operation-targets";
import { dispatchGridAction } from "../interaction/dispatch-grid-action";
import { viewPositionAt, viewShapeOf } from "./view-shape";
import { pageUnitsOf } from "./view-paging";
import { rowIdAtViewRow } from "./view-rows";
import type { DataGridStoreState, InternalSyncProps } from "./types";
import { treeData } from "@/registry/default/blocks/data-grid/tree-data";

type Row = { id: string; parent: string | null; name: string; n: number };

const columns: ColumnDef<Row, unknown>[] = [
  { id: "name", header: "Name", accessorKey: "name", type: "text" },
  { id: "n", header: "N", accessorKey: "n", type: "number" },
];

const seed = (): Row[] => [
  { id: "a", parent: null, name: "Alpha", n: 3 },
  { id: "a1", parent: "a", name: "Apple", n: 2 },
  { id: "a2", parent: "a", name: "Avocado", n: 1 },
  { id: "a1x", parent: "a1", name: "Axe", n: 9 },
  { id: "b", parent: null, name: "Beta", n: 1 },
  { id: "b1", parent: "b", name: "Banana", n: 5 },
  { id: "c", parent: "", name: "Cherry", n: 2 },
];

const getParentId = (row: Row) => row.parent;

function make(props: Partial<InternalSyncProps> = {}) {
  const store = createDataGridStore({ defaultData: seed(), columns, getRowId: (row: Row) => row.id, tree: treeData, getParentId, enableRowDelete: true, ...props } as unknown as InternalSyncProps);
  const state = () => store.getState();
  const ids = () => state().viewIndex.map((_, row) => rowIdAtViewRow(state(), row));
  const rowOf = (id: string) => ids().indexOf(id);
  return { store, state, actions: state().actions, ids, rowOf };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("a tree grid", () => {
  it("starts with the roots, each parent closed, and places every row", () => {
    const { state, ids } = make();
    expect(ids()).toEqual(["a", "b", "c"]);
    expect(state().viewIndex.every((entry) => entry >= 0)).toBe(true);
    expect([0, 1, 2].map((row) => viewPositionAt(state(), row))).toEqual([
      { level: 1, posInSet: 1, setSize: 3 },
      { level: 1, posInSet: 2, setSize: 3 },
      { level: 1, posInSet: 3, setSize: 3 },
    ]);
    const shape = viewShapeOf(state())!;
    expect([0, 1, 2].map((row) => [shape.expandable(state(), row), shape.expanded(state(), row)])).toEqual([[true, false], [true, false], [false, false]]);
    expect(state().groupLayout).toBeNull();
  });

  it("opens a parent through toggleGroup with its row id and emits once", () => {
    const onExpandedChange = vi.fn();
    const { state, actions, ids } = make({ onExpandedChange });
    act(() => actions.toggleGroup("a"));
    expect(ids()).toEqual(["a", "a1", "a2", "b", "c"]);
    expect(onExpandedChange).toHaveBeenCalledTimes(1);
    expect(onExpandedChange).toHaveBeenCalledWith({ mode: "collapsed", ids: ["a"] });
    expect(viewPositionAt(state(), 1)).toEqual({ level: 2, posInSet: 1, setSize: 2 });
    expect(viewShapeOf(state())!.expanded(state(), 0)).toBe(true);
  });

  it("leaves a toggle on a row without children alone", () => {
    const onExpandedChange = vi.fn();
    const { state, actions } = make({ onExpandedChange });
    act(() => actions.toggleGroup("c"));
    expect(onExpandedChange).not.toHaveBeenCalled();
    expect(state().expanded).toEqual(COLLAPSED);
  });

  it("opens and closes every parent at once and emits once each", () => {
    const onExpandedChange = vi.fn();
    const { actions, ids } = make({ onExpandedChange });
    act(() => void actions.expandAll());
    expect(ids()).toEqual(["a", "a1", "a1x", "a2", "b", "b1", "c"]);
    act(() => void actions.collapseAll());
    expect(ids()).toEqual(["a", "b", "c"]);
    expect(onExpandedChange.mock.calls).toEqual([[EXPANDED], [COLLAPSED]]);
    act(() => actions.setExpanded({ mode: "expanded", ids: ["a1"] }));
    expect(ids()).toEqual(["a", "a1", "a2", "b", "b1", "c"]);
  });

  it("moves the cursor to the parent that a collapse closes over it", () => {
    const { state, actions, rowOf } = make({ defaultExpanded: EXPANDED });
    act(() => actions.selectCellAt({ row: rowOf("a1x"), col: 1 }));
    act(() => actions.toggleGroup("a1"));
    expect(state().activeCell).toEqual({ row: rowOf("a1"), col: 1 });
    act(() => actions.setExpanded(EXPANDED));
    act(() => actions.selectCellAt({ row: rowOf("a1x"), col: 1 }));
    act(() => void actions.collapseAll());
    expect(state().activeCell).toEqual({ row: rowOf("a"), col: 1 });
  });

  it("pages by root subtrees and counts the roots of a page in its set size", () => {
    const { state, actions, ids } = make({ defaultExpanded: EXPANDED, defaultPageSize: 1 });
    expect(ids()).toEqual(["a", "a1", "a1x", "a2"]);
    expect(pageUnitsOf(fullViewOf(state().viewIndex))).toBe(3);
    act(() => actions.setPage(2));
    expect(ids()).toEqual(["b", "b1"]);
    expect(viewPositionAt(state(), 0)).toEqual({ level: 1, posInSet: 1, setSize: 1 });
    expect(viewPositionAt(state(), 1)).toEqual({ level: 2, posInSet: 1, setSize: 1 });
    expect(viewShapeOf(state())!.parentViewRow(state().viewIndex, 1)).toBe(0);
    act(() => actions.toggleGroup("b"));
    expect(ids()).toEqual(["b"]);
  });

  it("keeps the ancestors of a filter match and opens them without changing expanded", () => {
    const { state, actions, ids } = make();
    act(() => actions.setFilterState([{ columnId: "name", operator: "equals", value: "Axe" }]));
    expect(ids()).toEqual(["a", "a1", "a1x"]);
    expect(state().expanded).toEqual(COLLAPSED);
    expect(leafCountOf(state())).toBe(3);
    act(() => actions.setFilterState([]));
    expect(ids()).toEqual(["a", "b", "c"]);
  });

  it("sorts each sibling list and keeps the hierarchy", () => {
    const { actions, ids } = make({ defaultExpanded: EXPANDED });
    act(() => actions.setSortState([{ columnId: "n", direction: "asc" }]));
    expect(ids()).toEqual(["b", "b1", "c", "a", "a2", "a1", "a1x"]);
  });

  it('keeps the data order of siblings under sortMode="server"', () => {
    const { actions, ids } = make({ defaultExpanded: EXPANDED, sortMode: "server" });
    act(() => actions.setSortState([{ columnId: "n", direction: "asc" }]));
    expect(ids()).toEqual(["a", "a1", "a1x", "a2", "b", "b1", "c"]);
  });

  it('keeps every row under filterMode="server" and opens the parents while a filter is set', () => {
    const { actions, ids } = make({ filterMode: "server" });
    act(() => actions.setFilterState([{ columnId: "name", operator: "equals", value: "Axe" }]));
    expect(ids()).toEqual(["a", "a1", "a1x", "a2", "b", "b1", "c"]);
    act(() => actions.setFilterState([]));
    expect(ids()).toEqual(["a", "b", "c"]);
  });

  it("opens every parent of a row through reveal and emits once", () => {
    const onExpandedChange = vi.fn();
    const { state, actions, ids } = make({ onExpandedChange });
    act(() => actions.reveal("a1x"));
    expect(ids()).toEqual(["a", "a1", "a1x", "a2", "b", "c"]);
    expect(onExpandedChange).toHaveBeenCalledTimes(1);
    act(() => actions.reveal("a1x"));
    act(() => actions.reveal("missing"));
    expect(onExpandedChange).toHaveBeenCalledTimes(1);
    act(() => actions.setExpanded({ mode: "expanded", ids: ["a", "b"] }));
    act(() => actions.reveal("b1"));
    expect(state().expanded).toEqual({ mode: "expanded", ids: ["a"] });
  });

  it("toggles a parent in a read-only grid: the open parents are view state", () => {
    const { actions, ids } = make({ readOnly: true });
    act(() => actions.toggleGroup("a"));
    expect(ids()).toEqual(["a", "a1", "a2", "b", "c"]);
  });

  it("keeps a checked row when a collapse hides it and shows it checked again on expand", () => {
    const { state, actions, rowOf } = make({ defaultExpanded: EXPANDED, checkedRowsLifetime: "until-cleared" });
    act(() => actions.setRowChecked("a1x", true));
    act(() => actions.toggleGroup("a1"));
    expect(readSelectedRows(state())).toMatchObject({ mode: "ids", ids: ["a1x"], count: 1 });
    expect(allRowsSelectedState(state())).toBe("indeterminate");
    act(() => actions.toggleGroup("a1"));
    expect(state().selection.rows.hasIndex(rowOf("a1x"))).toBe(true);
  });

  it("checks every row of a collapsed tree from the header, and a check covers only its own row", () => {
    const { state, actions, rowOf } = make({ checkedRowsLifetime: "until-cleared" });
    act(() => actions.setAllRowsChecked(true));
    expect(readSelectedRows(state()).count).toBe(7);
    expect(allRowsSelectedState(state())).toBe("checked");
    act(() => actions.setRowChecked("a", false));
    expect(readSelectedRows(state()).count).toBe(6);
    expect(allRowsSelectedState(state())).toBe("indeterminate");
    act(() => actions.toggleGroup("a"));
    expect(state().selection.rows.hasIndex(rowOf("a1"))).toBe(true);
    expect(state().selection.rows.hasIndex(rowOf("a"))).toBe(false);
  });

  it("deletes every row after a header check on a collapsed tree", () => {
    const { state, actions } = make({ checkedRowsLifetime: "until-cleared" });
    act(() => actions.setAllRowsChecked(true));
    const targets = rowOperationTargets(state(), null);
    act(() => void actions.deleteRows(targets.rowIds ?? []));
    expect(state().data).toHaveLength(0);
    const keyed = make({ checkedRowsLifetime: "until-cleared" });
    act(() => keyed.actions.setAllRowsChecked(true));
    act(() => void dispatchGridAction({ action: "deleteRows", actions: keyed.actions, storeApi: keyed.store, scrollRef: { current: null }, scrollCellIntoView: () => {}, preventDefault: () => {} }));
    expect(keyed.state().data).toHaveLength(0);
  });

  it("shows no mixed parent and keeps a child checked when its parent is unchecked", () => {
    const { state, actions } = make({ defaultExpanded: EXPANDED, checkedRowsLifetime: "until-cleared" });
    act(() => actions.setRowChecked("a", true));
    expect(readSelectedRows(state())).toMatchObject({ ids: ["a"] });
    act(() => actions.setAllRowsChecked(true));
    act(() => actions.setRowChecked("a", false));
    expect(state().treeChecks?.mixed.length).toBe(0);
    expect(readSelectedRows(state()).count).toBe(6);
  });

  it("drops checks a filter hides without across-filters, and a cell click drops them under until-click", () => {
    const filtered = make({ defaultExpanded: EXPANDED, checkedRowsLifetime: "until-cleared" });
    act(() => filtered.actions.setRowChecked("b1", true));
    act(() => filtered.actions.setFilterState([{ columnId: "name", operator: "equals", value: "Axe" }]));
    act(() => filtered.actions.setFilterState([]));
    expect(readSelectedRows(filtered.state()).count).toBe(0);
    const clicked = make({ checkedRowsLifetime: "until-click" });
    act(() => clicked.actions.setAllRowsChecked(true));
    act(() => clicked.actions.selectCellAt({ col: 0, row: 0 }));
    expect(readSelectedRows(clicked.state()).count).toBe(0);
  });

  it("counts the rows under closed parents in all matching, unpaged and paged", () => {
    const unpaged = make({ checkedRowsLifetime: "across-filters" });
    expect(matchingRowTotal(unpaged.state())).toBe(7);
    act(() => void unpaged.actions.selectAllMatching());
    expect(readSelectedRows(unpaged.state()).count).toBe(7);
    const open = make({ defaultExpanded: EXPANDED });
    expect(matchingRowTotal(open.state())).toBeUndefined();
    const paged = make({ defaultExpanded: EXPANDED, defaultPageSize: 1, checkedRowsLifetime: "across-filters" });
    expect(matchingRowTotal(paged.state())).toBe(7);
    act(() => paged.actions.toggleGroup("a"));
    expect(matchingRowTotal(paged.state())).toBe(7);
  });

  it("builds the tree with a pivot but no groupBy: the pivot needs groupBy", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { state } = make({ defaultPivot: { columnIds: ["n"] } });
    expect(viewShapeOf(state())).not.toBeNull();
  });

  it("counts the rows under closed parents as rows of the result", () => {
    const { state } = make();
    expect(leafViewOf(state())).toHaveLength(7);
    expect(leafCountOf(state())).toBe(7);
  });

  it("refuses reorderRows: the parents own the order", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { state, actions } = make();
    const data = state().data;
    expect(actions.moveRowsAt(0, 2)).toMatchObject({ ok: false });
    expect(state().data).toBe(data);
    expect(warn.mock.calls.some(([message]) => String(message).includes("a row move is a no-op in a tree: getParentId sets the nesting and the order of data sets the order of siblings."))).toBe(true);
  });

  it("deletes exactly the given rows and their children become roots", () => {
    const { state, actions, ids } = make();
    act(() => void actions.deleteRows(["a"]));
    expect(state().data.map((row) => (row as Row).id)).toEqual(["a1", "a2", "a1x", "b", "b1", "c"]);
    expect(ids()).toEqual(["a1", "a2", "b", "c"]);
  });

  it("ignores getParentId while groupBy is set and warns once", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { state, ids } = make({ defaultGroupBy: ["name"] });
    expect(state().groupLayout).not.toBeNull();
    expect(ids()[0]!.startsWith("__group:")).toBe(true);
    expect(warn.mock.calls.filter(([message]) => String(message).includes("the grid ignores getParentId. Pass getParentId for a tree, or groupBy for groups."))).toHaveLength(1);
  });

  it("shows the rows flat with totalRowCount and warns", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { state, ids } = make({ totalRowCount: 7 });
    expect(ids()).toHaveLength(7);
    expect(viewShapeOf(state())).toBeNull();
    expect(warn.mock.calls.some(([message]) => String(message).includes("the grid shows the rows flat. Hold every row in data, or pass getParentId and hasChildren to useDataGridServerRows."))).toBe(true);
  });
});

describe("quick search in a tree", () => {
  it("finds and counts the hits under closed parents, keys every hit by row id, and highlights only the rows in view", () => {
    const { state, actions } = make({ searchMode: "highlight" });
    act(() => actions.setSearchText("e"));
    expect(state().searchMatches).toEqual([
      { row: -1, columnId: "name", rowId: "a1" },
      { row: -1, columnId: "name", rowId: "a1x" },
      { row: 1, columnId: "name", rowId: "b" },
      { row: 2, columnId: "name", rowId: "c" },
    ]);
    expect([...state().searchMatchSet]).toEqual(["1:name", "2:name"]);
    expect([...state().searchMatchRows.keys()]).toEqual([1, 2]);
  });

  it("keeps the index of each hit when reveal opens its parents", () => {
    const onExpandedChange = vi.fn();
    const { state, actions } = make({ onExpandedChange, searchMode: "highlight" });
    act(() => actions.setSearchText("e"));
    act(() => actions.reveal(state().searchMatches[1]!.rowId!));
    expect(onExpandedChange).toHaveBeenCalledTimes(1);
    expect(state().searchMatches).toEqual([
      { row: 1, columnId: "name", rowId: "a1" },
      { row: 2, columnId: "name", rowId: "a1x" },
      { row: 4, columnId: "name", rowId: "b" },
      { row: 5, columnId: "name", rowId: "c" },
    ]);
    expect(state().searchMatchSet.has("2:name")).toBe(true);
  });

  it("finds every hit in view under a filter, which holds the kept parents open", () => {
    const { state, actions } = make({ searchMode: "highlight" });
    act(() => actions.setFilterState([{ columnId: "name", operator: "contains", value: "a" }]));
    act(() => actions.setSearchText("e"));
    expect(state().searchMatches).toEqual([
      { row: 1, columnId: "name", rowId: "a1" },
      { row: 2, columnId: "name", rowId: "a1x" },
      { row: 4, columnId: "name", rowId: "b" },
    ]);
  });

  it("keeps full-view rows on a paged tree and highlights only the rows of the page", () => {
    const { state, actions } = make({ defaultPageSize: 1, searchMode: "highlight" });
    act(() => actions.setSearchText("e"));
    expect(state().searchMatches.map((m) => [m.row, m.rowId])).toEqual([[-1, "a1"], [-1, "a1x"], [1, "b"], [2, "c"]]);
    expect(state().searchMatchSet.size).toBe(0);
    act(() => actions.setPage(2));
    expect([...state().searchMatchSet]).toEqual(["0:name"]);
  });
});

describe("an insert in a tree", () => {
  type Ctx = { anchorRowId: string | null; position: "above" | "below"; parentId: string | null };
  // a3 sits last in data, after rows of other parents, so data order and tree order differ.
  const rows = (): Row[] => [...seed(), { id: "a3", parent: "a", name: "Apricot", n: 4 }, { id: "z", parent: "gone", name: "Orphan", n: 0 }, { id: "s", parent: "s", name: "Self", n: 0 }];
  function insertAt(anchorId: string, position: "above" | "below", props: Partial<InternalSyncProps> = {}) {
    const calls: Ctx[] = [];
    const createRow = (_index: number, ctx: Ctx) => {
      calls.push({ anchorRowId: ctx.anchorRowId, position: ctx.position, parentId: ctx.parentId });
      return { id: "new", parent: ctx.parentId, name: "New", n: 0 };
    };
    const grid = make({ defaultData: rows(), defaultExpanded: EXPANDED, createRow, ...props });
    act(() => grid.actions.selectCellAt({ row: grid.rowOf("a1x"), col: 0 }));
    act(() => void grid.actions.insertRowsAt(grid.rowOf(anchorId), 1, position));
    const activeRowId = rowIdAtViewRow(grid.state(), grid.state().activeCell!.row);
    return { ...grid, calls, activeRowId };
  }

  it("passes the anchor row, the position, and the parent the anchor shows under (null at the top) to createRow", () => {
    expect(insertAt("a2", "below").calls).toEqual([{ anchorRowId: "a2", position: "below", parentId: "a" }]);
    expect(insertAt("b", "above").calls).toEqual([{ anchorRowId: "b", position: "above", parentId: null }]);
    expect(insertAt("c", "above").calls[0]!.parentId).toBeNull();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(insertAt("z", "above").calls[0]!.parentId).toBeNull();
    expect(insertAt("s", "below").calls[0]!.parentId).toBeNull();
  });

  it.each([
    ["a1", "above", ["a", "new", "a1", "a1x", "a2", "a3", "b"]],
    ["a1", "below", ["a", "a1", "a1x", "new", "a2", "a3", "b"]],
    ["a2", "above", ["a", "a1", "a1x", "new", "a2", "a3", "b"]],
    ["a2", "below", ["a", "a1", "a1x", "a2", "new", "a3", "b"]],
    ["a3", "above", ["a", "a1", "a1x", "a2", "new", "a3", "b"]],
    ["a3", "below", ["a", "a1", "a1x", "a2", "a3", "new", "b"]],
  ] as const)("inserts next to %s (%s) in its sibling list and keeps the active cell on its row", (anchorId, position, view) => {
    const grid = insertAt(anchorId, position);
    expect(grid.ids().slice(0, 7)).toEqual(view);
    expect(grid.activeRowId).toBe("a1x");
  });

  it.each(["above", "below"] as const)("places a row inserted %s an open parent as its first child when createRow returns the anchor as the parent", (position) => {
    const grid = make({ defaultData: rows(), defaultExpanded: EXPANDED, createRow: (_index: number, ctx: Ctx) => ({ id: "new", parent: ctx.anchorRowId, name: "New", n: 0 }) });
    act(() => void grid.actions.insertRowsAt(grid.rowOf("a1"), 1, position));
    expect(grid.ids().slice(0, 5)).toEqual(["a", "a1", "new", "a1x", "a2"]);
  });

  it("keeps the active cell on its row after a duplicate of an open parent", () => {
    const grid = make({ defaultData: rows(), defaultExpanded: EXPANDED, duplicateRow: (row: Row) => ({ ...row, id: `${row.id}-copy` }) } as Partial<InternalSyncProps>);
    act(() => grid.actions.selectCellAt({ row: grid.rowOf("a1x"), col: 0 }));
    act(() => void grid.actions.duplicateRows(["a1"]));
    expect(grid.ids().slice(0, 5)).toEqual(["a", "a1", "a1x", "a1-copy", "a2"]);
    expect(rowIdAtViewRow(grid.state(), grid.state().activeCell!.row)).toBe("a1x");
  });

  it.each([
    ["above", ["a", "new", "a1", "a2", "a3", "b"]],
    ["below", ["a", "a1", "new", "a2", "a3", "b"]],
  ] as const)("inserts %s a closed parent next to it", (position, view) => {
    const grid = make({ defaultData: rows(), defaultExpanded: { mode: "expanded", ids: ["a1"] }, createRow: (_index: number, ctx: Ctx) => ({ id: "new", parent: ctx.parentId, name: "New", n: 0 }) });
    act(() => void grid.actions.insertRowsAt(grid.rowOf("a1"), 1, position));
    expect(grid.ids().slice(0, 6)).toEqual(view);
  });
});

describe("a parent id that a write changes", () => {
  type Parented = Row & { parentId: string | null };
  const parentColumns: ColumnDef<Parented, unknown>[] = [
    { id: "name", header: "Name", accessorKey: "name", type: "text" },
    { id: "parentId", header: "Parent", accessorKey: "parentId" },
  ];
  const parented = () => seed().map((row) => ({ ...row, parentId: row.parent }));
  const makeParented = () => {
    const store = createDataGridStore({ defaultData: parented(), columns: parentColumns, getRowId: (row: Parented) => row.id, tree: treeData, getParentId: (row: Parented) => row.parentId, defaultExpanded: EXPANDED } as unknown as InternalSyncProps);
    const ids = () => store.getState().viewIndex.map((_, row) => rowIdAtViewRow(store.getState(), row));
    return { state: () => store.getState(), ids };
  };

  it("keeps the own check of a row that moves under an unchecked parent", () => {
    const { state } = makeParented();
    act(() => state().actions.setAllRowsChecked(true));
    act(() => state().actions.setRowChecked("a", false));
    act(() => void state().actions.updateCells([{ rowId: "b1", columnId: "parentId", value: "a" }], { source: "stream", reorder: "immediate" }));
    expect(state().treeChecks?.checkedIds).toContain("b1");
    expect(state().treeChecks?.checkedIds).not.toContain("a");
  });

  it("rebuilds the tree on an immediate stream patch", () => {
    const { state, ids } = makeParented();
    act(() => void state().actions.updateCells([{ rowId: "c", columnId: "parentId", value: "b" }], { source: "stream", reorder: "immediate" }));
    expect(ids()).toEqual(["a", "a1", "a1x", "a2", "b", "b1", "c"]);
    expect(viewPositionAt(state(), 6)).toEqual({ level: 2, posInSet: 2, setSize: 2 });
  });

  it("leaves the view stale on a default stream patch and moves the row on reconcileView", () => {
    const { state, ids } = makeParented();
    act(() => void state().actions.updateCells([{ rowId: "b1", columnId: "parentId", value: null }], { source: "stream" }));
    expect(state().viewStale).toBe(true);
    expect(ids()).toEqual(["a", "a1", "a1x", "a2", "b", "b1", "c"]);
    act(() => state().actions.reconcileView());
    expect(viewPositionAt(state(), ids().indexOf("b1"))).toEqual({ level: 1, posInSet: 3, setSize: 4 });
  });

  it("leaves the view stale after an edit of the parent id, and not after an edit of another column", () => {
    const { state } = makeParented();
    act(() => state().actions.commitCellValue({ rowId: "a2", columnId: "name" }, "Apricot"));
    expect(state().viewStale).toBe(false);
    act(() => state().actions.commitCellValue({ rowId: "a2", columnId: "parentId" }, "b"));
    expect(state().viewStale).toBe(true);
  });
});

describe("a getParentId that throws", () => {
  const throwsFor = (bad: string) => (row: Row) => {
    if (row.id === bad) throw new Error("parent boom");
    return row.parent;
  };

  it("renders the row as a root on create, sync, and write, and reports the first throw of the grid", async () => {
    const reportError = vi.fn();
    vi.stubGlobal("reportError", reportError);
    const base = { defaultData: seed(), columns, getRowId: (row: Row) => row.id, defaultExpanded: EXPANDED } as unknown as InternalSyncProps;
    const store = createDataGridStore({ ...base, tree: treeData, getParentId: throwsFor("a2") } as unknown as InternalSyncProps);
    const ids = () => store.getState().viewIndex.map((_, row) => rowIdAtViewRow(store.getState(), row));
    expect(ids()).toEqual(["a", "a1", "a1x", "a2", "b", "b1", "c"]);
    expect(viewPositionAt(store.getState(), 3)?.level).toBe(1);
    act(() => getInternalActions(store)._syncProps({ ...base, tree: treeData, getParentId: throwsFor("b1") } as unknown as InternalSyncProps));
    act(() => store.getState().actions.commitCellValue({ rowId: "b1", columnId: "name" }, "Blueberry"));
    expect(viewPositionAt(store.getState(), ids().indexOf("b1"))?.level).toBe(1);
    await Promise.resolve();
    expect(reportError).toHaveBeenCalledOnce();
    expect(String(reportError.mock.calls[0]![0])).toContain("parent boom");
    vi.unstubAllGlobals();
  });
});

describe("a duplicate row id in a tree", () => {
  it("files the children under the first row of that id and warns once with the fix", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const data: Row[] = [
      { id: "a", parent: null, name: "First", n: 1 },
      { id: "a", parent: null, name: "Second", n: 2 },
      { id: "c", parent: "a", name: "Child", n: 3 },
    ];
    const store = createDataGridStore({ defaultData: data, columns, getRowId: (row: Row) => row.id, tree: treeData, getParentId, defaultExpanded: EXPANDED } as unknown as InternalSyncProps);
    const s = store.getState();
    expect(s.viewIndex.map((_, row) => `${(s.data[s.viewIndex[row]!] as Row).name}:${viewPositionAt(s, row)?.level}`)).toEqual(["First:1", "Child:2", "Second:1"]);
    act(() => store.getState().actions.setSortState([{ columnId: "n", direction: "desc" }]));
    const duplicate = warn.mock.calls.filter(([message]) => String(message).includes("getRowId returned one id for more than one row of the tree"));
    expect(duplicate).toHaveLength(1);
    expect(String(duplicate[0]![0])).toContain("so the children of that id show under the first of those rows. Return a unique id for every row.");
  });
});

describe("an id swap of a tree parent", () => {
  const family = (): Row[] => [
    { id: "p", parent: null, name: "P", n: 1 },
    { id: "c", parent: "p", name: "C", n: 2 },
    { id: "q", parent: null, name: "Q", n: 3 },
  ];
  const makeFamily = (props: Partial<InternalSyncProps> = {}) => {
    const base = { defaultData: family(), columns, getRowId: (row: Row) => row.id, tree: treeData, getParentId, defaultExpanded: { mode: "collapsed", ids: ["p"] }, ...props } as unknown as InternalSyncProps;
    const store = createDataGridStore(base);
    const shape = (s = store.getState()) => s.viewIndex.map((_, row) => `${rowIdAtViewRow(s, row)}:${viewPositionAt(s, row)?.level}`);
    const fresh = () => shape(createDataGridStore({ ...base, defaultData: store.getState().data, defaultExpanded: store.getState().expanded }).getState());
    return { store, state: () => store.getState(), shape, fresh, sync: (next: Partial<InternalSyncProps>) => getInternalActions(store)._syncProps({ ...base, ...next }) };
  };

  it("carries the open id to the new id without an emit and drops the child that names the old id", async () => {
    const onExpandedChange = vi.fn();
    const { state, shape, fresh } = makeFamily({ onExpandedChange });
    act(() => state().actions.replaceRowId("p", { id: "px", parent: null, name: "P", n: 1 }));
    expect(state().expanded).toEqual({ mode: "collapsed", ids: ["px"] });
    expect(shape()).toEqual(fresh());
    expect(shape()).toEqual(["px:1", "c:1", "q:1"]);
    await Promise.resolve();
    expect(onExpandedChange).not.toHaveBeenCalled();
  });

  it("keeps the children of a parent swapped with them open under the new id, also after a sort", () => {
    const { state, shape, fresh } = makeFamily();
    act(() => state().actions.replaceRowIds([{ oldId: "p", row: { id: "px", parent: null, name: "P", n: 1 } }, { oldId: "c", row: { id: "c", parent: "px", name: "C", n: 2 } }]));
    expect(shape()).toEqual(["px:1", "c:2", "q:1"]);
    expect(shape()).toEqual(fresh());
    act(() => state().actions.setSortState([{ columnId: "name", direction: "desc" }]));
    expect(shape()).toEqual(["q:1", "px:1", "c:2"]);
  });

  it("adopts a row that already names the new id", () => {
    const { state, shape } = makeFamily({ defaultData: [{ id: "p", parent: null, name: "P", n: 1 }, { id: "c", parent: "px", name: "C", n: 2 }], defaultExpanded: EXPANDED });
    expect(shape()).toEqual(["p:1", "c:1"]);
    act(() => state().actions.replaceRowId("p", { id: "px", parent: null, name: "P", n: 1 }));
    expect(shape()).toEqual(["px:1", "c:2"]);
  });

  it("keeps the renamed open id through a sync with the same controlled expanded", () => {
    const expanded: ExpandedState = { mode: "collapsed", ids: ["p"] };
    const { state, shape, sync } = makeFamily({ expanded, defaultExpanded: undefined });
    act(() => state().actions.replaceRowIds([{ oldId: "p", row: { id: "px", parent: null, name: "P", n: 1 } }, { oldId: "c", row: { id: "c", parent: "px", name: "C", n: 2 } }]));
    act(() => sync({ expanded, defaultExpanded: undefined, defaultData: state().data }));
    expect(shape()).toEqual(["px:1", "c:2", "q:1"]);
  });
});

describe("a value write that renames a tree row", () => {
  const idColumns: ColumnDef<Row, unknown>[] = [{ id: "id", header: "Id", accessorKey: "id", type: "text" }, ...columns];
  const make = () => {
    const base = {
      defaultData: [{ id: "p", parent: null, name: "P", n: 1 }, { id: "c", parent: "px", name: "C", n: 2 }, { id: "q", parent: null, name: "Q", n: 3 }],
      columns: idColumns,
      getRowId: (row: Row) => row.id,
      tree: treeData,
      getParentId,
      defaultExpanded: { mode: "collapsed", ids: ["p"] },
    } as unknown as InternalSyncProps;
    const store = createDataGridStore(base);
    store.setState({ cellErrors: new Map([[cellErrorKey("p", "name"), "bad"]]) });
    const shape = (s = store.getState()) => s.viewIndex.map((_, row) => `${rowIdAtViewRow(s, row)}:${viewPositionAt(s, row)?.level}`);
    return { state: () => store.getState(), shape };
  };
  const pRow: Row = { id: "p", parent: null, name: "P", n: 1 };
  const renames: [string, (s: DataGridStoreState) => void][] = [
    ["a direct cell write", (s) => s.actions.commitCellValue({ rowId: "p", columnId: "id" }, "px")],
    ["an editor commit", (s) => {
      s.actions.startEditing({ rowId: "p", columnId: "id" });
      s.actions.commitEditing("px");
    }],
    ["a paste", (s) => s.actions.applyCellUpdates([{ viewRowIndex: 0, columnId: "id", value: "px" }], { source: "paste", rejected: [] })],
    ["an updateCells patch", (s) => s.actions.updateCells([{ rowId: "p", columnId: "id", value: "px" }], { source: "edit" })],
    ["a commitChange", (s) => s.actions.commitChange({ source: "history", ops: [{ type: "update", rowId: "p", row: { ...pRow, id: "px" }, prev: pRow, cells: [{ columnId: "id", value: "px", prev: "p" }] }] })],
  ];

  it.each(renames)("moves the open id and the cell errors to the new id and adopts its children after %s", (_, rename) => {
    const { state, shape } = make();
    act(() => rename(state()));
    expect(state().expanded).toEqual({ mode: "collapsed", ids: ["px"] });
    expect(state().cellErrors.get(cellErrorKey("px", "name"))).toBe("bad");
    expect(state().cellErrors.has(cellErrorKey("p", "name"))).toBe(false);
    expect(shape()).toEqual(["px:1", "c:2", "q:1"]);
    act(() => state().actions.toggleGroup("px"));
    expect(shape()).toEqual(["px:1", "q:1"]);
  });

  it("moves the open id and the cell errors after a commitChange that also inserts a row", () => {
    const { state, shape } = make();
    act(() => state().actions.commitChange({ source: "app", ops: [
      { type: "insert", rowId: "n", row: { id: "n", parent: null, name: "N", n: 4 }, index: 3 },
      { type: "update", rowId: "p", row: { ...pRow, id: "px" }, prev: pRow, cells: [{ columnId: "id", value: "px", prev: "p" }] },
    ] }));
    expect(state().expanded).toEqual({ mode: "collapsed", ids: ["px"] });
    expect(state().cellErrors.get(cellErrorKey("px", "name"))).toBe("bad");
    expect(shape()).toEqual(["px:1", "c:2", "q:1", "n:1"]);
  });
});

describe("a controlled tree", () => {
  type Controlled = { expanded?: ExpandedState; getParentId?: (row: Row) => string | null };

  function mount(initial: Controlled, onExpandedChange?: (next: ExpandedState) => void) {
    let store!: StoreApi<DataGridStoreState>;
    const data = seed();
    const Probe = () => {
      store = useDataGridRawStore();
      return null;
    };
    const tree = (props: Controlled) => (
      <DataGridProvider enableRowDelete data={data} columns={columns} getRowId={(row: Row) => row.id} tree={treeData} getParentId={(row: Row) => row.parent} {...props} onExpandedChange={onExpandedChange}>
        <Probe />
      </DataGridProvider>
    );
    const view = render(tree(initial));
    const ids = () => store.getState().viewIndex.map((_, row) => rowIdAtViewRow(store.getState(), row));
    return { store: () => store.getState(), ids, rerender: (next: Controlled) => act(() => view.rerender(tree(next))) };
  }

  it("keeps the view across renders with an inline getParentId", () => {
    const { store, rerender } = mount({ expanded: COLLAPSED });
    const view = store().viewIndex;
    rerender({ expanded: COLLAPSED });
    rerender({ expanded: { mode: "collapsed", ids: [] } });
    expect(store().viewIndex).toBe(view);
  });

  it("applies a gesture at once and takes the echo as no change", () => {
    const emitted: ExpandedState[] = [];
    const { store, ids, rerender } = mount({ expanded: COLLAPSED }, (next) => emitted.push(next));
    act(() => store().actions.toggleGroup("a"));
    expect(ids()).toEqual(["a", "a1", "a2", "b", "c"]);
    const view = store().viewIndex;
    rerender({ expanded: emitted[0]! });
    expect(store().viewIndex).toBe(view);
    expect(emitted).toHaveLength(1);
  });

  it("drops the tree shape when getParentId goes away, also for rows already in parent-first order", () => {
    let store!: StoreApi<DataGridStoreState>;
    const ordered: Row[] = [
      { id: "p", parent: null, name: "P", n: 1 },
      { id: "q", parent: "p", name: "Q", n: 2 },
      { id: "r", parent: null, name: "R", n: 3 },
    ];
    const Probe = () => {
      store = useDataGridRawStore();
      return null;
    };
    const tree = (props: Record<string, unknown>) => (
      <DataGridProvider enableRowDelete data={ordered} columns={columns} getRowId={(row: Row) => row.id} expanded={EXPANDED} {...props}>
        <Probe />
      </DataGridProvider>
    );
    const view = render(tree({ tree: treeData, getParentId }));
    expect(viewShapeOf(store.getState())).not.toBeNull();
    act(() => view.rerender(tree({})));
    expect(viewShapeOf(store.getState())).toBeNull();
    act(() => view.rerender(tree({ tree: treeData, getParentId })));
    expect(viewShapeOf(store.getState())).not.toBeNull();
    act(() => view.rerender(tree({ tree: treeData, getParentId, totalRowCount: 3 })));
    expect(viewShapeOf(store.getState())).toBeNull();
  });

  it("applies a foreign expanded value and a new getParentId", () => {
    const { ids, rerender } = mount({ expanded: COLLAPSED });
    rerender({ expanded: { mode: "collapsed", ids: ["b"] } });
    expect(ids()).toEqual(["a", "b", "b1", "c"]);
    rerender({ expanded: { mode: "collapsed", ids: ["b"] }, getParentId: () => null });
    expect(ids()).toHaveLength(7);
  });
});

describe("keys in a tree", () => {
  let state: () => DataGridStoreState = () => {
    throw new Error("not mounted");
  };
  function Probe(): null {
    const api = useDataGridRawStore();
    state = () => api.getState();
    return null;
  }

  beforeAll(() => {
    Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 360 });
    Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 800 });
  });

  function mount(props: Record<string, unknown> = {}) {
    render(
      <DataGridProvider enableRowDelete columns={columns} defaultData={seed()} getRowId={(row: Row) => row.id} tree={treeData} getParentId={getParentId} {...props}>
        <Probe />
        <DataGridRoot aria-label="Fruit">
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>,
    );
    act(() => state().actions.selectCellAt({ col: 0, row: 0 }));
    return screen.getByRole("treegrid");
  }
  const press = (grid: HTMLElement, key: string) => fireEvent.keyDown(grid, { key });
  const ids = () => state().viewIndex.map((_, row) => rowIdAtViewRow(state(), row));

  it("describes the rows through ARIA", () => {
    mount({ defaultExpanded: EXPANDED });
    const rows = [...document.querySelectorAll('[role="row"][data-grid-row-index]')];
    expect(rows.map((row) => [row.getAttribute("aria-level"), row.getAttribute("aria-posinset"), row.getAttribute("aria-setsize")])).toEqual([
      ["1", "1", "3"],
      ["2", "1", "2"],
      ["3", "1", "1"],
      ["2", "2", "2"],
      ["1", "2", "3"],
      ["2", "1", "1"],
      ["1", "3", "3"],
    ]);
  });

  it("opens with ArrowRight, moves to the parent and closes with ArrowLeft in the tree column", () => {
    const grid = mount();
    press(grid, "ArrowRight");
    expect(ids()).toEqual(["a", "a1", "a2", "b", "c"]);
    expect(state().activeCell).toEqual({ col: 0, row: 0 });
    press(grid, "ArrowRight");
    expect(state().activeCell).toEqual({ col: 1, row: 0 });
    press(grid, "ArrowLeft");
    act(() => state().actions.selectCellAt({ col: 0, row: 2 }));
    press(grid, "ArrowLeft");
    expect(state().activeCell).toEqual({ col: 0, row: 0 });
    press(grid, "ArrowLeft");
    expect(ids()).toEqual(["a", "b", "c"]);
    press(grid, "ArrowLeft");
    expect(state().activeCell).toEqual({ col: 0, row: 0 });
  });

  it("moves to the parent under a filter instead of closing a parent the filter holds open", () => {
    const onExpandedChange = vi.fn();
    const grid = mount({ onExpandedChange });
    act(() => state().actions.setFilterState([{ columnId: "name", operator: "equals", value: "Axe" }]));
    expect(ids()).toEqual(["a", "a1", "a1x"]);
    act(() => state().actions.selectCellAt({ col: 0, row: 1 }));
    press(grid, "ArrowLeft");
    expect(state().activeCell).toEqual({ col: 0, row: 0 });
    press(grid, "ArrowLeft");
    expect(state().activeCell).toEqual({ col: 0, row: 0 });
    expect(ids()).toEqual(["a", "a1", "a1x"]);
    expect(state().expanded).toEqual(COLLAPSED);
    expect(onExpandedChange).not.toHaveBeenCalled();
  });

  it("acts on the column that treeToggleColumn names and leaves Enter to the cell", () => {
    const grid = mount({ treeToggleColumn: "n" });
    press(grid, "ArrowRight");
    expect(ids()).toEqual(["a", "b", "c"]);
    expect(state().activeCell).toEqual({ col: 1, row: 0 });
    press(grid, "ArrowRight");
    expect(ids()).toEqual(["a", "a1", "a2", "b", "c"]);
    press(grid, "Enter");
    expect(ids()).toEqual(["a", "a1", "a2", "b", "c"]);
  });

  it("opens and closes a parent with Enter and Space in a read-only tree, and leaves a leaf alone", () => {
    const grid = mount({ readOnly: true });
    press(grid, "Enter");
    expect(ids()).toEqual(["a", "a1", "a2", "b", "c"]);
    press(grid, " ");
    expect(ids()).toEqual(["a", "b", "c"]);
    press(grid, " ");
    expect(ids()).toEqual(["a", "a1", "a2", "b", "c"]);
    press(grid, "Enter");
    expect(ids()).toEqual(["a", "b", "c"]);
    act(() => state().actions.selectCellAt({ col: 0, row: 2 }));
    press(grid, "Enter");
    expect(ids()).toEqual(["a", "b", "c"]);
  });

  it("toggles on Enter when only the tree column is read-only", () => {
    const grid = mount({ columns: [{ ...columns[0]!, readOnly: true }, columns[1]!] });
    press(grid, "Enter");
    expect(ids()).toEqual(["a", "a1", "a2", "b", "c"]);
  });

  it("edits an editable tree cell on Enter", () => {
    const grid = mount();
    press(grid, "Enter");
    expect(ids()).toEqual(["a", "b", "c"]);
    expect(state().editing).not.toBeNull();
  });

  it("keeps Enter for the cell action of a tree cell whose type activates", () => {
    const grid = mount({ columns: [{ ...columns[0]!, type: "checkbox" }, columns[1]!] });
    press(grid, "Enter");
    expect(ids()).toEqual(["a", "b", "c"]);
  });
});
