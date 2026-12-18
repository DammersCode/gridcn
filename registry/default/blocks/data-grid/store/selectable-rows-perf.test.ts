import { describe, expect, it } from "vitest";
import type { ColumnDef } from "../types";
import { createDataGridStore } from "./create-store";
import { allRowsSelectedState } from "./hooks";
import { withoutLoadedUnselectable } from "./selectable-rows";
import { CompactSelection } from "../selection/compact-selection";
import type { InternalSyncProps } from "./types";
import { bestMs } from "@/registry/default/blocks/data-grid/test/perf-budget.test-helper";

type Item = { id: string; locked: boolean };

const columns: readonly ColumnDef<Item, unknown>[] = [{ id: "id", header: "Id", accessorKey: "id" }];
const open = (row: Item) => !row.locked;

function makeStore(count: number) {
  const data = Array.from({ length: count }, (_, i) => ({ id: String(i), locked: i % 2 === 1 }));
  return createDataGridStore({ data, columns, getRowId: (row: Item) => row.id, isRowSelectable: open } as unknown as InternalSyncProps);
}

describe("isRowSelectable at scale", () => {
  it("select all and the header state take time in proportion to the rows", () => {
    const small = makeStore(1_000);
    const large = makeStore(100_000);
    const run = (store: typeof small) => () => {
      store.getState().actions.setAllRowsChecked(false);
      store.getState().actions.setAllRowsChecked(true);
      allRowsSelectedState(store.getState());
    };
    run(large)();
    expect(allRowsSelectedState(large.getState())).toBe("checked");
    // a quadratic scan would cost 10,000 times the small grid; linear costs 100 times
    expect(bestMs(run(large), 3)).toBeLessThan(bestMs(run(small), 3) * 100 * 8);
  });

  it("dropping the refused loaded rows takes time in proportion to the rows", () => {
    const small = makeStore(1_000);
    const large = makeStore(100_000);
    const run = (store: typeof small) => () => withoutLoadedUnselectable(store.getState(), CompactSelection.fromSingleSelection([0, store.getState().viewIndex.length]));
    expect(run(large)().length).toBe(50_000);
    expect(bestMs(run(large), 3)).toBeLessThan(bestMs(run(small), 3) * 100 * 8);
  });
});
