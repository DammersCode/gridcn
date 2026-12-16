import { vi, describe, expect, it } from "vitest";
import { cellTypes } from "../cell-types/cell-types";
import { computeViewIndex } from "../store/compute";
import { textAccessorFor } from "../store/text-accessor";
import type { AnyColumnDef } from "../store/types";
import type { CellType, FilterNode, SortSpec } from "../types";
import { buildViewIndex } from "./build-view-index";
import { updateViewIndex } from "./incremental-view-index";

// enumerating every case takes seconds under coverage in a full run
vi.setConfig({ testTimeout: 60_000 });

const types = cellTypes as unknown as Record<string, CellType>;
const columns: AnyColumnDef[] = [
  { id: "text", header: "Text", accessorKey: "value", type: "text" },
  { id: "number", header: "Number", accessorKey: "value", type: "number" },
  { id: "untyped", header: "Untyped", accessorKey: "value" },
];

function tuples<T>(items: readonly T[], length: number): T[][] {
  return length === 0 ? [[]] : tuples(items, length - 1).flatMap((head) => items.map((item) => [...head, item]));
}

type Touched = { one: number; few: number; many: number };

/**
 * For every pair of value lists over `domain`, patches the view of the first into the view of the second and
 * compares it with a full build. `padTo` also reports unchanged rows as touched, up to that many rows.
 */
function expectPatchesMatchRebuild(domain: readonly unknown[], rowCount: number, sorts: SortSpec[], filters: FilterNode[], padTo = 0): Touched {
  const opts = { sorts, filters };
  const states = tuples(domain, rowCount).map((values) => {
    const accessor = textAccessorFor(columns, values.map((value) => ({ value })), types);
    return { values, accessor, view: buildViewIndex(rowCount, accessor, opts) };
  });
  const seen: Touched = { one: 0, few: 0, many: 0 };
  for (const before of states) {
    const frozen = before.view.join();
    for (const after of states) {
      const changed = after.values.flatMap((value, row) => (Object.is(value, before.values[row]) ? [] : [row]));
      const padded = [...changed];
      for (let row = rowCount - 1; row >= 0 && padded.length < padTo; row--) if (!changed.includes(row)) padded.push(row);
      for (const touched of padded.length > changed.length ? [changed, padded] : [changed]) {
        const result = updateViewIndex(before.view, touched, after.accessor, opts).viewIndex;
        if (result?.join() !== after.view.join()) {
          throw new Error(`${JSON.stringify(before.values)} -> ${JSON.stringify(after.values)}, touched ${touched}: patched ${result?.join()}, rebuilt ${after.view.join()}`);
        }
        if (touched.length === 1) seen.one++;
        else if (touched.length <= 4) seen.few++;
        else if (touched.length > 4) seen.many++;
      }
    }
    if (before.view.join() !== frozen) throw new Error(`the patch wrote to the previous view of ${JSON.stringify(before.values)}`);
  }
  return seen;
}

const asc = (columnId: string): SortSpec[] => [{ columnId, direction: "asc" }];
const desc = (columnId: string): SortSpec[] => [{ columnId, direction: "desc" }];

describe("updateViewIndex gives the view of a full build (every value list, every patch between two of them)", () => {
  it.each([["asc", asc("text")], ["desc", desc("text")]] as const)("6 rows over '', a, b sorted %s: one, a few, and five or more touched rows", (_, sorts) => {
    const seen = expectPatchesMatchRebuild(["", "a", "b"], 6, [...sorts], [], 5);
    expect(seen.one).toBeGreaterThan(0);
    expect(seen.few).toBeGreaterThan(0);
    // five or six touched rows take the merge path, with one untouched row or none
    expect(seen.many).toBeGreaterThan(729 * 729 - 1);
  });

  it.each([["asc", asc("text")], ["desc", desc("text")], ["unsorted", []]] as const)("4 rows over '', a, A, b %s, with a filter that a patch can enter and leave", (_, sorts) => {
    const filters: FilterNode[] = [{ columnId: "text", operator: "notEquals", value: "b" }];
    expectPatchesMatchRebuild(["", "a", "A", "b"], 4, [...sorts], filters);
    expectPatchesMatchRebuild(["", "a", "A", "b"], 4, [...sorts], []);
  });

  it.each([["asc", asc("text")], ["desc", desc("text")]] as const)("5 rows over '', a, b sorted %s with a filter, five touched rows: rows enter and leave the view on the merge path", (_, sorts) => {
    const seen = expectPatchesMatchRebuild(["", "a", "b"], 5, [...sorts], [{ columnId: "text", operator: "notEquals", value: "b" }], 5);
    expect(seen.many).toBeGreaterThan(243 * 243 - 1);
  });

  it.each([["number", "asc"], ["number", "desc"], ["untyped", "asc"], ["untyped", "desc"]] as const)("a %s column that holds null, numbers, NaN, and text, sorted %s", (columnId, direction) => {
    const sorts: SortSpec[] = [{ columnId, direction }];
    expectPatchesMatchRebuild(columnId === "number" ? [null, 1, 2, Number.NaN] : [null, 1, Number.NaN, "x"], 4, sorts, []);
    const seen = expectPatchesMatchRebuild(columnId === "number" ? [1, 2, Number.NaN] : [1, Number.NaN, "x"], 5, sorts, [], 5);
    expect(seen.many).toBeGreaterThan(0);
  });
});

describe("a number column that holds an infinite value", () => {
  const viewOf = (values: readonly number[]) => computeViewIndex(values.map((value) => ({ value })), columns, asc("number"), [], undefined, types).map((row) => values[row]);

  it("orders finite numbers of any magnitude by value", () => {
    expect(viewOf([1e308, 0, -1e308, 5, -5])).toEqual([-1e308, -5, 0, 5, 1e308]);
  });

  it("orders -Infinity before every finite number", () => {
    expect(viewOf([-5, Number.NEGATIVE_INFINITY, 0])).toEqual([Number.NEGATIVE_INFINITY, -5, 0]);
  });

  it.each(["asc", "desc"] as const)("orders both infinities by value %s, on the comparator path and on the keyed path past 256 rows", (direction) => {
    const sortedView = (values: readonly number[]) => computeViewIndex(values.map((value) => ({ value })), columns, [{ columnId: "number", direction }], [], undefined, types).map((row) => values[row]);
    const byValue = (values: readonly number[]) => [...values].sort((x, y) => (direction === "asc" ? x - y : y - x) || 0);
    const few = [3, Number.POSITIVE_INFINITY, -5, Number.NEGATIVE_INFINITY, 1e308, 0];
    expect(sortedView(few)).toEqual(byValue(few));
    const many = Array.from({ length: 300 }, (_, i) => (i % 7 === 0 ? Number.NEGATIVE_INFINITY : i % 11 === 0 ? Number.POSITIVE_INFINITY : (i * 37) % 101 - 50));
    expect(sortedView(many)).toEqual(byValue(many));
  });
});
