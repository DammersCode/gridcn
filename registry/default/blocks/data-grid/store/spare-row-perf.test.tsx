import { act, render } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import type { StoreApi } from "zustand/vanilla";
import type { ColumnDef } from "../types";
import { DataGridProvider, useDataGridRawStore, type DataGridStoreState } from ".";
import { spareRowShown } from "./spare-row-view";
import { getInternalActions } from "./internal-actions";
import { pasteText } from "../clipboard/use-grid-clipboard";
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

describe("the blank cells at scale", () => {
  function mountSheet(count: number): StoreApi<DataGridStoreState> {
    let api: StoreApi<DataGridStoreState> | null = null;
    let made = 0;
    function Probe() {
      api = useDataGridRawStore();
      return null;
    }
    const start = Array.from({ length: count }, (_, i) => ({ id: `r${i}`, name: `n${i}` }));
    function Sheet() {
      const [shown, setShown] = useState(columns);
      const insert = ({ count: added }: { count: number }) => setShown((prev) => [...prev, ...Array.from({ length: added }, (_, i) => ({ id: `c${prev.length + i}`, header: "New", accessorKey: `c${prev.length + i}` as "name" }))]);
      return (
        <DataGridProvider columns={shown} defaultData={start} getRowId={(r: Row) => r.id} spareRow="grow" spareColumn="grow" createRow={() => ({ id: `new${made++}`, name: "" })} columnActions={{ insert }}>
          <Probe />
        </DataGridProvider>
      );
    }
    render(<Sheet />);
    return api!;
  }

  it("commits a text in a blank row in at most linear time: 100 times the rows take less than 60 times as long", () => {
    const small = mountSheet(1_000);
    const large = mountSheet(100_000);
    expect(pairedMedian(typeIntoSpareRow(small), typeIntoSpareRow(large), (smallMs, largeMs) => largeMs / smallMs, 7)).toBeLessThan(60);
    expect(large.getState().data.length).toBe(100_007);
  });

  it("lands texts in new columns in at most linear time: 100 times the rows take less than 60 times as long", async () => {
    const timed = async (store: StoreApi<DataGridStoreState>): Promise<number> => {
      const started = performance.now();
      act(() => {
        const { actions, visibleColumns } = store.getState();
        actions.startEditingAt({ row: 0, col: visibleColumns.length }, "x");
        getInternalActions(store)._commitBlankEdit("x");
      });
      while (store.getState().blankWrites.length > 0) await act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
      return performance.now() - started;
    };
    const small = mountSheet(1_000);
    const large = mountSheet(100_000);
    const ratios: number[] = [];
    for (let run = 0; run < 7; run++) {
      const smallMs = await timed(small);
      ratios.push((await timed(large)) / smallMs);
    }
    expect(ratios.sort((a, b) => a - b)[3]).toBeLessThan(60);
    expect(large.getState().visibleColumns).toHaveLength(8);
  });

  it("pastes past the edge in at most linear time: 100 times the rows take less than 60 times as long", () => {
    const text = Array.from({ length: 20 }, () => "x").join("\n");
    const paste = (store: StoreApi<DataGridStoreState>) => () =>
      act(() => {
        const { actions, viewIndex } = store.getState();
        actions.selectCellAt({ row: viewIndex.length, col: 0 });
        void pasteText(store.getState(), actions, text, undefined, store);
      });
    const small = mountSheet(1_000);
    const large = mountSheet(100_000);
    expect(pairedMedian(paste(small), paste(large), (smallMs, largeMs) => largeMs / smallMs, 7)).toBeLessThan(60);
    expect(large.getState().data.length).toBe(100_140);
  });
});
