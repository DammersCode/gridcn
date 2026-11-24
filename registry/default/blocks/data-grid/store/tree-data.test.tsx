import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { StoreApi } from "zustand/vanilla";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { DataGridBody, DataGridHeader, DataGridRoot, type ColumnDef } from "../data-grid";
import type { ExpandedState } from "../group-types";
import { createDataGridStore } from "./create-store";
import { DataGridProvider } from ".";
import { useDataGridStoreApi } from "./provider";
import { getInternalActions } from "./internal-actions";
import { fullViewOf } from "./compute";
import { COLLAPSED, EXPANDED } from "./group-state";
import { leafCountOf, leafViewOf } from "./group-readers";
import { matchingRowTotal } from "./matching-total";
import { readSelectedRows } from "./selected-rows";
import { viewPositionAt, viewShapeOf } from "./view-shape";
import { pageUnitsOf } from "./view-paging";
import { rowIdAtViewRow } from "./view-rows";
import type { DataGridStoreState, InternalSyncProps } from "./types";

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
  const store = createDataGridStore({ defaultData: seed(), columns, getRowId: (row: Row) => row.id, getParentId, ...props } as unknown as InternalSyncProps);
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
    const { state, actions, ids } = make({ defaultExpanded: EXPANDED, defaultPageSize: 1 } as Partial<InternalSyncProps>);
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
    act(() => actions.setFilters([{ columnId: "name", operator: "equals", value: "Axe" }]));
    expect(ids()).toEqual(["a", "a1", "a1x"]);
    expect(state().expanded).toEqual(COLLAPSED);
    expect(leafCountOf(state())).toBe(3);
    act(() => actions.setFilters([]));
    expect(ids()).toEqual(["a", "b", "c"]);
  });

  it("sorts each sibling list and keeps the hierarchy", () => {
    const { actions, ids } = make({ defaultExpanded: EXPANDED });
    act(() => actions.setSorts([{ columnId: "n", direction: "asc" }]));
    expect(ids()).toEqual(["b", "b1", "c", "a", "a2", "a1", "a1x"]);
  });

  it('keeps the data order of siblings under sortMode="server"', () => {
    const { actions, ids } = make({ defaultExpanded: EXPANDED, sortMode: "server" });
    act(() => actions.setSorts([{ columnId: "n", direction: "asc" }]));
    expect(ids()).toEqual(["a", "a1", "a1x", "a2", "b", "b1", "c"]);
  });

  it('keeps every row under filterMode="server" and opens the parents while a filter is set', () => {
    const { actions, ids } = make({ filterMode: "server" });
    act(() => actions.setFilters([{ columnId: "name", operator: "equals", value: "Axe" }]));
    expect(ids()).toEqual(["a", "a1", "a1x", "a2", "b", "b1", "c"]);
    act(() => actions.setFilters([]));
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

  it("drops a checked row from the row channel when a collapse hides it", () => {
    const { state, actions, rowOf } = make({ defaultExpanded: EXPANDED });
    act(() => actions.setRowChecked("a1x", true));
    expect(state().selection.rows.hasIndex(rowOf("a1x"))).toBe(true);
    act(() => actions.toggleGroup("a1"));
    expect(state().selection.rows.length).toBe(0);
  });

  it("counts the rows under closed parents in all matching, unpaged and paged", () => {
    const unpaged = make({ checkedRowsLifetime: "across-filters" });
    expect(matchingRowTotal(unpaged.state())).toBe(7);
    act(() => void unpaged.actions.selectAllMatching());
    expect(unpaged.state().allMatching).toBe(true);
    expect(readSelectedRows(unpaged.state()).count).toBe(7);
    const open = make({ defaultExpanded: EXPANDED });
    expect(matchingRowTotal(open.state())).toBeUndefined();
    const paged = make({ defaultExpanded: EXPANDED, defaultPageSize: 1, checkedRowsLifetime: "across-filters" } as Partial<InternalSyncProps>);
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
    expect(actions.reorderRows(0, 2)).toBe(false);
    expect(state().data).toBe(data);
    expect(warn.mock.calls.some(([message]) => String(message).includes("reorderRows is a no-op in a tree: getParentId orders the rows by parent. To move a row, change its parent field."))).toBe(true);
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
  it("finds and counts the hits under closed parents, keys them by row id, and highlights only the rows in view", () => {
    const { state, actions } = make();
    act(() => actions.setSearch("e"));
    expect(state().searchMatches).toEqual([
      { row: -1, columnId: "name", rowId: "a1" },
      { row: -1, columnId: "name", rowId: "a1x" },
      { row: 1, columnId: "name" },
      { row: 2, columnId: "name" },
    ]);
    expect([...state().searchMatchSet]).toEqual(["1:name", "2:name"]);
    expect([...state().searchMatchRows.keys()]).toEqual([1, 2]);
  });

  it("keeps the index of each hit when reveal opens its parents", () => {
    const onExpandedChange = vi.fn();
    const { state, actions } = make({ onExpandedChange });
    act(() => actions.setSearch("e"));
    act(() => actions.reveal(state().searchMatches[1]!.rowId!));
    expect(onExpandedChange).toHaveBeenCalledTimes(1);
    expect(state().searchMatches).toEqual([
      { row: 1, columnId: "name" },
      { row: 2, columnId: "name" },
      { row: 4, columnId: "name" },
      { row: 5, columnId: "name" },
    ]);
    expect(state().searchMatchSet.has("2:name")).toBe(true);
  });

  it("finds every hit in view under a filter, which holds the kept parents open", () => {
    const { state, actions } = make();
    act(() => actions.setFilters([{ columnId: "name", operator: "contains", value: "a" }]));
    act(() => actions.setSearch("e"));
    expect(state().searchMatches).toEqual([
      { row: 1, columnId: "name" },
      { row: 2, columnId: "name" },
      { row: 4, columnId: "name" },
    ]);
  });

  it("keeps full-view rows on a paged tree and highlights only the rows of the page", () => {
    const { state, actions } = make({ defaultPageSize: 1 } as Partial<InternalSyncProps>);
    act(() => actions.setSearch("e"));
    expect(state().searchMatches.map((m) => m.rowId ?? m.row)).toEqual(["a1", "a1x", 1, 2]);
    expect(state().searchMatchSet.size).toBe(0);
    act(() => actions.setPage(2));
    expect([...state().searchMatchSet]).toEqual(["0:name"]);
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
    const store = createDataGridStore({ defaultData: parented(), columns: parentColumns, getRowId: (row: Parented) => row.id, getParentId: (row: Parented) => row.parentId, defaultExpanded: EXPANDED } as unknown as InternalSyncProps);
    const ids = () => store.getState().viewIndex.map((_, row) => rowIdAtViewRow(store.getState(), row));
    return { state: () => store.getState(), ids };
  };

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

  it("renders the row as a root on create, sync, and write, and warns once with the fix", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const base = { defaultData: seed(), columns, getRowId: (row: Row) => row.id, defaultExpanded: EXPANDED } as unknown as InternalSyncProps;
    const store = createDataGridStore({ ...base, getParentId: throwsFor("a2") } as InternalSyncProps);
    const ids = () => store.getState().viewIndex.map((_, row) => rowIdAtViewRow(store.getState(), row));
    expect(ids()).toEqual(["a", "a1", "a1x", "a2", "b", "b1", "c"]);
    expect(viewPositionAt(store.getState(), 3)?.level).toBe(1);
    act(() => getInternalActions(store)._syncProps({ ...base, getParentId: throwsFor("b1") } as InternalSyncProps));
    act(() => store.getState().actions.commitCellValue({ rowId: "b1", columnId: "name" }, "Blueberry"));
    expect(viewPositionAt(store.getState(), ids().indexOf("b1"))?.level).toBe(1);
    const thrown = warn.mock.calls.filter(([message]) => String(message).includes("getParentId threw"));
    expect(thrown).toHaveLength(1);
    expect(String(thrown[0]![0])).toContain("getParentId threw for data row 2, so the row renders as a root. Catch the error inside getParentId and return null for a root row: Error: parent boom");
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
    const store = createDataGridStore({ defaultData: data, columns, getRowId: (row: Row) => row.id, getParentId, defaultExpanded: EXPANDED } as unknown as InternalSyncProps);
    const s = store.getState();
    expect(s.viewIndex.map((_, row) => `${(s.data[s.viewIndex[row]!] as Row).name}:${viewPositionAt(s, row)?.level}`)).toEqual(["First:1", "Child:2", "Second:1"]);
    act(() => store.getState().actions.setSorts([{ columnId: "n", direction: "desc" }]));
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
    const base = { defaultData: family(), columns, getRowId: (row: Row) => row.id, getParentId, defaultExpanded: { mode: "collapsed", ids: ["p"] }, ...props } as unknown as InternalSyncProps;
    const store = createDataGridStore(base);
    const shape = (s = store.getState()) => s.viewIndex.map((_, row) => `${rowIdAtViewRow(s, row)}:${viewPositionAt(s, row)?.level}`);
    const fresh = () => shape(createDataGridStore({ ...base, defaultData: store.getState().data, defaultExpanded: store.getState().expanded } as InternalSyncProps).getState());
    return { store, state: () => store.getState(), shape, fresh, sync: (next: Partial<InternalSyncProps>) => getInternalActions(store)._syncProps({ ...base, ...next } as InternalSyncProps) };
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
    act(() => state().actions.setSorts([{ columnId: "name", direction: "desc" }]));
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
    act(() => sync({ expanded, defaultExpanded: undefined, defaultData: state().data as Row[] }));
    expect(shape()).toEqual(["px:1", "c:2", "q:1"]);
  });
});

describe("a controlled tree", () => {
  type Controlled = { expanded?: ExpandedState; getParentId?: (row: Row) => string | null };

  function mount(initial: Controlled, onExpandedChange?: (next: ExpandedState) => void) {
    let store!: StoreApi<DataGridStoreState>;
    const data = seed();
    const Probe = () => {
      store = useDataGridStoreApi();
      return null;
    };
    const tree = (props: Controlled) => (
      <DataGridProvider data={data} columns={columns} getRowId={(row: Row) => row.id} getParentId={(row: Row) => row.parent} {...props} onExpandedChange={onExpandedChange}>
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
      store = useDataGridStoreApi();
      return null;
    };
    const tree = (props: Record<string, unknown>) => (
      <DataGridProvider data={ordered} columns={columns} getRowId={(row: Row) => row.id} expanded={EXPANDED} {...props}>
        <Probe />
      </DataGridProvider>
    );
    const view = render(tree({ getParentId }));
    expect(viewShapeOf(store.getState())).not.toBeNull();
    act(() => view.rerender(tree({})));
    expect(viewShapeOf(store.getState())).toBeNull();
    act(() => view.rerender(tree({ getParentId })));
    expect(viewShapeOf(store.getState())).not.toBeNull();
    act(() => view.rerender(tree({ getParentId, totalRowCount: 3 })));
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
    const api = useDataGridStoreApi();
    state = () => api.getState();
    return null;
  }

  beforeAll(() => {
    Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 360 });
    Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 800 });
  });

  function mount(props: Record<string, unknown> = {}) {
    render(
      <DataGridProvider columns={columns} defaultData={seed()} getRowId={(row: Row) => row.id} getParentId={getParentId} {...props}>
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
    act(() => state().actions.setFilters([{ columnId: "name", operator: "equals", value: "Axe" }]));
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

  it("acts on the column that treeColumn names and leaves Enter to the cell", () => {
    const grid = mount({ treeColumn: "n" });
    press(grid, "ArrowRight");
    expect(ids()).toEqual(["a", "b", "c"]);
    expect(state().activeCell).toEqual({ col: 1, row: 0 });
    press(grid, "ArrowRight");
    expect(ids()).toEqual(["a", "a1", "a2", "b", "c"]);
    press(grid, "Enter");
    expect(ids()).toEqual(["a", "a1", "a2", "b", "c"]);
  });
});
