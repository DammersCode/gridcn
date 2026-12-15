import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as dataGrid from "@/registry/default/blocks/data-grid/data-grid";
import { DataGridProvider, useDataGridActions, type ColumnDef, type DataGridActions } from "@/registry/default/blocks/data-grid/data-grid";
import { useDataGridAggregate, type AggregateSpecs } from "../use-data-grid-aggregate";

type Row = { id: string; qty: number; price: number };

const ROWS = 100_000;
const TICK_ROWS = 500;
const TICKS = 5;
const columns: readonly ColumnDef<Row, unknown>[] = [
  { id: "qty", header: "Qty", accessorKey: "qty", type: "number" },
  { id: "price", header: "Price", accessorKey: "price", type: "number" },
];
const SPECS: AggregateSpecs = { qty: "sum", price: "avg" };

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function mount(data: readonly Row[]): { actions: DataGridActions; result: () => Record<string, unknown> } {
  let result: Record<string, unknown> = {};
  let actions: DataGridActions | null = null;
  function Inner() {
    result = useDataGridAggregate(SPECS);
    actions = useDataGridActions();
    return null;
  }
  render(
    <DataGridProvider data={data} columns={columns} getRowId={(row: Row) => row.id}>
      <Inner />
    </DataGridProvider>,
  );
  if (!actions) throw new Error("the grid did not mount");
  return { actions, result: () => result };
}

describe("useDataGridAggregate under a live feed", () => {
  it("a 500-row tick reads the values of the changed rows only, not every row", () => {
    const data: Row[] = Array.from({ length: ROWS }, (_, i) => ({ id: `r${i}`, qty: i % 97, price: (i % 13) / 10 }));
    const grid = mount(data);
    const ticks = Array.from({ length: TICKS }, (_, tick) =>
      Array.from({ length: TICK_ROWS }, (_, i) => ({ rowId: `r${((tick + 1) * 7919 + i * 104_729) % ROWS}`, columnId: "qty", value: 100 + tick * TICK_ROWS + i })),
    );
    const reads = vi.spyOn(dataGrid, "getCellValue");
    let unchanged = 0;
    for (const tick of ticks) {
      const before = grid.result();
      act(() => void grid.actions.updateCells(tick, { source: "stream" }));
      if (grid.result() === before) unchanged++;
    }
    expect(unchanged, "every tick changed the totals").toBe(0);
    // Per spec each tick re-reads its 500 rows plus the min and max row; a fresh aggregate reads all 100k rows.
    expect(reads).toHaveBeenCalledTimes(TICKS * (TICK_ROWS + 2) * Object.keys(SPECS).length);
  });
});
