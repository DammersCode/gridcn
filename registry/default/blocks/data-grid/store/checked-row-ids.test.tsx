import { act, render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { StoreApi } from "zustand/vanilla";
import type { ColumnDef } from "../types";
import { DataGridProvider, useDataGridRawStore, type DataGridStoreState, type DataGridSyncProps } from ".";
import { checkedRowIdsOf } from "./checked-row-ids";

type Row = { id: string; name: string };

const rows: Row[] = [
  { id: "a", name: "Ada" },
  { id: "b", name: "Bob" },
  { id: "c", name: "Cy" },
];
const columns: readonly ColumnDef<Row, unknown>[] = [{ id: "name", header: "Name", accessorKey: "name" }];
const hideBob = [{ columnId: "name", operator: "notContains" as const, value: "Bob" }];

function mount(props: Partial<DataGridSyncProps<Row>>) {
  let api: StoreApi<DataGridStoreState> | null = null;
  function Probe() {
    api = useDataGridRawStore();
    return null;
  }
  const grid = (next: Partial<DataGridSyncProps<Row>>) => (
    <DataGridProvider defaultData={rows} columns={columns} getRowId={(row: Row) => row.id} checkedRowsLifetime="across-filters" {...next}>
      <Probe />
    </DataGridProvider>
  );
  const view = render(grid(props));
  return { state: () => api!.getState(), rerender: (next: Partial<DataGridSyncProps<Row>>) => view.rerender(grid(next)) };
}

const checkedIds = (s: DataGridStoreState) => [...(checkedRowIdsOf(s) ?? [])].sort();

describe("checkedRowIds", () => {
  it("seeds the checks by id at creation, a hidden row too", () => {
    const grid = mount({ defaultFilterState: hideBob, defaultCheckedRowIds: ["a", "b"] });
    expect(grid.state().selection.rows.toArray()).toEqual([0]);
    expect(checkedIds(grid.state())).toEqual(["a", "b"]);
  });

  it("reports every checked id on a change, and stays silent when a filter only hides a checked row", () => {
    const onCheckedRowIdsChange = vi.fn();
    const grid = mount({ onCheckedRowIdsChange });
    act(() => grid.state().actions.setRowChecked("b", true));
    expect(onCheckedRowIdsChange).toHaveBeenLastCalledWith(["b"]);
    act(() => grid.state().actions.setFilterState(hideBob));
    act(() => grid.state().actions.setRowChecked("c", true));
    expect(onCheckedRowIdsChange.mock.calls.map(([ids]) => [...ids].sort())).toEqual([["b"], ["b", "c"]]);
  });

  it("applies a controlled value and takes its own echo without a change", () => {
    const onCheckedRowIdsChange = vi.fn();
    const grid = mount({ checkedRowIds: ["c"], onCheckedRowIdsChange });
    expect(checkedIds(grid.state())).toEqual(["c"]);
    grid.rerender({ checkedRowIds: ["a", "c"], onCheckedRowIdsChange });
    expect(checkedIds(grid.state())).toEqual(["a", "c"]);
    grid.rerender({ checkedRowIds: ["c", "a"], onCheckedRowIdsChange });
    expect(onCheckedRowIdsChange).not.toHaveBeenCalled();
  });

  it("checks exactly the named set when an id repeats", () => {
    const grid = mount({ defaultCheckedRowIds: ["a", "b"] });
    act(() => grid.state().actions.setCheckedRowIds(["a", "a"]));
    expect(checkedIds(grid.state())).toEqual(["a"]);
  });

  it("seeds from a function once on the client", () => {
    const grid = mount({ defaultCheckedRowIds: () => ["c"] });
    expect(checkedIds(grid.state())).toEqual(["c"]);
  });

  it("drops ids hidden by a filter without across-filters, and warns", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const grid = mount({ checkedRowsLifetime: "until-cleared", defaultFilterState: hideBob, defaultCheckedRowIds: ["a", "b"] });
    expect(checkedIds(grid.state())).toEqual(["a"]);
    expect(warn.mock.calls.some(([message]) => String(message).includes("not in the view"))).toBe(true);
    warn.mockRestore();
  });

  it("resolves ids against the data of the same render", () => {
    const more = [...rows, { id: "z", name: "Zed" }];
    const grid = mount({ defaultData: undefined, data: rows, checkedRowsLifetime: "until-cleared", checkedRowIds: ["a"] });
    grid.rerender({ defaultData: undefined, data: more, checkedRowsLifetime: "until-cleared", checkedRowIds: ["z"] });
    expect(checkedIds(grid.state())).toEqual(["z"]);
  });
});
