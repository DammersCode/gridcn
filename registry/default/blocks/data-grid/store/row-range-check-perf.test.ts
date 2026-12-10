import { describe, expect, it, vi } from "vitest";
import type { ColumnDef } from "../types";
import { CompactSelection } from "../selection/compact-selection";
import { createDataGridStore } from "./create-store";
import { getInternalActions } from "./internal-actions";
import type { InternalSyncProps } from "./types";
import { budget, plainLoopMs } from "@/registry/default/blocks/data-grid/test/perf-budget.test-helper";

type Item = { id: string; v: number; t: string };

const columns: readonly ColumnDef<Item, unknown>[] = [
  { id: "v", header: "V", accessorKey: "v", type: "number" },
  { id: "t", header: "T", accessorKey: "t", type: "text" },
];

function makeStore(count: number, extra: Partial<InternalSyncProps> = {}) {
  const data = Array.from({ length: count }, (_, i) => ({ id: String(i), v: i, t: i < 6 ? "lo" : "hi" }));
  const init = { data, columns, getRowId: (row: Item) => row.id, ...extra } as unknown as InternalSyncProps;
  return createDataGridStore(init);
}

type Store = ReturnType<typeof makeStore>;

const checkRange = (store: Store, target: number, opts?: { commit?: boolean }) => getInternalActions(store)._checkRowRangeAt(target, opts);

describe("row range checking", () => {
  it("stays compact and fast at 100k rows", () => {
    const store = makeStore(100_000);
    const { actions } = store.getState();
    const toArray = vi.spyOn(CompactSelection.prototype, "toArray");
    const start = performance.now();
    actions.selectRowAt(0);
    checkRange(store, 99_999);
    checkRange(store, 50);
    const elapsed = performance.now() - start;
    expect(toArray).not.toHaveBeenCalled();
    toArray.mockRestore();
    expect(store.getState().selection.rows.length).toBe(51);
    expect(elapsed).toBeLessThan(budget({ floor: 15, cap: 50, k: 4, reference: plainLoopMs() }));
  });
});
