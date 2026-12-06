import { act, cleanup, render } from "@testing-library/react";
import fc from "fast-check";
import { afterEach, describe, expect, it } from "vitest";
import { DataGridProvider, getCellValue, useDataGridActions, type ColumnDef, type DataGridActions } from "@/registry/default/blocks/data-grid/data-grid";
import { aggregateValues, useDataGridStoreApi, type DataGridReadState } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { useDataGridAggregate, type AggregateSpecs } from "../use-data-grid-aggregate";

type Row = { id: string; qty: unknown; price: unknown; when: unknown };

const columns: readonly ColumnDef<Row, unknown>[] = [
  { id: "qty", header: "Qty", accessorKey: "qty", type: "number" },
  { id: "price", header: "Price", accessorKey: "price", type: "number" },
  { id: "when", header: "When", accessorKey: "when" },
];

afterEach(cleanup);

type Mounted = { result: Record<string, unknown>; actions: DataGridActions; state: () => DataGridReadState };

/** Mounts a grid store with no rows on screen; `result` follows the live aggregate. */
function mount(data: readonly Row[], specs: AggregateSpecs): Mounted {
  const out: Partial<Mounted> = {};
  function Inner() {
    out.result = useDataGridAggregate(specs);
    out.actions = useDataGridActions();
    const store = useDataGridStoreApi();
    out.state = () => store.getState();
    return null;
  }
  render(
    <DataGridProvider data={data} columns={columns} getRowId={(row: Row) => row.id}>
      <Inner />
    </DataGridProvider>,
  );
  if (!out.actions || !out.state) throw new Error("the grid did not mount");
  return out as Mounted;
}

/** The aggregate read fresh from every row of the view: the reference the kept numbers must match. */
function fresh(state: DataGridReadState, specs: AggregateSpecs): Record<string, unknown> {
  const rows = state.viewIndex.flatMap((index) => (index >= 0 ? [state.data[index]] : []));
  return Object.fromEntries(
    Object.entries(specs).map(([columnId, reducer]) => {
      const column = columns.find((c) => c.id === columnId);
      if (!column) throw new Error(`no column ${columnId}`);
      return [columnId, aggregateValues(reducer, rows.map((row) => getCellValue(row, column)), rows)];
    }),
  );
}

const cellValue = fc.oneof(
  fc.double(),
  fc.integer({ min: -50, max: 50 }).map((n) => n / 10),
  fc.constantFrom(null, "", "2024-05-01", "x"),
  fc.date({ noInvalidDate: false }),
);
const specs = fc.record({ qty: fc.constantFrom("sum", "min"), price: fc.constantFrom("avg", "count"), when: fc.constantFrom("max", "min") });

describe("useDataGridAggregate after stream writes", () => {
  it("gives the same values, to the last bit, as a fresh read of every row", () => {
    fc.assert(
      fc.property(
        fc.array(fc.tuple(cellValue, cellValue, cellValue), { minLength: 1, maxLength: 30 }),
        fc.array(fc.array(fc.tuple(fc.nat(), fc.constantFrom("qty", "price", "when"), cellValue), { minLength: 1, maxLength: 5 }), { maxLength: 12 }),
        fc.constantFrom("none", "asc", "desc"),
        specs,
        (cells, ticks, sort, spec) => {
          const data: Row[] = cells.map(([qty, price, when], i) => ({ id: `r${i}`, qty, price, when }));
          const grid = mount(data, spec);
          if (sort !== "none") act(() => grid.actions.setSorts([{ columnId: "qty", direction: sort }]));
          for (const tick of ticks) {
            const patches = tick.map(([row, columnId, value]) => ({ rowId: `r${row % data.length}`, columnId, value }));
            act(() => void grid.actions.updateCells(patches, { source: "stream", reorder: "immediate" }));
            const expected = fresh(grid.state(), spec);
            for (const [columnId, value] of Object.entries(expected)) expect(Object.is(grid.result[columnId], value), `${columnId}: ${String(grid.result[columnId])} vs ${String(value)}`).toBe(true);
          }
          cleanup();
        },
      ),
      { numRuns: 60 },
    );
  });
});
