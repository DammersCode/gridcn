import { act, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { StoreApi } from "zustand/vanilla";
import type { ColumnDef } from "../types";
import { holeRowId } from "../data-grid-sdk";
import { DataGridProvider, useDataGridRawStore, type DataGridStoreState, type DataGridSyncProps } from ".";
import { dispatchGridAction } from "../interaction/use-grid-interaction";
import { budget, plainLoopMs } from "@/registry/default/blocks/data-grid/test/perf-budget.test-helper";
import { readSelectedRows } from "./selected-rows";
import { viewIndex } from "@/registry/default/blocks/data-grid/types";

type Row = { id: string; name: string };

const columns: readonly ColumnDef<Row, unknown>[] = [{ id: "name", header: "Name", accessorKey: "name" }];

const page = (ids: string[]): Row[] => ids.map((id) => ({ id, name: id.toUpperCase() }));
const PAGE_ONE = page(["a", "b", "c"]);

function mount(props: Partial<DataGridSyncProps<Row>> = {}) {
  let api: StoreApi<DataGridStoreState> | null = null;
  function Probe() {
    api = useDataGridRawStore();
    return null;
  }
  const tree = (next: Partial<DataGridSyncProps<Row>>) => (
    <DataGridProvider
      columns={columns}
      getRowId={(row: Row | undefined, index: number) => (row === undefined ? holeRowId(index) : row.id)}
      data={PAGE_ONE}
      checkedRowsLifetime="across-filters"
      totalRowCount={9}
      {...next}
    >
      <Probe />
    </DataGridProvider>
  );
  const view = render(tree(props));
  const state = () => api!.getState();
  return {
    state,
    store: () => api!,
    rerender: (next: Partial<DataGridSyncProps<Row>>) => view.rerender(tree(next)),
    check: (...viewRows: number[]) => act(() => viewRows.forEach((r) => state().actions.setRowCheckedAt(viewIndex(r), true))),
    uncheck: (...viewRows: number[]) => act(() => viewRows.forEach((r) => state().actions.setRowCheckedAt(viewIndex(r), false))),
    checkedViewRows: () => state().selection.rows.toArray(),
    remembered: () => [...state().hiddenCheckedRowIds].sort(),
    dispatch: (action: "deleteRows" | "duplicateRow" | "moveRowsDown") =>
      act(() =>
        dispatchGridAction({
          action,
          actions: state().actions,
          storeApi: api!,
          scrollRef: { current: null },
          scrollCellIntoView: () => {},
          preventDefault: () => {},
        }),
      ),
  };
}

afterEach(() => vi.restoreAllMocks());

describe("select all matching", () => {
  it("selects all of 100k client rows without materializing ids", () => {
    const rows = page(Array.from({ length: 100_000 }, (_, i) => `r${i}`));
    const m = mount({ data: rows, totalRowCount: undefined, pageSize: 50 });
    let elapsed = Infinity;
    for (let run = 0; run < 3; run++) {
      act(() => m.state().actions.setAllRowsChecked(false));
      const start = performance.now();
      act(() => {
        m.state().actions.selectAllMatching();
      });
      elapsed = Math.min(elapsed, performance.now() - start);
    }
    expect(elapsed).toBeLessThan(budget({ floor: 150, cap: 500, k: 30, reference: plainLoopMs() }));
    expect(m.state().hiddenCheckedRowIds.size).toBe(0);
    expect(readSelectedRows(m.state())).toMatchObject({ mode: "allMatching", count: 100_000 });
  });
});
