import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { StoreApi } from "zustand/vanilla";
import { DataGridBody, DataGridProvider, DataGridRoot, type ColumnDef, type DataChange } from "@/registry/default/blocks/data-grid/data-grid";
import { useDataGridRawStore, type DataGridStoreState } from "@/registry/default/blocks/data-grid/store";
import { useDataGridHistory, type UseDataGridHistoryResult } from "./use-data-grid-history";

type Row = { id: string; name: string };
const columns: readonly ColumnDef<Row, unknown>[] = [{ id: "name", header: "Name", accessorKey: "name" }];
const N = 100_000;
// The mounted rows read their ids again after a data write; jsdom mounts about ten.
const MOUNTED_ROW_READS = 50;

let calls = 0;
const getRowId = (row: Row) => {
  calls++;
  return row.id;
};

function setup() {
  let data: readonly Row[] = Array.from({ length: N }, (_, i) => ({ id: `r${i}`, name: `n${i}` }));
  let history: UseDataGridHistoryResult<Row> | null = null;
  let store: StoreApi<DataGridStoreState> | null = null;
  function Capture() {
    store = useDataGridRawStore();
    return null;
  }
  function Harness() {
    const h = useDataGridHistory<Row>();
    history = h;
    return (
      <DataGridProvider data={data} columns={columns} getRowId={getRowId} plugins={[h.plugin]} onDataChange={(next) => { data = next; }}>
        <DataGridRoot>
          <DataGridBody />
          <Capture />
        </DataGridRoot>
      </DataGridProvider>
    );
  }
  const view = render(<Harness />);
  const edit = (indexes: readonly number[]): DataChange<Row> => ({
    source: "edit",
    ops: indexes.map((i) => {
      const prev = data[i]!;
      return { type: "update", rowId: prev.id, row: { ...prev, name: "x" }, prev, cells: [{ columnId: "name", value: "x", prev: prev.name }] };
    }),
  });
  return {
    data: () => data,
    commit: (indexes: readonly number[]) => act(() => store!.getState().actions.commitChange(edit(indexes))),
    undo: () => act(() => history!.undo()),
    replaceData: () => {
      data = data.slice();
      act(() => view.rerender(<Harness />));
    },
  };
}

function readsOf(run: () => void): number {
  calls = 0;
  run();
  return calls;
}

afterEach(cleanup);

describe("row ids an undo step reads at 100k rows", () => {
  it("reads only the changed rows' ids when the grid's row index is warm", () => {
    const grid = setup();
    grid.commit([N - 1]);
    expect(readsOf(grid.undo)).toBeLessThanOrEqual(MOUNTED_ROW_READS);
    expect(grid.data()[N - 1]!.name).toBe(`n${N - 1}`);
  });

  it("scans the rows at most twice for a multi-row undo after a data replace", () => {
    const grid = setup();
    grid.commit([N - 3, N - 2, N - 1]);
    grid.replaceData();
    expect(readsOf(grid.undo)).toBeLessThanOrEqual(2 * N + MOUNTED_ROW_READS);
    expect(grid.data()[N - 2]!.name).toBe(`n${N - 2}`);
  });
});
