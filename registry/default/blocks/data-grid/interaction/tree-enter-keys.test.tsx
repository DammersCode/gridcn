import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { StoreApi } from "zustand/vanilla";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { DataGridBody, DataGridHeader, DataGridProvider, DataGridRoot, type ColumnDef } from "../data-grid";
import { useDataGridRawStore, type DataGridStoreState } from "../store";
import { rowIdAtViewRow } from "../store/view-rows";
import { treeData } from "@/registry/default/blocks/data-grid/tree-data";

type Row = { id: string; parent: string | null; name: string };
const columns: ColumnDef<Row, unknown>[] = [{ id: "name", header: "Name", accessorKey: "name", type: "text" }];
const rows: Row[] = [
  { id: "a", parent: null, name: "Alpha" },
  { id: "a1", parent: "a", name: "Apple" },
  { id: "b", parent: null, name: "Beta" },
];

afterEach(cleanup);
beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 360 });
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 800 });
});

function mount(props: Record<string, unknown> = {}) {
  let api!: StoreApi<DataGridStoreState>;
  function Probe() {
    api = useDataGridRawStore();
    return null;
  }
  render(
    <DataGridProvider columns={columns} defaultData={rows} getRowId={(row: Row) => row.id} tree={treeData} getParentId={(row: Row) => row.parent} {...props}>
      <Probe />
      <DataGridRoot aria-label="Fruit">
        <DataGridHeader />
        <DataGridBody />
      </DataGridRoot>
    </DataGridProvider>,
  );
  act(() => api.getState().actions.selectCellAt({ col: 0, row: 0 }));
  const grid = screen.getByRole("treegrid");
  return {
    api,
    ids: () => api.getState().viewIndex.map((_, row) => rowIdAtViewRow(api.getState(), row)),
    press: (key: string) => act(() => void fireEvent.keyDown(grid, { key })),
  };
}

describe("Enter on a tree parent with an editable tree cell", () => {
  it("edits the cell while the grid can write, and toggles the parent while the server holds the rows", () => {
    const grid = mount();
    grid.press("Enter");
    expect(grid.api.getState().editing).not.toBeNull();
    expect(grid.ids()).toEqual(["a", "b"]);
    act(() => grid.api.getState().actions.cancelEditing());
    act(() => grid.api.setState({ serverHeld: true }));
    grid.press("Enter");
    expect(grid.api.getState().editing).toBeNull();
    expect(grid.ids()).toEqual(["a", "a1", "b"]);
  });

  it("toggles a read-only parent whose cell holds a control, and leaves the focus on the cell", () => {
    const grid = mount({ readOnly: true, columns: [{ ...columns[0]!, renderCell: () => <button type="button">Go</button> }] });
    const cell = screen.getAllByRole("button", { name: "Go" })[0]!.closest<HTMLElement>('[role="gridcell"]')!;
    cell.focus();
    act(() => void fireEvent.keyDown(cell, { key: "Enter" }));
    expect(grid.ids()).toEqual(["a", "a1", "b"]);
    expect(document.activeElement).toBe(cell);
  });
});
