import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { StoreApi } from "zustand/vanilla";
import { DataGridProvider, DataGridRoot, type ColumnDef, type DataChange } from "@/registry/default/blocks/data-grid/data-grid";
import { useDataGridStoreApi, type DataGridStoreState } from "@/registry/default/blocks/data-grid/store";
import { useDataGridHistory, type UseDataGridHistoryResult } from "./use-data-grid-history";

type Row = { id: string; name: string };

const columns: readonly ColumnDef<Row, unknown>[] = [{ id: "name", header: "Name", accessorKey: "name" }];

function mount() {
  let history!: UseDataGridHistoryResult<Row>;
  let store!: StoreApi<DataGridStoreState>;
  const changes: DataChange<Row>[] = [];
  function Capture() {
    store = useDataGridStoreApi();
    return null;
  }
  function Harness() {
    const h = useDataGridHistory<Row>();
    history = h;
    return (
      <DataGridProvider defaultData={[{ id: "a", name: "0" }]} columns={columns} getRowId={(row: Row) => row.id} plugins={[h.plugin]} onDataChange={(_next, change) => void changes.push(change)}>
        <DataGridRoot>
          <Capture />
        </DataGridRoot>
      </DataGridProvider>
    );
  }
  render(<Harness />);
  for (const value of ["1", "2", "1"]) act(() => store.getState().actions.commitCellValue({ rowId: "a", columnId: "name" }, value));
  return { history: () => history, changes, name: () => (store.getState().data as Row[])[0]!.name };
}

afterEach(cleanup);

describe("rollback of an edit that a later edit wrote again with the same value", () => {
  it("keeps the later edit", () => {
    const grid = mount();
    act(() => grid.history().rollback(grid.changes[0]!));
    expect(grid.name()).toBe("1");
  });

  it("reverts to the start when every edit rolls back, oldest first", () => {
    const grid = mount();
    for (const change of grid.changes.slice()) act(() => grid.history().rollback(change));
    expect(grid.name()).toBe("0");
  });

  it("reverts to the start when every edit rolls back, newest first", () => {
    const grid = mount();
    for (const change of [...grid.changes].reverse()) act(() => grid.history().rollback(change));
    expect(grid.name()).toBe("0");
  });

  it("undoes the later edits past the rolled-back value", () => {
    const grid = mount();
    act(() => grid.history().rollback(grid.changes[0]!));
    act(() => grid.history().undo());
    expect(grid.name()).toBe("2");
    act(() => grid.history().undo());
    expect(grid.name()).toBe("0");
  });
});
