import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { DataGridProvider, useDataGridActions, useDataGridFilterState, useDataGridSearchText, useDataGridSortState, type DataGridSyncProps } from ".";
import type { FilterNode, SortSpec } from "../types";
import { registerServerWiring } from "./server-wiring";
import { type Row, columns, rows } from "../test/store-setup.test-helper";

afterEach(() => vi.restoreAllMocks());

const sorts = [{ columnId: "name", direction: "asc" }] as const satisfies readonly SortSpec[];
const filters = [{ columnId: "name", operator: "contains", value: "a" }] as const satisfies readonly FilterNode[];
const getRowId = (r: Row) => r.id;

function renderGrid(props: Partial<DataGridSyncProps<Row>> = {}, data: Row[] = rows()) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <DataGridProvider data={data} columns={columns} getRowId={getRowId} {...props}>
      {children}
    </DataGridProvider>
  );
  return renderHook(() => ({ actions: useDataGridActions(), sortState: useDataGridSortState(), filterState: useDataGridFilterState(), searchText: useDataGridSearchText() }), { wrapper });
}

const warnings = () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  return (text: string) => warn.mock.calls.filter(([message]) => typeof message === "string" && message.includes(text)).length;
};

describe("state names: one stem per controlled pair", () => {
  it("setSortState takes the readonly prop value and fires onSortStateChange", () => {
    const onSortStateChange = vi.fn();
    const { result } = renderGrid({ onSortStateChange });
    act(() => result.current.actions.setSortState(sorts));
    expect(result.current.sortState).toEqual([{ columnId: "name", direction: "asc" }]);
    expect(onSortStateChange).toHaveBeenCalledExactlyOnceWith([{ columnId: "name", direction: "asc" }]);
  });

  it("setFilterState takes the readonly prop value and fires onFilterStateChange", () => {
    const onFilterStateChange = vi.fn();
    const { result } = renderGrid({ onFilterStateChange });
    act(() => result.current.actions.setFilterState(filters));
    expect(result.current.filterState).toMatchObject([{ columnId: "name", operator: "contains", value: "a" }]);
    expect(onFilterStateChange).toHaveBeenCalledExactlyOnceWith([expect.objectContaining({ columnId: "name", value: "a" })]);
  });

  it("setSearchText sets the text and fires onSearchTextChange", () => {
    const onSearchTextChange = vi.fn();
    const { result } = renderGrid({ onSearchTextChange });
    act(() => result.current.actions.setSearchText("Alice"));
    expect(result.current.searchText).toBe("Alice");
    expect(onSearchTextChange).toHaveBeenCalledExactlyOnceWith("Alice");
  });
});

describe("deprecated state names", () => {
  it.each([
    { old: "onSortChange", current: "onSortStateChange", props: (h: () => void) => ({ onSortChange: h }), run: (a: ReturnType<typeof useDataGridActions>) => a.setSortState(sorts) },
    { old: "onFilterChange", current: "onFilterStateChange", props: (h: () => void) => ({ onFilterChange: h }), run: (a: ReturnType<typeof useDataGridActions>) => a.setFilterState(filters) },
  ] as const)("$old still fires and warns once with the new name", ({ old, current, props, run }) => {
    const count = warnings();
    const handler = vi.fn();
    const { result, rerender } = renderGrid(props(handler));
    rerender();
    act(() => run(result.current.actions));
    expect(handler).toHaveBeenCalledTimes(1);
    expect(count(`\`${old}\` is deprecated; use \`${current}\``)).toBe(1);
  });

  it.each([
    { old: "setSorts", current: "setSortState", run: (a: ReturnType<typeof useDataGridActions>, n: number) => a.setSorts([{ columnId: "name", direction: n % 2 ? "desc" : "asc" }]), read: (r: { sortState: readonly SortSpec[] }) => r.sortState.length },
    { old: "setFilters", current: "setFilterState", run: (a: ReturnType<typeof useDataGridActions>, n: number) => a.setFilters([{ columnId: "name", operator: "contains", value: n % 2 ? "b" : "a" }]), read: (r: { filterState: readonly FilterNode[] }) => r.filterState.length },
    { old: "setSearch", current: "setSearchText", run: (a: ReturnType<typeof useDataGridActions>, n: number) => a.setSearch(n % 2 ? "Bob" : "Alice"), read: (r: { searchText: string }) => r.searchText.length },
  ] as const)("$old forwards to $current and warns once per grid", ({ old, current, run, read }) => {
    const count = warnings();
    const { result } = renderGrid();
    act(() => run(result.current.actions, 0));
    act(() => run(result.current.actions, 1));
    expect(read(result.current)).toBeGreaterThan(0);
    expect(count(`\`${old}\` is deprecated; use \`${current}\``)).toBe(1);
  });

  it("runs both handlers once when the old and the new prop are given", () => {
    warnings();
    const onSortChange = vi.fn();
    const onSortStateChange = vi.fn();
    const { result } = renderGrid({ onSortChange, onSortStateChange });
    act(() => result.current.actions.setSortState(sorts));
    expect(onSortStateChange).toHaveBeenCalledTimes(1);
    expect(onSortChange).toHaveBeenCalledTimes(1);
  });

  it("runs a server hook's handler and an old prop after its spread once each", () => {
    warnings();
    const data = rows();
    const hookHandler = vi.fn();
    registerServerWiring(data, { props: { data, onSortStateChange: hookHandler }, wrapSave: (save) => save });
    const onSortChange = vi.fn();
    const { result } = renderGrid({ onSortStateChange: hookHandler, onSortChange }, data);
    act(() => result.current.actions.setSortState(sorts));
    expect(hookHandler).toHaveBeenCalledTimes(1);
    expect(onSortChange).toHaveBeenCalledTimes(1);
  });
});
