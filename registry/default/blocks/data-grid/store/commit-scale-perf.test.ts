import { describe, expect, it } from "vitest";
import type { ColumnDef } from "../types";
import { cellTypes } from "../cell-types/cell-types";
import { computeDeleteBatch, computeDuplicateBatch } from "./commit";
import type { DataGridStoreState } from "./types";
import { pairedMedian } from "@/registry/default/blocks/data-grid/test/perf-budget.test-helper";

type Row = { id: string; name: string; age: number; locked: string };

const columns: readonly ColumnDef<Row, unknown>[] = [
  { id: "name", header: "Name", accessorKey: "name" },
  { id: "age", header: "Age", accessorKey: "age", type: "number" },
  { id: "locked", header: "Locked", accessorKey: "locked", readOnly: true },
];

function rows(): Row[] {
  return [
    { id: "1", name: "Charlie", age: 30, locked: "orig" },
    { id: "2", name: "Alice", age: 25, locked: "orig" },
    { id: "3", name: "Bob", age: 40, locked: "orig" },
  ];
}

function fakeState(overrides: Partial<DataGridStoreState> = {}): DataGridStoreState {
  const data = overrides.data ?? rows();
  return {
    data,
    columns,
    visibleColumns: columns,
    viewIndex: data.map((_, i) => i),
    getRowId: (row: Row) => row.id,
    cellTypes: cellTypes as unknown as DataGridStoreState["cellTypes"],
    ...overrides,
  } as unknown as DataGridStoreState;
}

describe("row batches in one pass", () => {
  it("deletes and duplicates every second row in linear time: 4 times the rows take less than 12 times as long", () => {
    const batchesOf = (count: number) => {
      const data = Array.from({ length: count }, (_, i) => ({ id: `r${i}`, name: "", age: i, locked: "" }));
      const every2nd = Array.from({ length: count / 2 }, (_, i) => i * 2);
      const s = fakeState({ data, duplicateRow: () => undefined });
      const copies = new Map<number, unknown>(every2nd.map((i) => [i, { id: `r${i}-copy` }]));
      return { remove: () => computeDeleteBatch(s, every2nd), duplicate: () => computeDuplicateBatch(s, every2nd, copies) };
    };
    const small = batchesOf(25_000);
    const large = batchesOf(100_000);
    // Linear work grows 4 times (idle runs measured 4.7-5.8, a full compiled run up to 9.6); a splice per row grows 16 times.
    expect(pairedMedian(small.remove, large.remove, (smallMs, largeMs) => largeMs / smallMs, 7)).toBeLessThan(12);
    expect(pairedMedian(small.duplicate, large.duplicate, (smallMs, largeMs) => largeMs / smallMs, 7)).toBeLessThan(12);
  });
});
