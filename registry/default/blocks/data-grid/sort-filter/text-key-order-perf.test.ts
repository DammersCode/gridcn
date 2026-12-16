import { describe, expect, it } from "vitest";
import { cellTypes } from "../cell-types/cell-types";
import { computeViewIndex } from "../store/compute";
import type { AnyColumnDef } from "../store/types";
import type { CellType, SortSpec } from "../types";
import { pairedMedian } from "@/registry/default/blocks/data-grid/test/perf-budget.test-helper";

const column: AnyColumnDef = { id: "name", header: "Name", accessorKey: "name", type: "text" };
const types = cellTypes as unknown as Record<string, CellType>;
const asc: SortSpec[] = [{ columnId: "name", direction: "asc" }];

describe("keyed text sort of input that is already ordered", () => {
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
