import { describe, expect, it } from "vitest";
import { cellTypes } from "@/registry/default/blocks/data-grid/cell-types/cell-types";
import { emptySelection as emptySelectionOps } from "@/registry/default/blocks/data-grid/selection/selection-ops";
import type { AnyColumnDef, GridSelection } from "@/registry/default/blocks/data-grid/data-grid";
import { planReplace, type ReplaceState } from "./plan-replace";
import { bestMs, budget } from "@/registry/default/blocks/data-grid/test/perf-budget.test-helper";

type Row = { id: string; name: string; qty: number | null; tag: string | null };

const columns: AnyColumnDef[] = [
  { id: "name", header: "Name", accessorKey: "name" },
  { id: "qty", header: "Qty", accessorKey: "qty", type: "number" },
  {
    id: "tag",
    header: "Tag",
    accessorKey: "tag",
    type: "select",
    options: { choices: [{ value: "r", label: "Red" }, { value: "g", label: "Green" }] },
  },
];

const emptySelection = (): GridSelection => emptySelectionOps();

function makeState(data: Row[], overrides: Partial<ReplaceState> = {}): ReplaceState {
  return {
    data,
    viewIndex: data.map((_, i) => i),
    visibleColumns: columns,
    cellTypes: cellTypes as unknown as ReplaceState["cellTypes"],
    getRowId: (row) => (row as Row).id,
    selection: emptySelection(),
    ...overrides,
  };
}

describe("planReplace", () => {
  it("scans a 1M character cell with a length-changing needle within budget", () => {
    const data = [{ id: "a", name: "İ".repeat(1_000_000) + "a", qty: 1, tag: null }];
    const needle = "İ".repeat(999) + "a";
    const state = makeState(data);
    const text = data[0]!.name;
    const reference = bestMs(() => {
      let sum = 0;
      for (let i = 0; i < text.length; i++) sum += text.charCodeAt(i);
      return sum;
    });
    const elapsed = bestMs(() => planReplace(state, needle, "x", {}), 3);
    expect(elapsed, `reference ${reference}`).toBeLessThan(budget({ floor: 400, cap: 500, k: 400, reference }));
  });
});
