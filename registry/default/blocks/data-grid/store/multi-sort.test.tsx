import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import type { ColumnDef, SortSpec } from "../types";
import { DataGridProvider, useDataGridActions, useDataGridSortState } from "../store";

type Row = { id: string; a: number; b: number };
const columns: readonly ColumnDef<Row, unknown>[] = [
  { id: "a", header: "A", accessorKey: "a" },
  { id: "b", header: "B", accessorKey: "b" },
];

function harness(props: { enableMultiSort?: boolean; sortMode?: "server"; onSortStateChange?: (next: SortSpec[]) => void; defaultSortState?: SortSpec[] }) {
  function Wrapper({ children }: { children: ReactNode }) {
    return (
      <DataGridProvider data={[{ id: "r", a: 1, b: 2 }]} columns={columns} getRowId={(r) => r.id} {...props}>
        {children}
      </DataGridProvider>
    );
  }
  return renderHook(() => ({ actions: useDataGridActions(), sortState: useDataGridSortState() }), { wrapper: Wrapper }).result;
}

describe("enableMultiSort", () => {
  it("keeps every sort of an additive toggle by default", () => {
    const result = harness({});
    act(() => result.current.actions.toggleSort("a"));
    act(() => result.current.actions.toggleSort("b", { additive: true }));
    expect(result.current.sortState.map((sort) => sort.columnId)).toEqual(["a", "b"]);
  });

  it.each([undefined, "server"] as const)("false makes an additive toggle replace the sort (sortMode %s)", (sortMode) => {
    const onSortStateChange = vi.fn<(next: SortSpec[]) => void>();
    const result = harness({ enableMultiSort: false, onSortStateChange, ...(sortMode ? { sortMode } : {}) });
    act(() => result.current.actions.toggleSort("a"));
    act(() => result.current.actions.toggleSort("b", { additive: true }));
    expect(result.current.sortState).toEqual([{ columnId: "b", direction: "asc" }]);
    expect(onSortStateChange).toHaveBeenLastCalledWith([{ columnId: "b", direction: "asc" }]);
  });

  it("false keeps the first sort of setSortState, as a URL or saved-view restore sends it", () => {
    const result = harness({ enableMultiSort: false });
    act(() => result.current.actions.setSortState([{ columnId: "a", direction: "desc" }, { columnId: "b", direction: "asc" }]));
    expect(result.current.sortState).toEqual([{ columnId: "a", direction: "desc" }]);
  });
  it("false keeps the first sort of defaultSortState", () => {
    const result = harness({ enableMultiSort: false, defaultSortState: [{ columnId: "a", direction: "asc" }, { columnId: "b", direction: "asc" }] });
    expect(result.current.sortState).toEqual([{ columnId: "a", direction: "asc" }]);
  });

  it("turned false at runtime keeps the applied sorts, and a direction change on the second one keeps both", () => {
    let multi = true;
    function Wrapper({ children }: { children: ReactNode }) {
      return (
        <DataGridProvider data={[{ id: "r", a: 1, b: 2 }]} columns={columns} getRowId={(r) => r.id} enableMultiSort={multi}>
          {children}
        </DataGridProvider>
      );
    }
    const { result, rerender } = renderHook(() => ({ actions: useDataGridActions(), sortState: useDataGridSortState() }), { wrapper: Wrapper });
    act(() => result.current.actions.setSortState([{ columnId: "a", direction: "asc" }, { columnId: "b", direction: "asc" }]));
    multi = false;
    rerender();
    act(() => result.current.actions.setSortState([{ columnId: "a", direction: "asc" }, { columnId: "b", direction: "desc" }]));
    expect(result.current.sortState).toEqual([{ columnId: "a", direction: "asc" }, { columnId: "b", direction: "desc" }]);
  });
});

describe("a column id twice in a sort", () => {
  const twice: SortSpec[] = [{ columnId: "a", direction: "asc" }, { columnId: "a", direction: "desc" }, { columnId: "b", direction: "asc" }];
  const firstWins = [{ columnId: "a", direction: "asc" }, { columnId: "b", direction: "asc" }];

  it("keeps the first sort of the column from defaultSortState and setSortState", () => {
    const result = harness({ defaultSortState: twice });
    expect(result.current.sortState).toEqual(firstWins);
    act(() => result.current.actions.setSortState([{ columnId: "b", direction: "desc" }, { columnId: "b", direction: "asc" }]));
    expect(result.current.sortState).toEqual([{ columnId: "b", direction: "desc" }]);
  });

  it("keeps the first sort of the column from a controlled sortState, and a rerender with a fresh copy resets no page", () => {
    const onPageChange = vi.fn();
    function Wrapper({ children }: { children: ReactNode }) {
      return (
        <DataGridProvider data={[{ id: "r", a: 1, b: 2 }]} columns={columns} getRowId={(r) => r.id} sortState={[...twice]} defaultPageSize={1} defaultPage={2} onPageChange={onPageChange}>
          {children}
        </DataGridProvider>
      );
    }
    const { result, rerender } = renderHook(() => ({ sortState: useDataGridSortState() }), { wrapper: Wrapper });
    expect(result.current.sortState).toEqual(firstWins);
    rerender();
    rerender();
    expect(result.current.sortState).toEqual(firstWins);
    expect(onPageChange).not.toHaveBeenCalled();
  });
});
