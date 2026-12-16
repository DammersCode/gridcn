import { describe, expect, it } from "vitest";
import { createDataGridStore } from "./create-store";
import { budget, plainLoopMs } from "@/registry/default/blocks/data-grid/test/perf-budget.test-helper";

type Row = { id: string; name: string; price: number };

const nonNegative = (value: unknown) => ((value as number) < 0 ? "must be >= 0" : null);

describe("onValidationError cost on a streaming tick", () => {
  it("resolves view rows only for the rejected cells (100k sorted rows)", () => {
    const data = Array.from({ length: 100_000 }, (_, i) => ({ id: `r${i}`, name: `n${i}`, price: i }));
    const store = createDataGridStore({
      data,
      columns: [
        { id: "name", header: "Name", accessorKey: "name" },
        { id: "price", header: "Price", accessorKey: "price", type: "number", validate: nonNegative },
      ],
      getRowId: (row) => (row as Row).id,
      sortState: [{ columnId: "name", direction: "desc" }],
      onValidationError: () => {},
    });
    const ticks = 100;
    const start = performance.now();
    for (let tick = 0; tick < ticks; tick++) {
      store.getState().actions.updateCells([
        { rowId: `r${tick}`, columnId: "price", value: -1 },
        { rowId: `r${tick + 1}`, columnId: "price", value: tick },
      ], { source: "stream" });
    }
    const perTick = (performance.now() - start) / ticks;
    expect(perTick).toBeLessThan(budget({ floor: 2, cap: 6, k: 0.5, reference: plainLoopMs(), ciFactor: 1 }));
  });
});
