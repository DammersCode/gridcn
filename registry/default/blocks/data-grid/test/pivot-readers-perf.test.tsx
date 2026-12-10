import { describe, expect, it, vi } from "vitest";

import type { GroupKey, ServerGroupLayout, ServerGroupSlot, ServerPivotLayout } from "../group-types";
import type { ServerAggregate } from "../server-spec";
import { computeSearchMatches } from "../store/compute";
import { createDataGridStore } from "../store/create-store";
import type { InternalSyncProps } from "../store/types";
import type { ColumnDef } from "../types";

type Row = { id: string; region: string; year: number; amount: number };

const CI_FACTOR = process.env["CI"] === "true" ? 2 : 1;
const REFERENCE_CELLS = 200_000;
/** The scan budget in same-run references (Intl formatting plus a grouped build, the scan's mix), which load and coverage slow alike. */
const SCAN_BUDGET_REFERENCES = 1.6;

const columns: ColumnDef<Row, unknown>[] = [
  { id: "region", header: "Region", accessorKey: "region" },
  { id: "year", header: "Year", accessorKey: "year", type: "number" },
  { id: "amount", header: "Amount", accessorKey: "amount", type: "number", aggregate: "sum" },
];

const SUM: ServerAggregate = { columnId: "amount", reducer: "sum" };

const held = (keys: readonly GroupKey[], values: readonly ServerAggregate[] = [SUM]): ServerPivotLayout => ({
  columnId: "year",
  values,
  columns: keys.flatMap((key) => values.map((_, valueIndex) => ({ path: [key], valueIndex }))),
  omitted: 0,
});

const slot = (viewRow: number, key: string, cells?: readonly number[]): ServerGroupSlot => ({
  viewRow,
  path: [{ columnId: "region", key }],
  count: 2,
  childCount: 0,
  ...(cells ? { pivotCells: Float64Array.from(cells) } : null),
});

function make(layout: ServerGroupLayout, extra: Record<string, unknown> = {}) {
  const onDataChange = vi.fn();
  const props = {
    data: layout.rows.map(() => undefined),
    columns,
    getRowId: (_r: Row, i: number) => `slot-${i}`,
    groupBy: ["region"],
    groupLayout: layout,
    enableRowSelection: true,
    onDataChange,
    ...extra,
  } as unknown as InternalSyncProps;
  const store = createDataGridStore(props);
  return { store, state: () => store.getState(), onDataChange };
}

describe("find and replace", () => {
  it("scans 1,000 × 200 pivot cells within 100 ms or 1.6 same-run reference workloads, never over 300 ms", async ({ annotate }) => {
    const keys = Array.from({ length: 200 }, (_, i) => 2000 + i);
    const rows = Array.from({ length: 1_000 }, (_, row) => slot(row, `g${row}`, keys.map((_, col) => (row === 999 && col === 199 ? 987_654.25 : row * 7 + col))));
    const { state } = make({ rows, leafCount: 2_000, pivot: held(keys) });
    const s = state();
    expect(s.visibleColumns).toHaveLength(201);
    const groupRows: Row[] = Array.from({ length: 100_000 }, (_, i) => ({ id: `r${i}`, region: `a${i % 40}`, year: 2000 + (i % 25), amount: i % 100 }));
    const format = new Intl.NumberFormat("en-US");
    let scanMs = Infinity;
    let formatMs = Infinity;
    let buildMs = Infinity;
    let found: ReturnType<typeof computeSearchMatches> | undefined;
    for (let i = 0; i < 5; i++) {
      let start = performance.now();
      found = computeSearchMatches(s, { searchText: "987,654.25" });
      scanMs = Math.min(scanMs, performance.now() - start);
      start = performance.now();
      for (let n = 0; n < REFERENCE_CELLS; n++) format.format(n * 1.25);
      formatMs = Math.min(formatMs, performance.now() - start);
      start = performance.now();
      createDataGridStore({ defaultData: groupRows, columns, getRowId: (r: Row) => r.id, defaultGroupBy: ["region", "year"] } as unknown as InternalSyncProps);
      buildMs = Math.min(buildMs, performance.now() - start);
    }
    expect(found!.searchMatches).toEqual([{ row: 999, columnId: s.visibleColumns[200]!.id }]);
    const budget = Math.min(CI_FACTOR * 300, Math.max(CI_FACTOR * 100, SCAN_BUDGET_REFERENCES * (formatMs + buildMs)));
    await annotate(`pivot search scan: ${scanMs.toFixed(1)} ms, budget ${budget.toFixed(0)} ms; reference ${formatMs.toFixed(1)} + ${buildMs.toFixed(1)} ms`);
    expect(scanMs).toBeLessThan(budget);
  });
});
