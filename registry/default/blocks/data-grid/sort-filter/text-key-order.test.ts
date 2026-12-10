import { describe, expect, it } from "vitest";
import { cellTypes } from "../cell-types/cell-types";
import { computeViewIndex } from "../store/compute";
import type { AnyColumnDef } from "../store/types";
import type { CellType, SortSpec } from "../types";
import { KEYED_SORT_MIN_ROWS } from "./keyed-sort";
import { pairedMedian } from "@/registry/default/blocks/data-grid/test/perf-budget.test-helper";

const column: AnyColumnDef = { id: "name", header: "Name", accessorKey: "name", type: "text" };
const types = cellTypes as unknown as Record<string, CellType>;
const asc: SortSpec[] = [{ columnId: "name", direction: "asc" }];
const viewOf = (names: readonly string[], sorts: SortSpec[], locale?: string) => computeViewIndex(names.map((name) => ({ name })), [column], sorts, [], undefined, types, null, locale);

describe("keyed text sort of input that is already ordered", () => {
  const ascending = Array.from({ length: KEYED_SORT_MIN_ROWS * 4 }, (_, i) => `item ${i * 3}`);
  const indices = ascending.map((_, i) => i);

  it("keeps ascending input in place and reverses descending input, in both directions", () => {
    const descending = [...ascending].reverse();
    expect(viewOf(ascending, asc)).toEqual(indices);
    expect(viewOf(descending, asc)).toEqual([...indices].reverse());
    expect(viewOf(descending, [{ columnId: "name", direction: "desc" }])).toEqual(indices);
  });

  it("keeps equal texts in data order inside descending input", () => {
    const names = ["b", "b", "a", "a"].flatMap((name) => Array.from({ length: KEYED_SORT_MIN_ROWS }, () => name));
    const view = viewOf(names, asc);
    expect(view.slice(0, KEYED_SORT_MIN_ROWS * 2)).toEqual(Array.from({ length: KEYED_SORT_MIN_ROWS * 2 }, (_, i) => KEYED_SORT_MIN_ROWS * 2 + i));
  });

  it.each(["en", "sv", "de", "tr", "es"])("orders accented and mixed-case texts as the %s collator does, in any input order", (locale) => {
    const words = ["Zebra", "zebra", "Åsa", "asa", "Ärlig", "arlig", "Öl", "ol", "Ünal", "unal", "Çay", "cay", "Ñandú", "nandu", "straße", "STRASSE", "Item 10", "item 9"];
    const pool = Array.from({ length: KEYED_SORT_MIN_ROWS * 2 }, (_, i) => `${words[i % words.length]} ${i % 7}`);
    const collator = new Intl.Collator(locale, { numeric: true, sensitivity: "base" });
    const inputs = [[...pool].sort(collator.compare).reverse(), [...pool].sort(collator.compare), pool];
    for (const names of inputs) {
      const expected = names.map((_, i) => i).sort((a, b) => collator.compare(names[a]!, names[b]!) || a - b);
      expect(viewOf(names, asc, locale)).toEqual(expected);
    }
  });

  it("sorts descending input faster than the same texts in a shuffled order", () => {
    const count = 60_000;
    const names = Array.from({ length: count }, (_, i) => `Person ${i}`);
    const shuffled = names.map((name, i) => names[(i * 40_009) % count]!);
    const descending = [...names].sort((a, b) => b.localeCompare(a, "en", { numeric: true }));
    const sortOf = (list: string[]) => {
      const data = list.map((name) => ({ name }));
      return () => computeViewIndex(data, [column], asc, [], undefined, types);
    };
    expect(pairedMedian(sortOf(descending), sortOf(shuffled), (descendingMs, shuffledMs) => descendingMs / shuffledMs)).toBeLessThan(0.75);
  });
});
