import { describe, expect, it } from "vitest";
import { cellTypes as builtinCellTypes } from "../cell-types/cell-types";
import { createDataGridStore } from "./create-store";
import type { InternalSyncProps } from "./types";

/**
 * A cell type's `compare` is resolved into the sort path: the collator over `String(value)`
 * segments digit runs — 1.5 would sort before 1.25 and negatives would sort backwards — so
 * `compare` must win over the collator for typed columns.
 */

describe("select sort cost", () => {
  it("sorts 100k select rows by label within 1.5x the time of collating the labels per comparison", () => {
    const choices = Array.from({ length: 50 }, (_, i) => ({ value: `v${i}`, label: `Label ${(i * 37) % 50}` }));
    const rows = Array.from({ length: 100_000 }, (_, i) => ({ id: `r${i}`, fruit: `v${(i * 7919) % 50}`, label: `Label ${(((i * 7919) % 50) * 37) % 50}` }));
    function time(columnId: "fruit" | "label"): number {
      const store = createDataGridStore({
        data: rows,
        columns: [
          { id: "fruit", header: "Fruit", accessorKey: "fruit", type: "select", options: { choices } },
          { id: "label", header: "Label", accessorKey: "label", sortCompare: (a: { label: string }, b: { label: string }) => a.label.localeCompare(b.label) },
        ],
        getRowId: (row: unknown) => (row as { id: string }).id,
        cellTypes: builtinCellTypes,
      } as unknown as InternalSyncProps);
      const start = performance.now();
      store.getState().actions.setSortState([{ columnId, direction: "asc" }]);
      return performance.now() - start;
    }
    time("fruit");
    time("label");
    let selectSort = Infinity;
    let collatedSort = Infinity;
    // Best of up to 15 interleaved pairs: a load spike only slows single runs, so the minimums converge on the real cost.
    for (let i = 0; i < 15 && !(selectSort < collatedSort * 1.5 && i >= 3); i++) {
      selectSort = Math.min(selectSort, time("fruit"));
      collatedSort = Math.min(collatedSort, time("label"));
    }
    // integer ranks stay within the cost of collating the label per comparison
    expect(selectSort).toBeLessThan(collatedSort * 1.5);
  });
});
