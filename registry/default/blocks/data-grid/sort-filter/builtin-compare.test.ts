import { describe, expect, it } from "vitest";
import { cellTypes } from "../cell-types/cell-types";
import { textAccessorFor } from "../store/compute";
import type { CellType } from "../types";
import { buildViewIndex } from "./build-view-index";
import { KEYED_SORT_MIN_ROWS } from "./keyed-sort";

const choices = [
  { value: "a", label: "Zeta" },
  { value: "b", label: "Alpha" },
];

const days = new Map<number, Date>();
const day = (year: number) => days.get(year) ?? days.set(year, new Date(Date.UTC(year, 0, 1))).get(year)!;

// The orders come from running the same rows through v2.1.0.
const CASES: { type: string; values: unknown[]; options?: unknown; asc: unknown[]; desc: unknown[] }[] = [
  { type: "number", values: [3, "10", "9", " 5", 2, -1, null, "1e3"], asc: [-1, 2, 3, " 5", "9", "10", "1e3", null], desc: ["1e3", "10", "9", " 5", 3, 2, -1, null] },
  { type: "checkbox", values: [true, false, 0, 1, "yes", null, "1", "0"], asc: [false, 0, "0", true, 1, "1", "yes", null], desc: ["yes", true, 1, "1", false, 0, "0", null] },
  { type: "date", values: [1700000000000, 5, 300, null], asc: [5, 300, 1700000000000, null], desc: [1700000000000, 300, 5, null] },
  { type: "date", values: [day(2023), day(2021), day(2022), null], asc: [day(2021), day(2022), day(2023), null], desc: [day(2023), day(2022), day(2021), null] },
  { type: "select", values: ["a", "b", 5, 30, true, null, "c"], options: { choices }, asc: [5, 30, "b", "c", true, "a", null], desc: ["a", true, "c", "b", 30, 5, null] },
  { type: "url", values: ["https://b", 5, "https://a", null, true], asc: [5, "https://a", "https://b", true, null], desc: [true, "https://b", "https://a", 5, null] },
];

function sortedValues(type: string, values: unknown[], options: unknown, copies: number, direction: "asc" | "desc"): unknown[] {
  // each value fills a block of rows, so a tie keeps its block together under the stable sort
  const rowCount = copies * values.length;
  const data = Array.from({ length: rowCount }, (_, i) => ({ v: values[Math.floor(i / copies)] }));
  const columns = [{ id: "v", header: "V", accessorKey: "v", type, options }];
  const view = buildViewIndex(rowCount, textAccessorFor(columns as never, data, cellTypes as Record<string, CellType>), { sorts: [{ columnId: "v", direction }], filters: [] });
  const runs: unknown[] = [];
  for (const row of view) if (!Object.is(runs.at(-1), data[row]!.v)) runs.push(data[row]!.v);
  return runs;
}

describe("built-in compare on values of another type", () => {
  it.each(CASES)("sorts a $type column as in 2.1, on the comparator and the keyed path", ({ type, values, options, asc, desc }) => {
    for (const copies of [1, KEYED_SORT_MIN_ROWS]) {
      expect(sortedValues(type, values, options, copies, "asc")).toEqual(asc);
      expect(sortedValues(type, values, options, copies, "desc")).toEqual(desc);
    }
  });
});
