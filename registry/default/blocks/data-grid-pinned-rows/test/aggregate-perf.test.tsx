import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { DataGridProvider, getCellValue, useDataGridActions, type ColumnDef, type DataGridActions } from "@/registry/default/blocks/data-grid/data-grid";
import { useDataGridAggregate, type AggregateSpecs } from "../use-data-grid-aggregate";

type Row = { id: string; qty: number; price: number };

const ROWS = 100_000;
const TICK_ROWS = 500;
const columns: readonly ColumnDef<Row, unknown>[] = [
  { id: "qty", header: "Qty", accessorKey: "qty", type: "number" },
  { id: "price", header: "Price", accessorKey: "price", type: "number" },
];
const SPECS: AggregateSpecs = { qty: "sum", price: "avg" };

afterEach(cleanup);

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
  it("a 500-row tick costs less than one read of every row's values", () => {
    const data: Row[] = Array.from({ length: ROWS }, (_, i) => ({ id: `r${i}`, qty: i % 97, price: (i % 13) / 10 }));
    const grid = mount(data);
    let tick = 0;
    const stream = () => {
      tick++;
      const patches = Array.from({ length: TICK_ROWS }, (_, i) => ({ rowId: `r${(tick * 7919 + i * 104_729) % ROWS}`, columnId: "qty", value: (tick + i) % 89 }));
      const start = performance.now();
      act(() => void grid.actions.updateCells(patches, { source: "stream" }));
      return performance.now() - start;
    };
    // Same-run reference: the least work a fresh aggregate does, one value read per row and spec.
    let sink = 0;
    const readAll = () => {
      const start = performance.now();
      for (const column of columns) for (const row of data) sink += getCellValue(row, column) as number;
      return performance.now() - start;
    };
    let tickMs = Infinity;
    let readMs = Infinity;
    for (let round = 0; round < 12; round++) {
      const before = grid.result();
      tickMs = Math.min(tickMs, stream());
      readMs = Math.min(readMs, readAll());
      expect(grid.result(), "the tick changed the totals").not.toBe(before);
    }
    expect(sink).not.toBeNaN();
    // Idle runs measured 0.5 (0.6 under coverage); a fresh read of every row per tick measured 2.2.
    expect(tickMs / readMs, `tick ${tickMs.toFixed(2)} ms, read of every value ${readMs.toFixed(2)} ms`).toBeLessThan(1.2);
  }, 60_000);
});
