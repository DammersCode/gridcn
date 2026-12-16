import { describe, expect, it, vi } from "vitest";
import { createDataGridStore } from "./create-store";
import { EMPTY_GATES_PENDING } from "./gate-signal";
import { budget, plainLoopMs } from "@/registry/default/blocks/data-grid/test/perf-budget.test-helper";

const ROW_COUNT = 100_000;

type Row = { id: string; name: string };

describe("validateRow on the sync path", () => {
  it("creates no AbortController and publishes no pending state for 100k touched rows", () => {
    const makeStore = (validateRow: () => null) =>
      createDataGridStore({
        data: Array.from({ length: ROW_COUNT }, (_, i): Row => ({ id: `r${i}`, name: "" })),
        columns: [{ id: "name", header: "Name", accessorKey: "name" }],
        getRowId: (row: unknown) => (row as Row).id,
        validateRow,
      });
    const validateRow = vi.fn(() => null);
    const store = makeStore(validateRow);
    const updates = Array.from({ length: ROW_COUNT }, (_, i) => ({ rowId: `r${i}`, columnId: "name", value: "x" }));
    // A warm-up write on another store: the timed write is the first real change of this one.
    makeStore(() => null).getState().actions.updateCells(updates, { source: "stream" });
    const controllers = vi.spyOn(globalThis, "AbortController");
    const start = performance.now();
    store.getState().actions.updateCells(updates, { source: "stream" });
    const elapsed = performance.now() - start;
    controllers.mockRestore();
    expect(validateRow).toHaveBeenCalledTimes(ROW_COUNT);
    expect(controllers).not.toHaveBeenCalled();
    expect(store.getState().gatesPending).toBe(EMPTY_GATES_PENDING);
    expect(elapsed).toBeLessThan(budget({ floor: 1000, cap: 4000, k: 400, reference: plainLoopMs() }));
  });
});
