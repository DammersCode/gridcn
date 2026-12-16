import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { aggregateValues } from "../aggregate";
import type { AggregateReducer } from "../group-types";
import { groupKeyOf } from "../store/group-state";
import { buildGroupTree, type GroupBucket } from "./build-group-view";
import type { CellAccessor } from "./build-view-index";

const RUNS = { seed: 20261207, numRuns: 300 };

type Row = Record<string, unknown>;

const key = fc.constantFrom("a", "b", "B", "", null);
const value = fc.oneof(fc.double(), fc.constantFrom(0, -0, 1, NaN, Infinity, null, undefined, "", "x", "2024-05-01", "2023-01-01T10:00:00Z", 0.1, 0.2, 0.3, 1e16));
const row = fc.record({ g1: key, g2: key, sum: value, avg: value, min: value, max: value, count: value, fn: value });

const reducers: Record<string, AggregateReducer> = { sum: "sum", avg: "avg", min: "min", max: "max", count: "count", fn: (values) => [...values] };
const aggregates = Object.entries(reducers).map(([columnId, reducer]) => ({ columnId, reducer }));

describe("group build aggregates (property)", () => {
  it("gives each group what aggregateValues gives over its rows in leaf order", () => {
    const data = fc.array(row, { maxLength: 80 }).chain((rows) => fc.tuple(fc.constant(rows), fc.shuffledSubarray(rows.map((_, i) => i))));
    fc.assert(
      fc.property(data, ([rows, leaves]) => {
        const valueAt = (r: number, c: string): unknown => (rows[r] as Row)[c];
        const accessor: CellAccessor = { getText: (r, c) => String(valueAt(r, c)), getValue: valueAt };
        const tree = buildGroupTree({ leaves, accessor, groupBy: ["g1", "g2"], aggregates, rowAt: (r) => rows[r] });
        let groupedLeaves = 0;
        const check = (buckets: readonly GroupBucket[], members: readonly number[]): void => {
          for (const bucket of buckets) {
            const own = members.filter((r) => groupKeyOf(valueAt(r, bucket.node.columnId)) === bucket.node.key);
            expect(bucket.node.count).toBe(own.length);
            for (const [columnId, reducer] of Object.entries(reducers)) {
              const expected = aggregateValues(reducer, own.map((r) => valueAt(r, columnId)), own.map((r) => rows[r]));
              if (typeof reducer === "function") expect(bucket.node.aggregates?.[columnId]).toEqual(expected);
              else expect(bucket.node.aggregates?.[columnId], `${bucket.node.id} ${columnId}`).toBe(expected);
            }
            if (bucket.groups) check(bucket.groups, own);
            else {
              expect(bucket.leaves).toEqual(own);
              groupedLeaves += own.length;
            }
          }
        };
        check(tree!.roots, leaves);
        expect(groupedLeaves).toBe(leaves.length);
      }),
      RUNS,
    );
  });
});
