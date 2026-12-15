import { describe, expect, it } from "vitest";
import { cellTypes, type AnyColumnDef, type FilterSpec } from "@/registry/default/blocks/data-grid/data-grid";
import { dateTimeCellType } from "@/registry/default/blocks/data-grid-date-time/data-grid-date-time";
import { distinctColumnValues, type DistinctValuesInput } from "./distinct-values";
import { fastestRatio } from "@/registry/default/blocks/data-grid/test/perf-budget.test-helper";

const ROWS = 100_000;

const columns = [
  { id: "city", accessorKey: "city", header: "City" },
  { id: "age", accessorKey: "age", header: "Age", type: "number" },
  { id: "status", accessorKey: "status", header: "Status" },
] as AnyColumnDef[];

const filters: FilterSpec[] = [
  { columnId: "age", operator: "gte", value: "10" },
  { columnId: "status", operator: "notEquals", value: "closed" },
  { columnId: "city", operator: "isAnyOf", value: ["ignored"] },
];

function makeInput(cardinality: number): DistinctValuesInput {
  const data = Array.from({ length: ROWS }, (_, i) => ({
    city: `City ${(i * 7919) % cardinality}`,
    age: i % 100,
    status: i % 5 === 0 ? "closed" : "open",
  }));
  return { data, columns, cellTypes: cellTypes as DistinctValuesInput["cellTypes"], filterState: filters };
}

type PlainRow = { city: string; age: number; status: string };

/** The same filter and count mix without the library code. */
function plainCount(data: readonly PlainRow[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const row of data) {
    if (row.age < 10 || row.status === "closed") continue;
    counts.set(row.city, (counts.get(row.city) ?? 0) + 1);
  }
  return counts;
}

/** Fastest runs of the distinct count and of `reference` in turn over fixed rounds. */
function ratioTo(reference: () => unknown, input: DistinctValuesInput, columnId = "city"): number {
  return fastestRatio(() => distinctColumnValues(input, columnId), reference).ratio;
}

describe("distinctColumnValues perf", () => {
  // Under coverage, idle and next to 16 busy processes, clean against a count timed twice: 8.9-11.9 vs 19.3-33.7, 14.3-19.5 vs 31.0-56.7.
  it.each([
    [1_000, 15],
    [10_000, 25],
  ])("counts %i distinct values over 100k rows with two other filters within %i same-run plain counts", (cardinality, bound) => {
    const input = makeInput(cardinality);
    const ratio = ratioTo(() => plainCount(input.data as PlainRow[]), input);
    expect(distinctColumnValues(input, "city").values.length).toBeLessThanOrEqual(cardinality);
    expect(ratio).toBeLessThan(bound);
  }, 60_000);

  it.for([10, 100_000])("measures %i distinct values over 100k rows against a same-run plain count", { timeout: 60_000 }, (cardinality, { annotate }) => {
    const input = makeInput(cardinality);
    const ratio = ratioTo(() => plainCount(input.data as PlainRow[]), input);
    expect(distinctColumnValues(input, "city").values.length).toBeLessThanOrEqual(cardinality);
    // Noted only: at 10 keys clean and a count timed twice left 14% each side (9.5-12.3 vs 16.2-27.1); at 100,000 they overlap (47-80 vs 72-157).
    annotate(`distinct / plain count ${ratio.toFixed(1)}`);
  });

  it("lists the days of a dateTime column with setValues over 100k rows within 52 same-run day counts", () => {
    const DAY_MS = 86_400_000;
    const at = Array.from({ length: ROWS }, (_, i) => new Date(Date.UTC(2026, 0, 1) + (i % 365) * DAY_MS + (i % 1440) * 60_000).toISOString());
    const input: DistinctValuesInput = {
      data: at.map((value) => ({ at: value })),
      columns: [{ id: "at", accessorKey: "at", header: "At", type: "dateTime" }] as AnyColumnDef[],
      cellTypes: { ...cellTypes, dateTime: dateTimeCellType } as DistinctValuesInput["cellTypes"],
      filterState: [],
    };
    const dayCounts = () => {
      const counts = new Map<string, number>();
      for (const value of at) counts.set(value.slice(0, 10), (counts.get(value.slice(0, 10)) ?? 0) + 1);
      return counts;
    };
    const ratio = ratioTo(dayCounts, input, "at");
    expect(distinctColumnValues(input, "at").values).toHaveLength(365);
    // Clean ran 30.8-43.8 and a listing timed twice 62.7-86.7.
    expect(ratio).toBeLessThan(52);
  }, 60_000);
});
