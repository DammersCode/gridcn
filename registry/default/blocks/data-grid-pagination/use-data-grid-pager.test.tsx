import type { ReactNode } from "react";
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { DataGridProvider, useDataGridApi, defineColumns } from "@/registry/default/blocks/data-grid/data-grid";
import { useDataGridSelector } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { useDataGridPager } from "./use-data-grid-pager";

type Row = { id: string; n: number };
const columns = defineColumns<Row>()([{ id: "n", header: "N", accessorKey: "n", type: "number" }] as const);
const rows: Row[] = Array.from({ length: 23 }, (_, i) => ({ id: `r${i}`, n: i }));

function setup(extra: Record<string, unknown> = {}) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <DataGridProvider data={rows} columns={columns} getRowId={(row) => row.id} defaultPageSize={10} {...extra}>
      {children}
    </DataGridProvider>
  );
  return renderHook(() => ({ pager: useDataGridPager().pager, api: useDataGridApi() }), { wrapper });
}

describe("useDataGridPager", () => {
  it("counts every row and follows page and size changes", () => {
    const { result } = setup();
    expect(result.current.pager).toMatchObject({ page: 1, pageSize: 10, pageCount: 3, totalRowCount: 23, hasMore: true });
    act(() => result.current.pager.onPageChange(3));
    expect(result.current.pager).toMatchObject({ page: 3, hasMore: false });
    act(() => result.current.pager.onPageSizeChange(25));
    expect(result.current.pager).toMatchObject({ page: 1, pageCount: 1, pageSize: 25 });
  });

  it("the total follows a filter over every page", () => {
    const { result } = setup();
    act(() => result.current.api.actions.setFilterState([{ columnId: "n", operator: "gte", value: "20" }]));
    expect(result.current.pager).toMatchObject({ totalRowCount: 3, pageCount: 1 });
  });

  it("without pageSize the grid reads as one page of every row", () => {
    const { result } = setup({ defaultPageSize: undefined });
    expect(result.current.pager).toMatchObject({ page: 1, pageCount: 1, totalRowCount: 23, hasMore: false });
  });
});

describe("useDataGridPager over groups", () => {
  const grouped = Array.from({ length: 23 }, (_, i) => ({ id: `r${i}`, n: i % 5 }));
  const setupGrouped = () => {
    const wrapper = ({ children }: { children: ReactNode }) => (
      <DataGridProvider data={grouped} columns={columns} getRowId={(row) => row.id} defaultPageSize={2} defaultGroupBy={["n"]}>
        {children}
      </DataGridProvider>
    );
    return renderHook(() => ({ pager: useDataGridPager().pager, api: useDataGridApi() }), { wrapper });
  };

  it("counts top-level groups and says so", () => {
    const { result } = setupGrouped();
    expect(result.current.pager).toMatchObject({ page: 1, pageSize: 2, pageCount: 3, totalRowCount: 5, hasMore: true, unit: "groups" });
  });

  it("counts rows again once the grid stops grouping", () => {
    const { result } = setupGrouped();
    act(() => result.current.api.actions.setGroupBy([]));
    expect(result.current.pager).toMatchObject({ totalRowCount: 23, pageCount: 12 });
    expect(result.current.pager.unit).toBeUndefined();
  });
});

describe("useDataGridPager, edge cases", () => {
  it("keeps a deep-linked page while the total is 0", () => {
    const wrapper = ({ children }: { children: ReactNode }) => (
      <DataGridProvider data={[] as Row[]} columns={columns} getRowId={(row) => row.id} defaultPageSize={10} defaultPage={5}>
        {children}
      </DataGridProvider>
    );
    const { result } = renderHook(() => ({ pager: useDataGridPager().pager, requested: useDataGridSelector<unknown, number>((s) => s.page) }), { wrapper });
    expect(result.current.requested).toBe(5);
  });

  it("clamps a deep-linked page once the rows arrive after an empty start", () => {
    let data: Row[] = [];
    const wrapper = ({ children }: { children: ReactNode }) => (
      <DataGridProvider data={data} columns={columns} getRowId={(row) => row.id} defaultPageSize={10} defaultPage={5}>
        {children}
      </DataGridProvider>
    );
    const { result, rerender } = renderHook(() => ({ pager: useDataGridPager().pager, requested: useDataGridSelector<unknown, number>((s) => s.page) }), { wrapper });
    data = rows.slice(0, 5);
    rerender();
    expect(result.current.pager.page).toBe(1);
    expect(result.current.requested).toBe(1);
  });

  it("a controlled pageSize of null shows every row and reports setPageSize(null)", () => {
    const onPageSizeChange = vi.fn();
    const { result, rerender } = setup({ defaultPageSize: undefined, pageSize: 10, onPageSizeChange });
    act(() => result.current.api.actions.setPageSize(null));
    expect(onPageSizeChange).toHaveBeenCalledWith(null);
    expect(result.current.pager.pageCount).toBe(3);
    const { result: shown } = setup({ defaultPageSize: undefined, pageSize: null });
    expect(shown.current.pager).toMatchObject({ pageCount: 1, totalRowCount: 23 });
    rerender();
  });

  it("setPageSize(null) shows every row again", () => {
    const { result } = setup();
    act(() => result.current.api.actions.setPageSize(null));
    expect(result.current.pager).toMatchObject({ pageCount: 1, totalRowCount: 23 });
  });
});

describe("setPageSize(null) page callbacks", () => {
  function setupPaged(extra: Record<string, unknown>) {
    const wrapper = ({ children }: { children: ReactNode }) => (
      <DataGridProvider data={rows} columns={columns} getRowId={(row) => row.id} defaultPageSize={10} {...extra}>
        {children}
      </DataGridProvider>
    );
    return renderHook(() => ({ api: useDataGridApi(), requested: useDataGridSelector<unknown, number>((s) => s.page) }), { wrapper });
  }

  it("an uncontrolled page goes back to page 1 and calls onPageChange(1)", () => {
    const onPageChange = vi.fn();
    const { result } = setupPaged({ defaultPage: 3, onPageChange });
    act(() => result.current.api.actions.setPageSize(null));
    expect(result.current.requested).toBe(1);
    expect(onPageChange).toHaveBeenCalledWith(1);
  });

  it("a controlled page keeps its value and still gets onPageChange(1)", () => {
    const onPageChange = vi.fn();
    const { result } = setupPaged({ page: 3, onPageChange });
    act(() => result.current.api.actions.setPageSize(null));
    expect(result.current.requested).toBe(3);
    expect(onPageChange).toHaveBeenCalledWith(1);
  });

  it("calls nothing when the page is already 1", () => {
    const onPageChange = vi.fn();
    const { result } = setupPaged({ onPageChange });
    act(() => result.current.api.actions.setPageSize(null));
    expect(onPageChange).not.toHaveBeenCalled();
  });
});

describe("provider pageSizeOptions", () => {
  it("is the default list of the pager", () => {
    const { result } = setup({ pageSizeOptions: [5, 10] });
    expect(result.current.pager.pageSizeOptions).toEqual([5, 10]);
  });

  it("loses to the hook's own option", () => {
    const wrapper = ({ children }: { children: ReactNode }) => (
      <DataGridProvider data={rows} columns={columns} getRowId={(row) => row.id} defaultPageSize={10} pageSizeOptions={[5, 10]}>
        {children}
      </DataGridProvider>
    );
    const { result } = renderHook(() => useDataGridPager({ pageSizeOptions: [20] }).pager, { wrapper });
    expect(result.current.pageSizeOptions).toEqual([20]);
  });
});
