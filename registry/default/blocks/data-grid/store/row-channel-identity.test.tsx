import { act, render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { StoreApi } from "zustand/vanilla";
import type { ColumnDef, DataChange } from "../types";
import { getSelectedViewRows } from "../selection/selected-view-rows";
import { DataGridProvider, useDataGridRawStore, type DataGridStoreState, type DataGridSyncProps } from ".";
import { getSelectedRowIds } from "./compute";
import { dispatchGridAction } from "../interaction/use-grid-interaction";
import { viewIndex, viewIndexes } from "@/registry/default/blocks/data-grid/types";

type Row = { id: string; name: string; age: number };

const columns: readonly ColumnDef<Row, unknown>[] = [
  { id: "name", header: "Name", accessorKey: "name" },
  { id: "age", header: "Age", accessorKey: "age", type: "number" },
];

function rows(): Row[] {
  return [
    { id: "a", name: "Echo", age: 30 },
    { id: "b", name: "Alpha", age: 25 },
    { id: "c", name: "Delta", age: 40 },
    { id: "d", name: "Bravo", age: 35 },
    { id: "e", name: "Charlie", age: 20 },
  ];
}

type Props = Partial<DataGridSyncProps<Row>>;

function mount(props: Props) {
  let api: StoreApi<DataGridStoreState> | null = null;
  function Probe() {
    api = useDataGridRawStore();
    return null;
  }
  const getRowId = (row: Row) => row.id;
  const renderGrid = (next: Props) => (
    <DataGridProvider enableRowDelete columns={columns} getRowId={getRowId} {...next}>
      <Probe />
    </DataGridProvider>
  );
  const view = render(renderGrid(props));
  return {
    store: () => api!,
    rerender: (next: Props) => view.rerender(renderGrid(next)),
  };
}

function checkedIds(store: StoreApi<DataGridStoreState>): string[] {
  const s = store.getState();
  return s.selection.rows
    .toArray()
    .filter((viewRow) => viewRow < s.viewIndex.length)
    .map((viewRow) => s.getRowId(s.data[s.viewIndex[viewRow]!], s.viewIndex[viewRow]!));
}

function check(store: StoreApi<DataGridStoreState>, ids: readonly string[]): void {
  const s = store.getState();
  for (const id of ids) {
    const viewRow = s.viewIndex.findIndex((dataRow) => s.getRowId(s.data[dataRow], dataRow) === id);
    act(() => s.actions.setRowCheckedAt(viewIndex(viewRow), true));
  }
}

describe("row channel follows record identity", () => {
  it("deleteRows after a sort deletes only the checked records", () => {
    const onDataChange = vi.fn<(next: readonly Row[], change: DataChange<Row>) => void>();
    const { store } = mount({ defaultData: rows(), onDataChange });
    check(store(), ["a", "c"]);

    act(() => store().getState().actions.setSortState([{ columnId: "name", direction: "asc" }]));

    expect(checkedIds(store())).toEqual(["c", "a"]);
    act(() => store().getState().actions.deleteRowsAt(viewIndexes(getSelectedViewRows(store().getState().selection))));
    const [, change] = onDataChange.mock.calls[0]!;
    expect(change.ops.map((op) => op.rowId).sort()).toEqual(["a", "c"]);
  });

  it("duplicateRows after toggleSort duplicates only the checked records", () => {
    const onDataChange = vi.fn<(next: readonly Row[], change: DataChange<Row>) => void>();
    const { store } = mount({ defaultData: rows(), onDataChange, duplicateRow: (row) => ({ ...row, id: `${row.id}2` }) });
    check(store(), ["b", "e"]);

    act(() => store().getState().actions.toggleSort("age"));

    expect(checkedIds(store())).toEqual(["e", "b"]);
    act(() => store().getState().actions.duplicateRowsAt(viewIndexes(getSelectedViewRows(store().getState().selection))));
    const [next] = onDataChange.mock.calls[0]!;
    expect(next.map((row) => row.id).filter((id) => id.endsWith("2")).sort()).toEqual(["b2", "e2"]);
  });

  it("getRowIds reports the checked records after a sort", () => {
    const { store } = mount({ defaultData: rows() });
    check(store(), ["a", "d"]);

    act(() => store().getState().actions.setSortState([{ columnId: "age", direction: "desc" }]));

    expect(getSelectedRowIds(store().getState()).sort()).toEqual(["a", "d"]);
  });

  it("a filter that hides a checked row drops it from the selection", () => {
    const { store } = mount({ defaultData: rows() });
    check(store(), ["c", "e"]);

    act(() => store().getState().actions.setFilterState([{ columnId: "age", operator: "gt", value: "25" }]));
    expect(checkedIds(store())).toEqual(["c"]);

    act(() => store().getState().actions.setFilterState([]));
    expect(checkedIds(store())).toEqual(["c"]);
  });

  it("moving filters into an or group keeps the checked records", () => {
    const { store } = mount({ defaultData: rows() });
    act(() =>
      store().getState().actions.setFilterState([
        { columnId: "age", operator: "gt", value: "25" },
        { columnId: "name", operator: "contains", value: "a" },
      ]),
    );
    expect(store().getState().viewIndex).toEqual([2, 3]);
    check(store(), ["d"]);

    act(() =>
      store().getState().actions.setFilterState([
        { join: "or", filters: [{ columnId: "age", operator: "gt", value: "25" }, { columnId: "name", operator: "contains", value: "a" }] },
      ]),
    );

    expect(checkedIds(store())).toEqual(["d"]);
  });

  it("a controlled sort and a consumer data swap keep the checked records", () => {
    const data = rows();
    const { store, rerender } = mount({ data });
    check(store(), ["b", "d"]);

    rerender({ data, sortState: [{ columnId: "name", direction: "desc" }] });
    expect(checkedIds(store())).toEqual(["d", "b"]);

    const refetched = [rows()[3]!, rows()[0]!, rows()[1]!];
    rerender({ data: refetched, sortState: [{ columnId: "name", direction: "desc" }] });
    expect(checkedIds(store())).toEqual(["d", "b"]);

    rerender({ data: refetched.filter((row) => row.id !== "d"), sortState: [{ columnId: "name", direction: "desc" }] });
    expect(checkedIds(store())).toEqual(["b"]);
  });

  it("an immediate updateCells reorder keeps the checked records", () => {
    const { store } = mount({ defaultData: rows() });
    act(() => store().getState().actions.setSortState([{ columnId: "age", direction: "asc" }]));
    check(store(), ["e"]);

    act(() => store().getState().actions.updateCells([{ rowId: "e", columnId: "age", value: 99 }], { source: "stream", reorder: "immediate" }));

    expect(store().getState().viewIndex.at(-1)).toBe(4);
    expect(checkedIds(store())).toEqual(["e"]);
  });

  it("a reconciled deferred updateCells keeps the checked records", () => {
    const { store } = mount({ defaultData: rows() });
    act(() => store().getState().actions.setSortState([{ columnId: "age", direction: "asc" }]));
    check(store(), ["e"]);

    act(() => store().getState().actions.updateCells([{ rowId: "e", columnId: "age", value: 99 }], { source: "stream" }));
    act(() => store().getState().actions.reconcileView());

    expect(checkedIds(store())).toEqual(["e"]);
  });
});

describe("row channel remap cost", () => {
  const ROW_COUNT = 100_000;

  function bigRows(): Row[] {
    return Array.from({ length: ROW_COUNT }, (_, i) => ({ id: `r${i}`, name: `n${i % 977}`, age: i % 101 }));
  }

  it("an empty row channel reads no row ids on a sort or a consumer data swap at 100k rows", () => {
    const getRowId = vi.fn((row: Row) => row.id);
    let api: StoreApi<DataGridStoreState> | null = null;
    function Probe() {
      api = useDataGridRawStore();
      return null;
    }
    const data = bigRows();
    const view = render(
      <DataGridProvider enableRowDelete data={data} columns={columns} getRowId={getRowId}>
        <Probe />
      </DataGridProvider>,
    );
    const selection = api!.getState().selection;
    getRowId.mockClear();

    act(() => api!.getState().actions.setSortState([{ columnId: "name", direction: "asc" }]));
    view.rerender(
      <DataGridProvider enableRowDelete data={data.slice().reverse()} columns={columns} getRowId={getRowId}>
        <Probe />
      </DataGridProvider>,
    );

    expect(getRowId).not.toHaveBeenCalled();
    expect(api!.getState().selection).toBe(selection);
  });
});

describe("row channel over unloaded rows", () => {
  it("keeps select-all checks on unloaded rows when a page loads them", () => {
    let api: StoreApi<DataGridStoreState> | null = null;
    function Probe() {
      api = useDataGridRawStore();
      return null;
    }
    const getRowId = (row: Row | undefined, index: number) => (row === undefined ? `__lazy-unloaded-${index}` : row.id);
    const grid = (data: readonly (Row | undefined)[]) => (
      <DataGridProvider enableRowDelete data={data as readonly Row[]} columns={columns} getRowId={getRowId}>
        <Probe />
      </DataGridProvider>
    );
    const loaded = rows();
    const sparse: (Row | undefined)[] = [loaded[0], loaded[1], undefined, undefined, undefined];
    const view = render(grid(sparse));
    act(() => api!.getState().actions.setAllRowsChecked(true));

    view.rerender(grid(loaded));

    expect(api!.getState().selection.rows.toArray()).toEqual([0, 1, 2, 3, 4]);
  });
});

describe("the cursor range across a view rebuild", () => {
  function deleteViaShortcut(store: StoreApi<DataGridStoreState>): void {
    act(() =>
      dispatchGridAction({
        action: "deleteRows",
        actions: store.getState().actions,
        storeApi: store,
        scrollRef: { current: null },
        scrollCellIntoView: () => {},
        preventDefault: () => {},
      }),
    );
  }

  it("collapses onto the cursor's record when the sort moves other records under it, so deleteRows deletes only selected records", () => {
    const onDataChange = vi.fn<(next: readonly Row[], change: DataChange<Row>) => void>();
    const { store } = mount({ defaultData: rows(), onDataChange });
    act(() => store().getState().actions.selectCellAt({ row: 0, col: 0 }));
    check(store(), ["c", "d"]);

    act(() => store().getState().actions.setSortState([{ columnId: "name", direction: "asc" }]));
    deleteViaShortcut(store());

    const [, change] = onDataChange.mock.calls[0]!;
    expect(change.ops.map((op) => op.rowId).sort()).toEqual(["a", "c", "d"]);
  });

  it("stays when the rebuild keeps the same records under it", () => {
    const { store } = mount({ defaultData: rows() });
    act(() => store().getState().actions.selectCellAt({ row: 0, col: 0 }));
    const current = store().getState().selection.current;

    act(() => store().getState().actions.setFilterState([{ columnId: "age", operator: "gt", value: "25" }]));

    expect(store().getState().selection.current).toBe(current);
  });
});

describe("row ops under a sort keep the checked records", () => {
  it("insertRows keeps the row channel on its records", () => {
    const { store } = mount({ defaultData: rows(), createRow: () => ({ id: "new", name: "Aaron", age: 1 }) });
    act(() => store().getState().actions.setSortState([{ columnId: "name", direction: "asc" }]));
    check(store(), ["c", "d"]);

    act(() => store().getState().actions.insertRowsAt(0, 1, "above"));

    expect(checkedIds(store()).sort()).toEqual(["c", "d"]);
  });

  it("duplicateRows keeps the row channel on its records", () => {
    const { store } = mount({ defaultData: rows(), duplicateRow: (row) => ({ ...row, id: `${row.id}2` }) });
    act(() => store().getState().actions.setSortState([{ columnId: "name", direction: "asc" }]));
    check(store(), ["c", "d"]);

    act(() => store().getState().actions.duplicateRowsAt(viewIndexes([0])));

    expect(checkedIds(store()).sort()).toEqual(["c", "d"]);
  });
});
