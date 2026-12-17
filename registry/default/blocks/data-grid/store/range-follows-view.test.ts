import { describe, expect, it, vi } from "vitest";
import type { ColumnDef, DataChange } from "../types";
import { createDataGridStore } from "./create-store";
import { getInternalActions } from "./internal-actions";
import type { InternalSyncProps } from "./types";

type Row = { id: string; name: string; note: string };

const columns: readonly ColumnDef<Row, unknown>[] = [
  { id: "id", header: "ID", accessorKey: "id", type: "text" },
  { id: "name", header: "Name", accessorKey: "name", type: "text" },
  { id: "note", header: "Note", accessorKey: "note", type: "text" },
];

const makeRows = (count: number): Row[] =>
  Array.from({ length: count }, (_, i) => ({ id: `row-${i}`, name: `Name ${i}`, note: `Note ${i}` }));

describe("a foreign data swap with a single-cell range (100k rows)", () => {
  it("compares row ids over the range's rows only", () => {
    const getRowId = vi.fn((row: Row) => row.id);
    const store = createDataGridStore({ data: makeRows(100_000), columns, getRowId } as InternalSyncProps);
    store.getState().actions.selectCellAt({ row: 5, col: 1 });
    const swapped = makeRows(100_000);
    getRowId.mockClear();

    getInternalActions(store)._syncProps({ data: swapped, columns, getRowId } as InternalSyncProps);

    expect(getRowId.mock.calls.length).toBeLessThan(100);
    expect(store.getState().selection.current).not.toBeNull();
  });
});

describe("a range after the visible columns change", () => {
  it("does not clear a different column when a column left of it is hidden", () => {
    const onDataChange = vi.fn<(next: readonly unknown[], change: DataChange<unknown>) => void>();
    const store = createDataGridStore({ data: makeRows(3), columns, getRowId: (row: Row) => row.id, onDataChange } as InternalSyncProps);
    store.getState().actions.selectCellAt({ row: 0, col: 1 });

    store.getState().actions.setColumnHidden("id", true);
    store.getState().actions.deleteSelection();

    const notes = (store.getState().data as readonly Row[]).map((row) => row.note);
    expect(notes).toEqual(["Note 0", "Note 1", "Note 2"]);
  });
});

describe("the active cell after a view rebuild", () => {
  const makeStore = (overrides: Partial<InternalSyncProps> = {}) =>
    createDataGridStore({
      data: makeRows(3),
      columns,
      getRowId: (row: Row) => row.id,
      enableColumnReorder: true,
      enableColumnPinning: true,
      ...overrides,
    } as InternalSyncProps);

  it("clears its own column when a column left of it is hidden before a delete", () => {
    const store = makeStore();
    store.getState().actions.selectCellAt({ row: 0, col: 1 });

    store.getState().actions.setColumnHidden("id", true);
    store.getState().actions.deleteSelection();

    const data = store.getState().data as readonly Row[];
    expect(store.getState().activeCell).toEqual({ row: 0, col: 0 });
    expect(data.map((row) => row.name)).toEqual(["", "Name 1", "Name 2"]);
    expect(data.map((row) => row.note)).toEqual(["Note 0", "Note 1", "Note 2"]);
  });

  it("follows its column across a reorder and a pin", () => {
    const store = makeStore();
    store.getState().actions.selectCellAt({ row: 1, col: 0 });

    store.getState().actions.setColumnOrder("id", "note", "after");
    expect(store.getState().activeCell).toEqual({ row: 1, col: 2 });

    store.getState().actions.setColumnPin("id", "start");
    expect(store.getState().activeCell).toEqual({ row: 1, col: 0 });
    expect(store.getState().selection.current?.cell).toEqual({ row: 1, col: 0 });
  });

  it("follows its record across a sort and a consumer data swap", () => {
    const store = makeStore();
    store.getState().actions.selectCellAt({ row: 0, col: 2 });

    store.getState().actions.setSortState([{ columnId: "id", direction: "desc" }]);
    expect(store.getState().activeCell).toEqual({ row: 2, col: 2 });

    store.getState().actions.setSortState([]);
    getInternalActions(store)._syncProps({
      data: [{ id: "new", name: "New", note: "New" }, ...makeRows(3)],
      columns,
      getRowId: (row: Row) => row.id,
    } as InternalSyncProps);
    expect(store.getState().activeCell).toEqual({ row: 1, col: 2 });
    expect(store.getState().selection.current?.range).toEqual({ x: 2, y: 1, width: 1, height: 1 });
  });

  it("clamps to its view position when its row leaves the view", () => {
    const store = makeStore();
    store.getState().actions.selectCellAt({ row: 2, col: 1 });

    store.getState().actions.setFilterState([{ filterId: "f", columnId: "name", operator: "equals", value: "Name 0" }]);

    expect(store.getState().activeCell).toEqual({ row: 0, col: 1 });
  });
});

describe("a range after another user changes the rows", () => {
  const rowsOf = (...ids: string[]): Row[] => ids.map((id) => ({ id, name: `Name ${id}`, note: `Note ${id}` }));
  const setup = (overrides: Partial<InternalSyncProps> = {}) => {
    const onSelectionChange = vi.fn();
    const base = { columns, getRowId: (row: Row) => row.id, onSelectionChange, ...overrides };
    const store = createDataGridStore({ data: rowsOf("a", "b", "c", "d", "e"), ...base } as InternalSyncProps);
    const swap = (...ids: string[]) => getInternalActions(store)._syncProps({ data: rowsOf(...ids), ...base } as InternalSyncProps);
    const select = (from: number, to: number) => {
      store.getState().actions.selectCellAt({ row: from, col: 0 });
      store.getState().actions.extendToAt({ row: to, col: 1 });
    };
    const ranges = () => {
      const { current } = store.getState().selection;
      return current && [current.range, ...current.rangeStack].map(({ y, height }) => [y, height]);
    };
    return { store, swap, select, ranges };
  };

  it.each([
    { name: "an insert above moves it", next: ["x", "a", "b", "c", "d", "e"], range: [2, 3], cursor: 2 },
    { name: "an insert below leaves it", next: ["a", "b", "c", "d", "x", "e"], range: [1, 3], cursor: 1 },
    { name: "a delete above moves it", next: ["b", "c", "d", "e"], range: [0, 3], cursor: 0 },
    { name: "a delete below leaves it", next: ["a", "b", "c", "d"], range: [1, 3], cursor: 1 },
    { name: "a delete inside shortens it", next: ["a", "b", "d", "e"], range: [1, 2], cursor: 1 },
    { name: "a delete of its first row moves the cursor to the next row", next: ["a", "c", "d", "e"], range: [1, 2], cursor: 1 },
    { name: "a delete above and of its first row does both", next: ["c", "d", "e"], range: [0, 2], cursor: 0 },
    { name: "an insert inside shrinks it to the cursor", next: ["a", "b", "x", "c", "d", "e"], range: [1, 1], cursor: 1 },
    { name: "a move that splits it shrinks it to the cursor", next: ["b", "a", "c", "d", "e"], range: [0, 1], cursor: 0 },
    { name: "a move of the whole block moves it", next: ["a", "e", "b", "c", "d"], range: [2, 3], cursor: 2 },
  ])("$name", ({ next, range, cursor }) => {
    const { store, swap, select, ranges } = setup();
    select(1, 3);

    swap(...next);

    expect(ranges()).toEqual([range]);
    expect(store.getState().selection.current?.range.width).toBe(range[1] === 1 ? 1 : 2);
    expect(store.getState().activeCell).toEqual({ row: cursor, col: 0 });
    expect(store.getState().selection.current?.cell).toEqual({ row: cursor, col: 0 });
  });

  it("puts the cursor on the row above when the last row of the range held it", () => {
    const { store, swap, select, ranges } = setup();
    select(3, 1);

    swap("a", "b", "c", "e");

    expect(ranges()).toEqual([[1, 2]]);
    expect(store.getState().activeCell).toEqual({ row: 2, col: 0 });
  });

  it("drops the range when all its rows are gone", () => {
    const { store, swap, select, ranges } = setup();
    select(1, 3);

    swap("a", "e");

    expect(ranges()).toBeNull();
    expect(store.getState().activeCell).toEqual({ row: 1, col: 0 });
  });

  it("keeps each of several ranges on its rows and drops the split one", () => {
    const { store, swap, ranges } = setup();
    const { actions } = store.getState();
    actions.selectCellAt({ row: 0, col: 0 });
    actions.extendToAt({ row: 1, col: 0 });
    actions.pushRangeAt({ row: 3, col: 0 });
    actions.extendToAt({ row: 4, col: 0 });

    swap("x", "a", "b", "c", "d", "e");
    expect(ranges()).toEqual([[4, 2], [1, 2]]);

    swap("x", "a", "y", "b", "c", "d", "e");
    expect(ranges()).toEqual([[5, 2]]);
  });

  it("shortens to the rows a filter leaves and moves with a sort that keeps them together", () => {
    const { store, select, ranges } = setup();
    select(1, 2);

    store.getState().actions.setSortState([{ columnId: "id", direction: "desc" }]);
    expect(ranges()).toEqual([[2, 2]]);
    expect(store.getState().activeCell).toEqual({ row: 3, col: 0 });

    store.getState().actions.setFilterState([{ filterId: "f", columnId: "id", operator: "equals", value: "c" }]);
    expect(ranges()).toEqual([[0, 1]]);
    expect(store.getState().activeCell).toEqual({ row: 0, col: 0 });
  });

  it("never takes a row nobody selected: every cell a delete clears was in the range", () => {
    const { store, swap, select } = setup({ onDataChange: vi.fn() });
    select(1, 3);

    swap("x", "a", "c", "d", "e");
    store.getState().actions.deleteSelection();

    expect((store.getState().data as readonly Row[]).filter((row) => row.name === "").map((row) => row.note)).toEqual(["Note c", "Note d"]);
  });

  it("falls back to the cursor when a row of the range is not loaded", () => {
    const { store, ranges } = setup();
    const getRowId = (row: Row) => row.id;
    const loaded = rowsOf("a", "b", "c", "d", "e");
    getInternalActions(store)._syncProps({ data: [loaded[0], loaded[1], undefined, loaded[3], loaded[4]], columns, getRowId, totalRowCount: 5 } as unknown as InternalSyncProps);
    store.getState().actions.selectCellAt({ row: 1, col: 0 });
    store.getState().actions.extendToAt({ row: 2, col: 0 });

    getInternalActions(store)._syncProps({ data: [...rowsOf("x", "a", "b"), undefined, loaded[3]], columns, getRowId, totalRowCount: 5 } as unknown as InternalSyncProps);

    expect(ranges()).toEqual([[2, 1]]);
  });

  it("does not report a selection change when the rows of the range stay in place", () => {
    const onSelectionChange = vi.fn();
    const { store, swap, select } = setup({ onSelectionChange });
    select(1, 3);
    const before = store.getState().selection;

    swap("a", "b", "c", "d", "x");

    expect(store.getState().selection).toBe(before);
  });

  it("moves a range over 100k rows in well under a second", () => {
    const store = createDataGridStore({ data: makeRows(100_000), columns, getRowId: (row: Row) => row.id } as InternalSyncProps);
    store.getState().actions.selectCellAt({ row: 0, col: 0 });
    store.getState().actions.extendToAt({ row: 99_999, col: 0 });

    const start = performance.now();
    getInternalActions(store)._syncProps({ data: [{ id: "new", name: "", note: "" }, ...makeRows(100_000)], columns, getRowId: (row: Row) => row.id } as InternalSyncProps);

    expect(performance.now() - start).toBeLessThan(1000);
    expect(store.getState().selection.current?.range).toEqual({ x: 0, y: 1, width: 1, height: 100_000 });
  });
});

describe("a range after the grid's own changes", () => {
  const getRowId = (row: Row) => row.id;
  const setup = (overrides: Record<string, unknown> = {}) => {
    const data = ["a", "b", "c", "d", "e"].map((id) => ({ id, name: `Name ${id}`, note: id < "c" ? "x" : "y" }));
    const store = createDataGridStore({ data, columns, getRowId, onDataChange: () => {}, ...overrides } as InternalSyncProps);
    const select = (from: number, to: number) => {
      store.getState().actions.selectCellAt({ row: from, col: 0 });
      store.getState().actions.extendToAt({ row: to, col: 0 });
    };
    const range = () => {
      const r = store.getState().selection.current?.range;
      return r ? [r.y, r.height] : null;
    };
    const update = (id: string, name: string) => {
      const prev = (store.getState().data as Row[]).find((row) => row.id === id)!;
      store.getState().actions.commitChange({ source: "app", ops: [{ type: "update", rowId: id, row: { ...prev, name }, prev, cells: [{ columnId: "name", value: name, prev: prev.name }] }] });
    };
    return { store, select, range, update };
  };

  it("an update-only commitChange that sorts another row above it moves it", () => {
    const { select, range, update } = setup({ defaultSortState: [{ columnId: "name", direction: "asc" }] });
    select(1, 2);
    update("e", "Name 0");
    expect(range()).toEqual([2, 2]);
  });

  it("an update that a filter hides leaves the range", () => {
    const { select, range, update } = setup({ defaultFilterState: [{ filterId: "f", columnId: "name", operator: "contains", value: "Name" }] });
    select(1, 3);
    update("c", "gone");
    expect(range()).toEqual([1, 2]);
  });

  it("a closed group inside the range leaves only the rows that stay next to each other", () => {
    const { store, select, range } = setup({ defaultGroupBy: ["note"] });
    store.getState().actions.setExpanded({ mode: "expanded", ids: [] });
    // view: group x, a, b, group y, c, d, e
    select(4, 5);
    const groupX = store.getState().groupLayout!.rows[0]!.id;
    store.getState().actions.toggleGroup(groupX);
    expect(range()).toEqual([2, 2]);
  });

  it("a row-moving commitChange collapses it onto the active cell, as in 2.2", () => {
    const { store, select, range } = setup();
    select(1, 3);
    store.getState().actions.commitChange({ source: "stream", ops: [{ type: "delete", rowId: "a", index: 0, row: (store.getState().data as Row[])[0] }] });
    expect(range()).toEqual([0, 1]);
  });
});
