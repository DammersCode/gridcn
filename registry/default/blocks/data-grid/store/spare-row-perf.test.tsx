import { act, render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { StoreApi } from "zustand/vanilla";
import type { ColumnDef } from "../types";
import { DataGridProvider, useDataGridRawStore, type DataGridStoreState } from ".";
import { spareRowShown } from "./spare-row-view";
import { getInternalActions } from "./internal-actions";
import { pairedMedian } from "@/registry/default/blocks/data-grid/test/perf-budget.test-helper";

type Row = { id: string; name: string };
const columns: ColumnDef<Row, unknown>[] = [{ id: "name", header: "Name", accessorKey: "name" }];

function mount(count: number): StoreApi<DataGridStoreState> {
  let api: StoreApi<DataGridStoreState> | null = null;
  let next = 0;
  function Probe() {
    api = useDataGridRawStore();
    return null;
  }
  const data = Array.from({ length: count }, (_, i) => ({ id: `r${i}`, name: `n${i}` }));
  render(
    <DataGridProvider columns={columns} defaultData={data} getRowId={(r: Row) => r.id} spareRow createRow={() => ({ id: `new${next++}`, name: "" })}>
      <Probe />
    </DataGridProvider>,
  );
  return api!;
}

/** Types into the spare row and commits it: one `createRow`, one insert. */
const typeIntoSpareRow = (store: StoreApi<DataGridStoreState>) => () =>
  act(() => {
    const { actions, viewIndex } = store.getState();
    actions.startEditingAt({ row: viewIndex.length, col: 0 }, "x");
    actions.commitEditing("x");
  });

describe("the spare row at scale", () => {
  it("decides whether it shows in constant time: 100 times the rows take less than 4 times as long", () => {
    const small = mount(1_000);
    const large = mount(100_000);
    const shown = (store: StoreApi<DataGridStoreState>) => () => {
      const s = store.getState();
      for (let i = 0; i < 20_000; i++) spareRowShown(s);
    };
    expect(spareRowShown(large.getState())).toBe(true);
    expect(pairedMedian(shown(small), shown(large), (smallMs, largeMs) => largeMs / Math.max(smallMs, 0.05), 7)).toBeLessThan(4);
  });

  it("commits a typed row in at most linear time: 100 times the rows take less than 60 times as long", () => {
    // mounted here, so every run also times the React updates of the open grids
    const small = mount(1_000);
    const large = mount(100_000);
    // The fixed cost of a commit hides most of the data copy: 12 runs measured 6-16, 4 runs with coverage 10-30. A scan per row grows 10,000 times.
    expect(pairedMedian(typeIntoSpareRow(small), typeIntoSpareRow(large), (smallMs, largeMs) => largeMs / smallMs, 7)).toBeLessThan(60);
    expect(large.getState().data.length).toBe(100_007);
  });

  it("adds a row by a click in at most linear time: 100 times the rows take less than 60 times as long", () => {
    const small = mount(1_000);
    const large = mount(100_000);
    const add = (store: StoreApi<DataGridStoreState>) => () => act(() => getInternalActions(store)._addSpareRow());
    expect(pairedMedian(add(small), add(large), (smallMs, largeMs) => largeMs / smallMs, 7)).toBeLessThan(60);
    expect(large.getState().data.length).toBe(100_007);
  });
});
