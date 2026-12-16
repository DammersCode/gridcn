import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { StoreApi } from "zustand/vanilla";
import type { ColumnDef } from "../types";
import { DataGridProvider, useDataGridRawStore, type DataGridStoreState, type DataGridSyncProps } from ".";

type Row = { id: string; name: string; age: number };

const rows: Row[] = [{ id: "a", name: "Ada", age: 36 }];
const columns: readonly ColumnDef<Row, unknown>[] = [
  { id: "name", header: "Name", accessorKey: "name", width: 200 },
  { id: "age", header: "Age", accessorKey: "age", resizable: undefined },
];

function mount(props: Partial<DataGridSyncProps<Row>>) {
  let api: StoreApi<DataGridStoreState> | null = null;
  function Probe() {
    api = useDataGridRawStore();
    return null;
  }
  const grid = (next: Partial<DataGridSyncProps<Row>>) => (
    <DataGridProvider defaultData={rows} columns={columns} getRowId={(row: Row) => row.id} {...next}>
      <Probe />
    </DataGridProvider>
  );
  const view = render(grid(props));
  return { state: () => api!.getState(), rerender: (next: Partial<DataGridSyncProps<Row>>) => view.rerender(grid(next)) };
}

const field = (s: DataGridStoreState, id: string) => s.columns.find((column) => column.id === id)!;

describe("defaultColumn", () => {
  it("sets each field a column leaves out, and a column field wins", () => {
    const grid = mount({ defaultColumn: { width: 120, resizable: false } });
    expect([field(grid.state(), "name").width, field(grid.state(), "age").width]).toEqual([200, 120]);
    expect(field(grid.state(), "age").resizable).toBe(false);
  });

  it("keeps the columns when a new object holds the same defaults, and follows changed defaults", () => {
    const grid = mount({ defaultColumn: { width: 120 } });
    const before = grid.state().columns;
    grid.rerender({ defaultColumn: { width: 120 } });
    expect(grid.state().columns).toBe(before);
    grid.rerender({ defaultColumn: { width: 90 } });
    expect(field(grid.state(), "age").width).toBe(90);
  });
});
