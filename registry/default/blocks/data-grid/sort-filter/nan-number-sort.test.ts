import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { cellTypes } from "../cell-types/cell-types";
import { computeViewIndex, textAccessorFor } from "../store/compute";
import type { AnyColumnDef } from "../store/types";
import type { CellType, SortSpec } from "../types";
import { buildViewIndex } from "./build-view-index";
import { KEYED_SORT_MIN_ROWS } from "./keyed-sort";
import { withSortLocale } from "./sort-collator";
import { bestMs } from "@/registry/default/blocks/data-grid/test/perf-budget.test-helper";

type Cell = number | null;
type Row = { value: Cell };

const column: AnyColumnDef = { id: "value", header: "Value", accessorKey: "value", type: "number" };
const types = cellTypes as unknown as Record<string, CellType>;

const viewOf = (values: readonly Cell[], direction: SortSpec["direction"], locale?: string): number[] => {
  const data: Row[] = values.map((value) => ({ value }));
  return computeViewIndex(data, [column], [{ columnId: "value", direction }], [], undefined, types, null, locale);
};

/** The comparator-chain sort: the same accessor without keyed-sort readers. */
const comparatorViewOf = (values: readonly Cell[], direction: SortSpec["direction"], locale: string): number[] => {
  const data: Row[] = values.map((value) => ({ value }));
  const accessor = { ...textAccessorFor([column], data, types), sortKeys: undefined };
  return withSortLocale(locale, () => buildViewIndex(data.length, accessor, { sorts: [{ columnId: "value", direction }], filters: [] }));
};

describe("a number column that holds NaN", () => {
  it("sorts NaN after the numbers, first when descending, and the empty cells last", () => {
    const values = [3, Number.NaN, 1, null, 2, Number.NaN];
    const label = (index: number) => values[index]!;
    expect(viewOf(values, "asc").map(label)).toEqual([1, 2, 3, Number.NaN, Number.NaN, null]);
    expect(viewOf(values, "desc").map(label)).toEqual([Number.NaN, Number.NaN, 3, 2, 1, null]);
  });

  it.each(["en-US", "sv", "de", "tr", "ar"])("orders as the comparator does in %s, below and above the keyed threshold", (locale) => {
    const entry = fc.oneof({ weight: 5, arbitrary: fc.integer({ min: -30, max: 30 }) }, { weight: 2, arbitrary: fc.double({ min: -1e6, max: 1e6, noNaN: true }) }, { weight: 2, arbitrary: fc.constant(Number.NaN) }, { weight: 1, arbitrary: fc.constant(null) });
    const size = fc.constantFrom(KEYED_SORT_MIN_ROWS - 1, KEYED_SORT_MIN_ROWS, KEYED_SORT_MIN_ROWS + 300);
    fc.assert(
      fc.property(size.chain((n) => fc.array(entry, { minLength: n, maxLength: n })), fc.constantFrom("asc" as const, "desc" as const), (values, direction) => {
        expect(viewOf(values, direction, locale)).toEqual(comparatorViewOf(values, direction, locale));
      }),
      { numRuns: 25 },
    );
  });

  it("sorts as fast as the same column with empty cells in place of the NaN", () => {
    const count = 100_000;
    const plain = Array.from({ length: count }, (_, i) => ((i * 7919) % 1009) - 500);
    const withNaN = plain.map((value, i): Cell => (i % 50 === 0 ? Number.NaN : value));
    const withNull = plain.map((value, i): Cell => (i % 50 === 0 ? null : value));
    const time = (values: Cell[]) => {
      const data: Row[] = values.map((value) => ({ value }));
      return bestMs(() => computeViewIndex(data, [column], [{ columnId: "value", direction: "asc" }], [], undefined, types), 5);
    };
    expect(time(withNaN)).toBeLessThan(time(withNull) * 3);
  });
});
