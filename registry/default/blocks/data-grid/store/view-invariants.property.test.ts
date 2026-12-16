import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { FilterNode, FilterSpec, SortSpec } from "../types";
import { createDataGridStore } from "./create-store";
import type { InternalSyncProps } from "./types";

type Row = { id: string; name: string; qty: number | null; day: string | null; done: boolean; tier: string | null };

const RUNS = { seed: 20261206, numRuns: 60 };
const COLUMN_IDS = ["name", "qty", "day", "done", "tier"] as const;
const TIERS = ["gold", "silver", "bronze"];

const columns = [
  { id: "name", header: "Name", accessorKey: "name" },
  { id: "qty", header: "Qty", accessorKey: "qty", type: "number" },
  { id: "day", header: "Day", accessorKey: "day", type: "date" },
  { id: "done", header: "Done", accessorKey: "done", type: "checkbox" },
  { id: "tier", header: "Tier", accessorKey: "tier", type: "select", options: { choices: TIERS.map((value) => ({ value, label: value })) } },
];

const rowArb = fc.record({
  name: fc.constantFrom("", "alpha", "Alpha", "beta", "item 2", "item 10", "Zoë", "zoe", "日本"),
  qty: fc.option(fc.integer({ min: -5, max: 5 }), { nil: null }),
  day: fc.option(fc.constantFrom("2026-01-01", "2026-01-02", "2025-12-31"), { nil: null }),
  done: fc.boolean(),
  tier: fc.option(fc.constantFrom(...TIERS), { nil: null }),
});
// 300 rows reach the keyed sort path, which starts at 256 rows
const dataArb = fc.oneof(fc.array(rowArb, { maxLength: 40 }), fc.array(rowArb, { minLength: 300, maxLength: 320 })).map((rows) =>
  rows.map((row, i): Row => ({ id: `r${i}`, ...row })),
);
const sortArb: fc.Arbitrary<SortSpec[]> = fc.uniqueArray(
  fc.record({ columnId: fc.constantFrom(...COLUMN_IDS), direction: fc.constantFrom("asc" as const, "desc" as const) }),
  { maxLength: 2, selector: (s) => s.columnId },
);
const leafArb: fc.Arbitrary<FilterSpec> = fc.oneof(
  fc.record({ columnId: fc.constant("name"), operator: fc.constantFrom("contains", "startsWith", "equals"), value: fc.constantFrom("a", "item", "alpha", "Z") }),
  fc.record({ columnId: fc.constant("qty"), operator: fc.constantFrom("gt", "lte", "equals"), value: fc.constantFrom("0", "2", "-1") }),
  fc.record({ columnId: fc.constantFrom(...COLUMN_IDS), operator: fc.constantFrom("empty", "notEmpty") }),
  fc.record({ columnId: fc.constant("tier"), operator: fc.constant("isAnyOf"), value: fc.subarray(TIERS, { minLength: 1 }) }),
);

function makeStore(data: readonly Row[]) {
  return createDataGridStore({ defaultData: data, columns, getRowId: (row: Row) => row.id } as unknown as InternalSyncProps);
}

function view(data: readonly Row[], sorts: SortSpec[], filters: FilterNode[] = []): number[] {
  const store = makeStore(data);
  store.getState().actions.setFilterState(filters);
  store.getState().actions.setSortState(sorts);
  return [...store.getState().viewIndex];
}

const range = (n: number) => Array.from({ length: n }, (_, i) => i);
const ascending = (rows: readonly number[]) => [...rows].sort((a, b) => a - b);
const COMPLEMENTS: Record<string, string> = { contains: "notContains", equals: "notEquals", empty: "notEmpty", isAnyOf: "isNoneOf" };

describe("sort invariants", () => {
  it("a sorted view is a permutation of the data rows", () => {
    fc.assert(
      fc.property(dataArb, sortArb, (data, sorts) => {
        expect(ascending(view(data, sorts))).toEqual(range(data.length));
      }),
      RUNS,
    );
  });

  it("keeps rows with identical sort values in data order (stable sort)", () => {
    fc.assert(
      fc.property(dataArb, sortArb, (data, sorts) => {
        const result = view(data, sorts);
        const lastByKey = new Map<string, number>();
        for (const row of result) {
          const key = JSON.stringify(sorts.map((s) => data[row]![s.columnId as keyof Row]));
          const last = lastByKey.get(key);
          if (last !== undefined) expect(row).toBeGreaterThan(last);
          lastByKey.set(key, row);
        }
      }),
      RUNS,
    );
  });

  it("orders a number or date column by value with empty cells last in both directions", () => {
    fc.assert(
      fc.property(dataArb, fc.constantFrom("qty" as const, "day" as const), fc.constantFrom("asc" as const, "desc" as const), (data, columnId, direction) => {
        const values = view(data, [{ columnId, direction }]).map((row) => data[row]![columnId]);
        const firstEmpty = values.indexOf(null);
        if (firstEmpty >= 0) expect(values.slice(firstEmpty).every((v) => v === null)).toBe(true);
        const filled = values.filter((v) => v !== null);
        const expected = [...filled].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
        expect(filled).toEqual(direction === "asc" ? expected : expected.reverse());
      }),
      RUNS,
    );
  });
});

describe("filter invariants", () => {
  it("a filtered view is the subset of rows in data order, and filter then sort equals sort then filter", () => {
    fc.assert(
      fc.property(dataArb, leafArb, sortArb, (data, filter, sorts) => {
        const filtered = view(data, [], [filter]);
        expect(filtered).toEqual(ascending(filtered));
        const kept = new Set(filtered);
        expect(view(data, sorts, [filter])).toEqual(view(data, sorts).filter((row) => kept.has(row)));
      }),
      RUNS,
    );
  });

  it("an and-group is the intersection, an or-group the union, and a not-group the complement", () => {
    fc.assert(
      fc.property(dataArb, leafArb, leafArb, (data, a, b) => {
        const inA = new Set(view(data, [], [a]));
        const inB = new Set(view(data, [], [b]));
        const all = range(data.length);
        expect(view(data, [], [a, b])).toEqual(all.filter((r) => inA.has(r) && inB.has(r)));
        expect(view(data, [], [{ join: "or", filters: [a, b] }])).toEqual(all.filter((r) => inA.has(r) || inB.has(r)));
        expect(view(data, [], [{ join: "and", filters: [a], not: true }])).toEqual(all.filter((r) => !inA.has(r)));
      }),
      RUNS,
    );
  });

  it("an operator and its opposite split the rows in two", () => {
    fc.assert(
      fc.property(dataArb, leafArb, (data, filter) => {
        const opposite = COMPLEMENTS[filter.operator];
        fc.pre(opposite !== undefined && !(filter.columnId === "qty" && filter.operator === "equals"));
        const yes = view(data, [], [filter]);
        const no = view(data, [], [{ ...filter, operator: opposite }]);
        expect(ascending([...yes, ...no])).toEqual(range(data.length));
      }),
      RUNS,
    );
  });
});

describe("group invariants", () => {
  it("group counts sum to the filtered rows, and every expanded leaf sits under the group of its key", () => {
    fc.assert(
      fc.property(dataArb, fc.constantFrom("name", "qty", "done", "tier"), fc.option(leafArb, { nil: undefined }), (data, groupBy, filter) => {
        const store = makeStore(data);
        const actions = store.getState().actions;
        if (filter) actions.setFilterState([filter]);
        const filtered = new Set(store.getState().viewIndex);
        actions.setGroupBy([groupBy]);
        actions.expandAll();
        const { viewIndex, groupLayout } = store.getState();
        const groups = groupLayout?.rows ?? [];
        expect(groups.reduce((sum, g) => sum + g.count, 0)).toBe(filtered.size);
        expect(groupLayout?.leafCount ?? 0).toBe(filtered.size);
        const leaves = viewIndex.filter((entry) => entry >= 0);
        expect(ascending(leaves)).toEqual(ascending([...filtered]));
        let current: (typeof groups)[number] | undefined;
        let seen = 0;
        for (const entry of viewIndex) {
          if (entry < 0) {
            if (current) expect(seen).toBe(current.count);
            current = groups[-entry - 1];
            seen = 0;
            continue;
          }
          seen++;
          const value = data[entry]![groupBy as keyof Row];
          expect(current?.key ?? null).toEqual(value === "" ? null : value);
        }
        if (current) expect(seen).toBe(current.count);
      }),
      RUNS,
    );
  });
});
