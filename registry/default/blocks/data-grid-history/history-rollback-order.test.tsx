import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { StoreApi } from "zustand/vanilla";
import { DataGridProvider, DataGridRoot, type ColumnDef, type DataChange } from "@/registry/default/blocks/data-grid/data-grid";
import { useDataGridRawStore, type DataGridStoreState } from "@/registry/default/blocks/data-grid/store";
import { useDataGridHistory, type UseDataGridHistoryResult } from "./use-data-grid-history";

type Row = { id: string; name: string };

const columns: readonly ColumnDef<Row, unknown>[] = [{ id: "name", header: "Name", accessorKey: "name" }];

function mount() {
  let history!: UseDataGridHistoryResult<Row>;
  let store!: StoreApi<DataGridStoreState>;
  const changes: DataChange<Row>[] = [];
  function Capture() {
    store = useDataGridRawStore();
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
  return { history: () => history, changes, name: () => (store.getState().data as Row[])[0]?.name, deleteRow: () => act(() => void store.getState().actions.deleteRows(["a"])) };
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

describe("a save that refuses one cell of a change", () => {
  it("keeps the accepted cell as the undo target of a newer edit", async () => {
    type Pair = { id: string; name: string; note: string };
    const pairColumns: readonly ColumnDef<Pair, unknown>[] = [
      { id: "name", header: "Name", accessorKey: "name" },
      { id: "note", header: "Note", accessorKey: "note" },
    ];
    let history!: UseDataGridHistoryResult<Pair>;
    let store!: StoreApi<DataGridStoreState>;
    let refuseName: () => void = () => {};
    const onSave = (change: DataChange<Pair>) =>
      change.source === "paste" ? new Promise<{ rejected: { rowId: string; columnId: string }[] }>((resolve) => (refuseName = () => resolve({ rejected: [{ rowId: "a", columnId: "name" }] }))) : Promise.resolve();
    function Capture() {
      store = useDataGridRawStore();
      return null;
    }
    function Harness() {
      const h = useDataGridHistory<Pair>();
      history = h;
      return (
        <DataGridProvider defaultData={[{ id: "a", name: "n0", note: "t0" }]} columns={pairColumns} getRowId={(row: Pair) => row.id} plugins={[h.plugin]} onSave={onSave}>
          <DataGridRoot>
            <Capture />
          </DataGridRoot>
        </DataGridProvider>
      );
    }
    render(<Harness />);
    const actions = () => store.getState().actions;
    act(() => actions().applyCellUpdates([{ viewRowIndex: 0, columnId: "name", value: "n1" }, { viewRowIndex: 0, columnId: "note", value: "t1" }], { source: "paste" }));
    act(() => actions().commitCellValue({ rowId: "a", columnId: "note" }, "t2"));
    await act(async () => refuseName());
    act(() => history.undo());
    expect(store.getState().data[0]).toEqual({ id: "a", name: "n0", note: "t1" });
  });
});

describe("rollback of an edit, then of a delete of the same row", () => {
  it("brings the row back with its value before the edit", () => {
    const grid = mount();
    const lastEdit = grid.changes.at(-1)!;
    grid.deleteRow();
    const del = grid.changes.at(-1)!;
    act(() => grid.history().rollback(lastEdit));
    act(() => grid.history().rollback(del));
    expect(grid.name()).toBe("2");
  });
});
