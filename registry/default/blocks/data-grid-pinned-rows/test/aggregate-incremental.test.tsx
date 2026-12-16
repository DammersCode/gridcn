import { act, cleanup, render } from "@testing-library/react";
import fc from "fast-check";
import { afterEach, describe, expect, it } from "vitest";
import { DataGridProvider, useDataGridActions, type ColumnDef, type DataGridActions } from "@/registry/default/blocks/data-grid/data-grid";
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
  const { actions, state } = out;
  if (!actions || !state) throw new Error("the grid did not mount");
  return {
    get result() {
      return out.result ?? {};
    },
    actions,
    state,
  };
}

/** The aggregate read fresh from every row of the view: the reference the kept numbers must match. */
function fresh(state: DataGridReadState, specs: AggregateSpecs): Record<string, unknown> {
  const rows = state.viewIndex.flatMap((index) => (index >= 0 ? [state.data[index]] : []));
  return Object.fromEntries(
    Object.entries(specs).map(([columnId, reducer]) => {
      // Every column reads the row field named like its id.
      const values = rows.map((row): unknown => (typeof row === "object" && row !== null ? Reflect.get(row, columnId) : undefined));
      return [columnId, aggregateValues(reducer, values, rows)];
    }),
  );
}

const cellValue = fc.oneof(
  fc.double(),
  fc.integer({ min: -50, max: 50 }).map((n) => n / 10),
  fc.constantFrom(null, "", "2024-05-01", "x"),
  fc.date({ noInvalidDate: false }),
);
const specs = fc.record({ qty: fc.constantFrom("sum" as const, "min" as const), price: fc.constantFrom("avg" as const, "count" as const), when: fc.constantFrom("max" as const, "min" as const) });

describe("useDataGridAggregate after stream writes", () => {
  it("gives the same values, to the last bit, as a fresh read of every row", () => {
    fc.assert(
      fc.property(
        fc.array(fc.tuple(cellValue, cellValue, cellValue), { minLength: 1, maxLength: 30 }),
        fc.array(fc.array(fc.tuple(fc.nat(), fc.constantFrom("qty", "price", "when"), cellValue), { minLength: 1, maxLength: 5 }), { maxLength: 12 }),
        fc.constantFrom("none" as const, "asc" as const, "desc" as const),
        specs,
        (cells, ticks, sort, spec) => {
          const data: Row[] = cells.map(([qty, price, when], i) => ({ id: `r${i}`, qty, price, when }));
          const grid = mount(data, spec);
          if (sort !== "none") act(() => grid.actions.setSortState([{ columnId: "qty", direction: sort }]));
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

  it("reads every row again for a new data array of the same row objects", () => {
    const rows: Row[] = [{ id: "a", qty: 1, price: 1, when: null }, { id: "b", qty: 2, price: 1, when: null }];
    let total: unknown;
    function Inner() {
      total = useDataGridAggregate({ qty: "sum" })["qty"];
      return null;
    }
    const grid = (data: readonly Row[]) => (
      <DataGridProvider data={data} columns={columns} getRowId={(row: Row) => row.id}>
        <Inner />
      </DataGridProvider>
    );
    const { rerender } = render(grid(rows));
    expect(total).toBe(3);
    const changed = rows[1];
    if (!changed) throw new Error("no row b");
    changed.qty = 40;
    rerender(grid([...rows]));
    expect(total).toBe(41);
  });
});
