import { render } from "@testing-library/react";
import { StrictMode } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, expectTypeOf, it, vi } from "vitest";
import { DataGridProvider, useDataGridRawStore } from ".";
import type { StoreApi } from "zustand/vanilla";
import type { DataGridStoreState } from "./types";
import { plainSeed } from "./function-seed";
import { detailRows } from "@/registry/default/blocks/data-grid/detail-rows";

type Row = { id: string; name: string; age: number };
const rows: Row[] = [{ id: "a", name: "Ann", age: 3 }, { id: "b", name: "Bob", age: 1 }];
const columns = [
  { id: "name", header: "Name", accessorKey: "name" as const },
  { id: "age", header: "Age", accessorKey: "age" as const, type: "number" as const },
];

function mount(props: Record<string, unknown>) {
  let api: StoreApi<DataGridStoreState> | null = null;
  function Probe() {
    api = useDataGridRawStore();
    return null;
  }
  const tree = (
    <DataGridProvider data={rows} columns={columns} getRowId={(row) => row.id} {...props}>
      <Probe />
    </DataGridProvider>
  );
  return { tree, state: () => api!.getState() };
}

describe("function seeds for the default sort, filters, search, and layout", () => {
  it("calls a function seed once under StrictMode, which runs layout effects twice", () => {
    const readSort = vi.fn(() => [{ columnId: "age", direction: "asc" as const }]);
    render(<StrictMode>{mount({ defaultSortState: readSort }).tree}</StrictMode>);
    expect(readSort).toHaveBeenCalledTimes(1);
  });

  it("calls a function seed once after mount on the client, never during the server render", () => {
    const readSort = vi.fn(() => [{ columnId: "age", direction: "asc" as const }]);
    const readFilters = vi.fn(() => [{ columnId: "name", operator: "contains" as const, value: "o" }]);
    const readSearch = vi.fn(() => "b");
    const readLayout = vi.fn(() => ({ hidden: ["age"] }));
    const props = { defaultSortState: readSort, defaultFilterState: readFilters, defaultSearchText: readSearch, defaultColumnLayout: readLayout };
    renderToString(mount(props).tree);
    expect(readSort).not.toHaveBeenCalled();
    const onSortStateChange = vi.fn();
    const grid = mount({ ...props, onSortStateChange });
    const view = render(grid.tree);
    view.rerender(grid.tree);
    expect(readSort).toHaveBeenCalledTimes(1);
    expect(grid.state().sortState).toEqual([{ columnId: "age", direction: "asc" }]);
    expect(grid.state().filterState).toMatchObject([{ columnId: "name", operator: "contains", value: "o" }]);
    expect(grid.state().searchText).toBe("b");
    expect(grid.state().hiddenColumns).toEqual(["age"]);
    expect(onSortStateChange).toHaveBeenCalledWith([{ columnId: "age", direction: "asc" }]);
  });

  it("keeps the first state when a seed throws or returns nothing usable, and reports the throw", () => {
    const reportError = vi.fn();
    vi.stubGlobal("reportError", reportError);
    const noStorage = new Error("no storage");
    const grid = mount({ defaultSortState: () => { throw noStorage; }, defaultFilterState: () => null, defaultSearchText: () => 42 as never });
    render(grid.tree);
    expect(grid.state().sortState).toEqual([]);
    expect(grid.state().filterState).toEqual([]);
    expect(grid.state().searchText).toBe("");
    expect(reportError.mock.calls).toEqual([[noStorage]]);
    vi.unstubAllGlobals();
  });
});

describe("function seeds for the open groups and the open detail rows", () => {
  it("opens the groups and the detail rows that the functions return, after mount and never on the server", () => {
    const readExpanded = vi.fn(() => ({ mode: "expanded" as const, ids: [] }));
    const readDetail = vi.fn(() => ({ mode: "collapsed" as const, ids: ["b"] }));
    const props = { defaultGroupBy: ["age"], defaultExpanded: readExpanded, detail: detailRows, renderDetail: () => null, defaultDetailExpanded: readDetail };
    renderToString(mount(props).tree);
    expect(readExpanded).not.toHaveBeenCalled();
    expect(readDetail).not.toHaveBeenCalled();
    const grid = mount(props);
    render(grid.tree);
    expect(grid.state().expanded).toEqual({ mode: "expanded", ids: [] });
    expect(grid.state().detailExpanded).toEqual({ mode: "collapsed", ids: ["b"] });
    expect(readExpanded).toHaveBeenCalledTimes(1);
    expect(readDetail).toHaveBeenCalledTimes(1);
  });
});

describe("function seeds for the page, the page size, and the selection", () => {
  it("sets the page size, the page, and the checked rows that the functions return, after mount and never on the server", () => {
    const many = Array.from({ length: 5 }, (_, i) => ({ id: `r${i}`, name: `N${i}`, age: i }));
    const readSize = vi.fn(() => 2);
    const readPage = vi.fn(() => 3);
    const readSelection = vi.fn(() => ({ rowIds: ["r4"] }));
    const props = { data: many, defaultPageSize: readSize, defaultPage: readPage, defaultSelection: readSelection };
    renderToString(mount(props).tree);
    expect([readSize, readPage, readSelection].every((read) => read.mock.calls.length === 0)).toBe(true);
    const grid = mount(props);
    render(grid.tree);
    expect({ size: grid.state().pageSize, page: grid.state().page }).toEqual({ size: 2, page: 3 });
    expect(grid.state().selection.rows.toArray()).toEqual([0]);
  });
});

describe("seed types", () => {
  it("plainSeed reads the value type of a seed prop without the function form", () => {
    const seed = (): readonly string[] | (() => readonly string[] | null | undefined) | undefined => ["a"];
    expectTypeOf(plainSeed(seed())).toEqualTypeOf<readonly string[] | undefined>();
    expect(plainSeed(() => ["a"])).toBeUndefined();
  });
});
