import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StoreApi } from "zustand/vanilla";
import type { ColumnDef, FilterNode } from "../types";
import { DataGridProvider, useDataGridRawStore, type DataGridStoreState, type DataGridSyncProps } from ".";

type Row = { id: string; n: number };
const columns: readonly ColumnDef<Row, unknown>[] = [{ id: "n", header: "N", accessorKey: "n" }];
const rows = (count = 10): Row[] => Array.from({ length: count }, (_, i) => ({ id: `r${i}`, n: i }));

function mount(props: Partial<DataGridSyncProps<Row>> = {}) {
  let api: StoreApi<DataGridStoreState> | null = null;
  function Probe() {
    api = useDataGridRawStore();
    return null;
  }
  render(
    <DataGridProvider columns={columns} getRowId={(row: Row) => row.id} defaultData={rows()} {...props}>
      <Probe />
    </DataGridProvider>,
  );
  return () => api!.getState();
}

const boom = () => {
  throw new Error("boom");
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

beforeEach(() => void vi.spyOn(console, "error").mockImplementation(() => {}));

describe("consumer callbacks of the view actions", () => {
  it("onSortStateChange sees the written sort in uncontrolled mode", () => {
    let seen: unknown = null;
    const state = mount({ onSortStateChange: () => (seen = state().sortState) });
    act(() => state().actions.toggleSort("n"));
    expect(seen).toEqual([{ columnId: "n", direction: "asc" }]);
    act(() => state().actions.setSortState([{ columnId: "n", direction: "desc" }]));
    expect(seen).toEqual([{ columnId: "n", direction: "desc" }]);
  });

  it("a throwing onSortStateChange keeps the sort and reports the error", () => {
    const state = mount({ onSortStateChange: boom });
    expect(() => act(() => state().actions.setSortState([{ columnId: "n", direction: "desc" }]))).not.toThrow();
    expect(state().sortState).toEqual([{ columnId: "n", direction: "desc" }]);
    expect(state().viewIndex[0]).toBe(9);
  });

  it("controlled sort calls onSortStateChange once with the next value and writes nothing", () => {
    const onSortStateChange = vi.fn();
    const state = mount({ sortState: [], onSortStateChange });
    act(() => state().actions.toggleSort("n"));
    expect(onSortStateChange.mock.calls).toEqual([[[{ columnId: "n", direction: "asc" }]]]);
    expect(state().sortState).toEqual([]);
  });

  it("a throwing onFilterStateChange keeps the filter and still fires onPageChange", () => {
    const onPageChange = vi.fn();
    const state = mount({ defaultPageSize: 3, defaultPage: 2, onFilterStateChange: boom, onPageChange });
    const filter: FilterNode = { columnId: "n", operator: "equals", value: "4" };
    expect(() => act(() => state().actions.setFilterState([filter]))).not.toThrow();
    expect(state().filterState).toMatchObject([filter]);
    expect(state().page).toBe(1);
    expect(onPageChange.mock.calls).toEqual([[1]]);
  });

  it("onFilterStateChange and onPageChange see the written state", () => {
    const seen: unknown[] = [];
    const state = mount({
      defaultPageSize: 3,
      defaultPage: 2,
      onFilterStateChange: () => seen.push(state().filterState.length),
      onPageChange: () => seen.push(state().page),
    });
    act(() => state().actions.setFilterState([{ columnId: "n", operator: "equals", value: "4" }]));
    expect(seen).toEqual([1, 1]);
  });

  it("a throwing onPageSizeChange keeps the page size and still fires onPageChange", () => {
    const onPageChange = vi.fn();
    const state = mount({ defaultPageSize: 2, defaultPage: 3, onPageSizeChange: boom, onPageChange });
    expect(() => act(() => state().actions.setPageSize(4))).not.toThrow();
    expect(state().pageSize).toBe(4);
    expect(state().page).toBe(2);
    expect(onPageChange.mock.calls).toEqual([[2]]);
  });

  it("controlled page calls onPageChange once with the next page and writes nothing", () => {
    const onPageChange = vi.fn();
    const state = mount({ pageSize: 3, page: 1, onPageChange });
    act(() => state().actions.setPage(2));
    expect(onPageChange.mock.calls).toEqual([[2]]);
    expect(state().page).toBe(1);
  });

  it("a throwing onSearchTextChange keeps the search text", () => {
    const state = mount({ onSearchTextChange: boom });
    expect(() => act(() => state().actions.setSearchText("5"))).not.toThrow();
    expect(state().searchText).toBe("5");
  });

  it("a throwing onColumnLayoutChange keeps the layout", () => {
    const state = mount({ onColumnLayoutChange: boom });
    expect(() => act(() => state().actions.setColumnWidth("n", 240))).not.toThrow();
    expect(state().columnWidths["n"]).toBe(240);
  });

  it.each([
    ["onSortStateChange", (s: DataGridStoreState) => s.actions.setSortState([{ columnId: "n", direction: "desc" }])],
    ["onFilterStateChange", (s: DataGridStoreState) => s.actions.setFilterState([{ columnId: "n", operator: "equals", value: "4" }])],
    ["onSearchTextChange", (s: DataGridStoreState) => s.actions.setSearchText("5")],
    ["onColumnLayoutChange", (s: DataGridStoreState) => s.actions.setColumnWidth("n", 240)],
    ["onPageChange", (s: DataGridStoreState) => s.actions.setPage(2)],
  ] as const)("a throwing %s is reported under its own name", (name, act_) => {
    const state = mount({ defaultPageSize: 3, [name]: boom });
    act(() => act_(state()));
    expect(console.error).toHaveBeenCalledWith(`[data-grid] ${name} threw:`, expect.any(Error));
  });
});

describe("consumer callbacks of store listeners", () => {
  it("a throwing onSelectionChange logs, and onActiveCellChange still fires", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const onActiveCellChange = vi.fn();
    const state = mount({ onSelectionChange: boom, onActiveCellChange });
    act(() => state().actions.selectCellAt({ col: 0, row: 1 }));
    expect(state().activeCell).toEqual({ col: 0, row: 1 });
    expect(onActiveCellChange).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalledWith("[data-grid] onSelectionChange threw:", expect.any(Error));
    error.mockRestore();
  });

  it("a throwing onDataChange keeps the commit's onEditEnd", () => {
    const onEditEnd = vi.fn();
    const state = mount({ onDataChange: boom, onEditEnd });
    act(() => state().actions.startEditingAt({ col: 0, row: 0 }));
    expect(() => act(() => state().actions.commitCellEdit("7"))).not.toThrow();
    expect(onEditEnd).toHaveBeenCalledWith(expect.objectContaining({ rowId: "r0", result: "commit" }));
  });
});
