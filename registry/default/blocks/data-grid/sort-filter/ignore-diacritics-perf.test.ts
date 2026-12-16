import { afterEach, describe, expect, it, vi } from "vitest";
import { buildViewIndex, IGNORE_DIACRITICS, type CellAccessor } from "./build-view-index";
import type { FilterSpec } from "../types";

/** A contains filter over 100k rows with `ignoreDiacritics`: counts the Unicode folds, since a timed ratio moved more under load than the fold costs. */

const ROW_COUNT = 100_000;
const ascii = Array.from({ length: ROW_COUNT }, (_, i) => `customer ${i} jose`);
const accented = Array.from({ length: ROW_COUNT }, (_, i) => `clienté ${i} José`);

const accessorOf = (texts: readonly string[]): CellAccessor => ({ getText: (row) => texts[row] ?? "" });
const plain: FilterSpec = { columnId: "name", operator: "contains", value: "jose" };
const folding = { ...plain, [IGNORE_DIACRITICS]: true } as FilterSpec;
const build = (texts: readonly string[], filter: FilterSpec) => () => buildViewIndex(texts.length, accessorOf(texts), { sorts: [], filters: [filter] });

afterEach(() => vi.restoreAllMocks());

describe("ignoreDiacritics filter cost (100k rows)", () => {
  it.each([
    { name: "ASCII text skips the fold", texts: ascii, folds: 0 },
    { name: "accented text folds each cell once", texts: accented, folds: ROW_COUNT },
  ])("$name", ({ texts, folds }) => {
    const normalize = vi.spyOn(String.prototype, "normalize");
    expect(build(texts, folding)()).toHaveLength(ROW_COUNT);
    const calls = normalize.mock.calls.length;
    normalize.mockRestore();
    expect(calls).toBe(folds);
  });
});
