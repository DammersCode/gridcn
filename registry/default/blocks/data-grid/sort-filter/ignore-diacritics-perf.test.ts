import { describe, expect, it } from "vitest";
import { buildViewIndex, IGNORE_DIACRITICS, type CellAccessor } from "./build-view-index";
import { fastestRatio } from "../test/perf-budget.test-helper";
import type { FilterSpec } from "../types";

/** A contains filter over 100k rows with `ignoreDiacritics`, against the same filter without it; measured 1.35x and 5.1x. */

const ROW_COUNT = 100_000;
const ascii = Array.from({ length: ROW_COUNT }, (_, i) => `customer ${i} jose`);
const accented = Array.from({ length: ROW_COUNT }, (_, i) => `clienté ${i} José`);

const accessorOf = (texts: readonly string[]): CellAccessor => ({ getText: (row) => texts[row] ?? "" });
const plain: FilterSpec = { columnId: "name", operator: "contains", value: "jose" };
const folding = { ...plain, [IGNORE_DIACRITICS]: true } as FilterSpec;
const build = (texts: readonly string[], filter: FilterSpec) => () => buildViewIndex(texts.length, accessorOf(texts), { sorts: [], filters: [filter] });

describe("ignoreDiacritics filter cost (100k rows)", () => {
  it.each([
    { name: "ASCII text skips the fold", texts: ascii, bound: 2 },
    { name: "accented text folds each cell", texts: accented, bound: 8 },
  ])("$name", ({ texts, bound }) => {
    const { ratio } = fastestRatio(build(texts, folding), build(texts, plain), bound);
    expect(ratio).toBeLessThan(bound);
  });
});
