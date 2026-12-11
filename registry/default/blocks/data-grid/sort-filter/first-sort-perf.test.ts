import { describe, expect, it } from "vitest";
import { cellTypes } from "../cell-types/cell-types";
import { computeViewIndex } from "../store/compute";
import type { AnyColumnDef } from "../store/types";
import type { CellType, SortSpec } from "../types";
import { sortCollator } from "./sort-collator";

const column: AnyColumnDef = { id: "name", header: "Name", accessorKey: "name", type: "text" };
const types = cellTypes as unknown as Record<string, CellType>;
const asc: SortSpec[] = [{ columnId: "name", direction: "asc" }];
const LOCALES_PER_ROUND = 8;
const ROUNDS = 7;

describe("the first text sort under a sort locale", () => {
  it("costs about what a repeat sort costs when the column holds few distinct texts", () => {
    const names = Array.from({ length: 25 }, (_, i) => `Person ${String.fromCharCode(65 + i)}`);
    const data = Array.from({ length: 1000 }, (_, i) => ({ name: names[(i * 7) % names.length] }));
    const sortAll = (locales: readonly string[]) => {
      const start = performance.now();
      for (const locale of locales) computeViewIndex(data, [column], asc, [], undefined, types, null, locale);
      return performance.now() - start;
    };
    sortAll(["en-US", "en-US"]);
    let ratio = Infinity;
    for (let round = 0; round < ROUNDS; round++) {
      // a private-use subtag gives each round new collators, so every first sort meets a collator it has not seen
      const locales = Array.from({ length: LOCALES_PER_ROUND }, (_, i) => `de-DE-x-r${round}n${i}`);
      // the collators are built outside the timing: only the per-collator work of the sort itself counts
      for (const locale of locales) sortCollator(locale).compare("a", "b");
      const firstMs = sortAll(locales);
      ratio = Math.min(ratio, firstMs / sortAll(locales));
    }
    expect(ratio).toBeLessThan(1.6);
  });
});
