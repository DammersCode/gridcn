import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { createDataGridStore } from "./create-store";
import type { DataGridStoreState, InternalSyncProps } from "./types";

type Row = { id: string; city: string; team: string; qty: number | null; day: string; label: string };

const columns = [
  { id: "city", header: "City", accessorKey: "city", type: "text" },
  { id: "team", header: "Team", accessorKey: "team", type: "text" },
  { id: "qty", header: "Qty", accessorKey: "qty", type: "number", aggregate: "sum" },
  { id: "mean", header: "Mean", accessorKey: "qty", type: "number", aggregate: "avg" },
  { id: "day", header: "Day", accessorKey: "day", type: "date", aggregate: "max" },
  // derived from qty: a write to qty never names this column
  { id: "half", header: "Half", accessorFn: (row: Row) => (row.qty ?? 0) * 0.5, aggregate: "sum" },
  { id: "label", header: "Label", accessorKey: "label", type: "text" },
];
const COUNT = 60;
// Quarters add up without rounding: a tick and a build sum an outer group in different orders.
const rowsOf = (): Row[] => Array.from({ length: COUNT }, (_, i) => ({ id: `r${i}`, city: `c${i % 3}`, team: `t${i % 4}`, qty: i % 7 === 0 ? null : i * 0.25, day: `2024-01-${String(1 + (i % 28)).padStart(2, "0")}`, label: "" }));

const grouped = (data: readonly Row[], filtered: boolean) =>
  createDataGridStore({
    defaultData: data,
    columns,
    getRowId: (row: Row) => row.id,
    defaultGroupBy: ["city", "team"],
    ...(filtered ? { defaultFilterState: [{ columnId: "team", operator: "notEquals", value: "t1" }] } : {}),
  } as unknown as InternalSyncProps); // the test rows are erased at the store boundary

const aggregatesOf = (s: DataGridStoreState) => s.groupLayout?.rows.map((node) => [node.id, node.count, { ...node.aggregates }]);

const patch = fc.record({
  rowId: fc.nat(COUNT - 1).map((i) => `r${i}`),
  cell: fc.oneof(
    fc.record({ columnId: fc.constantFrom("qty", "mean"), value: fc.oneof(fc.integer({ min: -4_000, max: 4_000 }).map((n) => n / 4), fc.constantFrom(null, -0, Number.NaN)) }),
    fc.record({ columnId: fc.constant("label"), value: fc.constantFrom("a", "b") }),
    fc.record({ columnId: fc.constant("day"), value: fc.constantFrom("2023-12-31", "2024-02-29", "") }),
  ),
});

describe("group aggregates over many ticks", () => {
  it("equal the aggregates of a grid that mounts with the written rows", () => {
    fc.assert(
      fc.property(fc.array(fc.array(patch, { minLength: 1, maxLength: 12 }), { minLength: 1, maxLength: 8 }), fc.boolean(), (ticks, filtered) => {
        const store = grouped(rowsOf(), filtered);
        for (const tick of ticks) store.getState().actions.updateCells(tick.map(({ rowId, cell }) => ({ rowId, ...cell })), { source: "stream", reorder: "never" });
        const fresh = grouped(store.getState().data as Row[], filtered);
        // A tick on `day` alone leaves the sum over `half` as it was, so a last write to qty brings every group up to date.
        const last = Array.from({ length: COUNT }, (_, i) => ({ rowId: `r${i}`, columnId: "qty", value: i + 0.25 }));
        for (const grid of [store, fresh]) grid.getState().actions.updateCells(last, { source: "stream", reorder: "never" });
        expect(aggregatesOf(store.getState())).toEqual(aggregatesOf(grouped(store.getState().data as Row[], filtered).getState()));
        expect(aggregatesOf(store.getState())).toEqual(aggregatesOf(fresh.getState()));
      }),
      { numRuns: 80 },
    );
  });

  it("read again only the written rows once two ticks in a row touched most groups", () => {
    let reads = 0;
    const counting = columns.map((column) => (column.id === "half" ? { ...column, accessorFn: (row: Row) => (reads++, (row.qty ?? 0) * 0.5) } : column));
    const store = createDataGridStore({ defaultData: rowsOf(), columns: counting, getRowId: (row: Row) => row.id, defaultGroupBy: ["city"] } as unknown as InternalSyncProps); // the test rows are erased at the store boundary
    const tick = (columnId: string, value: unknown) => store.getState().actions.updateCells([0, 1, 2].map((i) => ({ rowId: `r${i}`, columnId, value })), { source: "stream" });
    tick("qty", 1);
    tick("qty", 2);
    reads = 0;
    tick("team", "t9");
    // the kept numbers follow a write that names no aggregate column
    expect(reads).toBe(3);
    reads = 0;
    tick("qty", 3);
    // each written row, and the lowest and the highest row of each of the 3 groups
    expect(reads).toBe(9);
  });
});
