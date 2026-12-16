import { describe, expect, it } from "vitest";
import { cellTypes } from "../cell-types/cell-types";
import { computeViewIndex } from "../store/compute";
import type { AnyColumnDef } from "../store/types";
import type { CellType } from "../types";
import { bestMs } from "@/registry/default/blocks/data-grid/test/perf-budget.test-helper";

type Cell = number | null;
type Row = { value: Cell };

const column: AnyColumnDef = { id: "value", header: "Value", accessorKey: "value", type: "number" };
const types = cellTypes as unknown as Record<string, CellType>;

describe("a number column that holds NaN", () => {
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
