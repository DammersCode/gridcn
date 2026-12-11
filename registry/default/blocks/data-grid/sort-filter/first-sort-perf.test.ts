import { describe, expect, it } from "vitest";
import { cellTypes } from "../cell-types/cell-types";
import { computeViewIndex } from "../store/compute";
import type { AnyColumnDef } from "../store/types";
import type { CellType, SortSpec } from "../types";
import { sortCollator } from "./sort-collator";

const column: AnyColumnDef = { id: "name", header: "Name", accessorKey: "name", type: "text" };
const types = cellTypes as unknown as Record<string, CellType>;
const asc: SortSpec[] = [{ columnId: "name", direction: "asc" }];
const LOCALES = ["de-DE", "fr-FR", "es-ES", "it-IT", "nl-NL", "pt-PT", "pl-PL", "cs-CZ"];

describe("the first text sort under a sort locale", () => {
  it("costs about what a repeat sort costs when the column holds few distinct texts", () => {
    const names = Array.from({ length: 25 }, (_, i) => `Person ${String.fromCharCode(65 + i)}`);
    const data = Array.from({ length: 1000 }, (_, i) => ({ name: names[(i * 7) % names.length] }));
    const sortUnder = (locale: string) => {
      const start = performance.now();
      computeViewIndex(data, [column], asc, [], undefined, types, null, locale);
      return performance.now() - start;
    };
    sortUnder("en-US");
    let firstMs = Infinity;
    let repeatMs = Infinity;
    for (const locale of LOCALES) {
      // the collator is built outside the timing: only the per-locale work of the sort itself counts
      sortCollator(locale).compare("a", "b");
      firstMs = Math.min(firstMs, sortUnder(locale));
      repeatMs = Math.min(repeatMs, sortUnder(locale));
    }
    expect(firstMs / repeatMs).toBeLessThan(2);
  });
});
