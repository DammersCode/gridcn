import { describe, expect, it } from "vitest";
import { buildColumnGroupModel, computeHeaderRows } from "./columns/column-groups";
import { buildPivotColumns } from "./pivot-columns";
import type { ColumnDef } from "./types";

const KEYS = 50;
const values = [
  { columnId: "a", reducer: "sum" },
  { columnId: "b", reducer: "avg" },
  { columnId: "c", reducer: "max" },
  { columnId: "d", reducer: "count" },
] as const;
const source: ColumnDef<unknown>[] = ["region", "year", "a", "b", "c", "d"].map((id) => ({ id, header: id, type: "number" }));
const labels = { empty: "(empty)", value: (reducer: string, column: string) => `${reducer} of ${column}`, columnName: (key: string, value: string) => `${key}, ${value}` };
const pivotOf = (keys: number) => ({
  columnId: "year",
  values,
  columns: Array.from({ length: keys }, (_, key) => values.map((_, valueIndex) => ({ path: [2000 + key], valueIndex }))).flat(),
  omitted: 0,
});

function fastest(fn: () => void, iterations = 5, warmup = 2): number {
  for (let i = 0; i < warmup; i++) fn();
  let best = Infinity;
  for (let i = 0; i < iterations; i++) {
    const start = performance.now();
    fn();
    best = Math.min(best, performance.now() - start);
  }
  return best;
}

function build(pivot = pivotOf(KEYS)) {
  const { columns, groups } = buildPivotColumns(pivot, source, labels);
  const visible = [{ id: "region" }, ...columns];
  return computeHeaderRows(visible, buildColumnGroupModel(groups, visible.map((c) => c.id)));
}

describe("buildPivotColumns perf", () => {
  it("builds 200 columns and their header rows in about 10x the time of 20", () => {
    expect(build()[0]).toHaveLength(KEYS);
    const small = pivotOf(KEYS / 10);
    const large = pivotOf(KEYS);
    const tenBuilds = (pivot: typeof small) => () => {
      for (let i = 0; i < 10; i++) build(pivot);
    };
    const smallMs = fastest(tenBuilds(small), 15);
    const largeMs = fastest(tenBuilds(large), 15);
    // Idle runs measured 5x; a scan of every column path per column measured 17x.
    expect(largeMs / smallMs, `20 columns ${smallMs.toFixed(3)} ms, 200 columns ${largeMs.toFixed(3)} ms`).toBeLessThan(10);
  });
});
