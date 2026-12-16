import { describe, expect, it } from "vitest";
import { createDataGridStore } from "./create-store";
import { bestMs, budget } from "@/registry/default/blocks/data-grid/test/perf-budget.test-helper";

type Row = { id: string; name: string };

describe("replaceRowIds at 100k rows", () => {
  it("swaps 1,000 rows in one write well under the per-call cost times 1,000", () => {
    const makeData = (): Row[] => Array.from({ length: 100_000 }, (_, i) => ({ id: `r${i}`, name: `n${i}` }));
    const data = makeData();
    const swaps = Array.from({ length: 1000 }, (_, i) => ({ oldId: `r${i * 50}`, row: { id: `s${i}`, name: "x" } }));
    const plainSwapMs = bestMs(() => {
      const indexById = new Map(data.map((row, index) => [row.id, index]));
      const next = data.slice();
      for (const swap of swaps) next[indexById.get(swap.oldId)!] = swap.row;
      return next;
    });
    // A fresh store per run: the first swap leaves no old id for a second one.
    const swapMs = () => {
      const store = createDataGridStore({ data: makeData(), columns: [{ id: "name", header: "Name", accessorKey: "name" }], getRowId: (row: unknown) => (row as Row).id });
      const start = performance.now();
      store.getState().actions.replaceRowIds(swaps);
      const ms = performance.now() - start;
      expect((store.getState().data[0] as Row).id).toBe("s0");
      expect((store.getState().data[1] as Row).id).toBe("r1");
      return ms;
    };
    swapMs();
    const elapsed = Math.min(swapMs(), swapMs(), swapMs());
    expect(elapsed).toBeLessThan(budget({ floor: 70, cap: 210, k: 4, reference: plainSwapMs }));
  });
});
