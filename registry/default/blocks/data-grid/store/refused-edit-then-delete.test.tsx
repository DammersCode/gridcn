import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { StoreApi } from "zustand/vanilla";
import type { ColumnDef } from "../types";
import { DataGridProvider, useDataGridRawStore, type DataGridStoreState } from ".";
import type { SaveAck } from "./write-ack";

type Row = { id: string; a: string };
const columns: readonly ColumnDef<Row, unknown>[] = [{ id: "a", header: "A", accessorKey: "a" }];
type Pending = { resolve: (ack: SaveAck<Row>) => void; reject: (error: unknown) => void };

function mount() {
  let store!: StoreApi<DataGridStoreState>;
  const pending: Pending[] = [];
  function Probe() {
    store = useDataGridRawStore();
    return null;
  }
  render(
    <DataGridProvider
      columns={columns}
      getRowId={(row: Row) => row.id}
      createRow={() => ({ id: "new", a: "" })}
      defaultData={[{ id: "r0", a: "0" }, { id: "r1", a: "1" }]}
      onSave={() => new Promise<SaveAck<Row>>((resolve, reject) => void pending.push({ resolve, reject }))}
      onSaveRejected={() => {}}
    >
      <Probe />
    </DataGridProvider>,
  );
  return { data: () => store.getState().data, actions: () => store.getState().actions, pending };
}

afterEach(cleanup);

const refuseEdit = {
  reject: (save: Pending) => save.reject(new Error("no")),
  "reject the cell": (save: Pending) => save.resolve({ rejected: [{ rowId: "r0", columnId: "a" }] }),
  "reject with the server row": (save: Pending) => save.resolve({ rejected: [{ rowId: "r0", current: { id: "r0", a: "0" } }] }),
};

describe("a refused edit and a refused delete of the same row", () => {
  for (const [mode, refuse] of Object.entries(refuseEdit)) {
    for (const order of ["edit first", "delete first"] as const) {
      it(`brings the row back with its value before the edit (${mode}, ${order})`, async () => {
        const grid = mount();
        act(() => grid.actions().commitCellValue({ rowId: "r0", columnId: "a" }, "y"));
        act(() => void grid.actions().deleteRows(["r0"]));
        const [edit, del] = grid.pending;
        const refuseDelete = () => del!.reject(new Error("no"));
        for (const step of order === "edit first" ? [() => refuse(edit!), refuseDelete] : [refuseDelete, () => refuse(edit!)]) await act(async () => step());
        expect(grid.data()).toEqual([{ id: "r0", a: "0" }, { id: "r1", a: "1" }]);
      });
    }
  }
});

describe("a refused insert and a refused delete of the same row", () => {
  for (const order of ["insert first", "delete first"] as const) {
    it(`leaves the row out (${order})`, async () => {
      const grid = mount();
      act(() => void grid.actions().insertRowsAt(0, 1, "below"));
      act(() => void grid.actions().deleteRows(["new"]));
      const [insert, del] = grid.pending;
      const steps = [() => insert!.reject(new Error("no")), () => del!.reject(new Error("no"))];
      for (const step of order === "insert first" ? steps : steps.reverse()) await act(async () => step());
      expect(grid.data()).toEqual([{ id: "r0", a: "0" }, { id: "r1", a: "1" }]);
    });
  }
});

describe("a refused insert whose row a later saved write brings back", () => {
  it("keeps the row when a refused delete of the new copy reverts", async () => {
    const grid = mount();
    act(() => void grid.actions().insertRowsAt(0, 1, "below"));
    act(() => void grid.actions().deleteRows(["new"]));
    const [insert, firstDelete] = grid.pending;
    await act(async () => insert!.reject(new Error("no")));
    act(() => void grid.actions().insertRowsAt(0, 1, "below"));
    act(() => void grid.actions().deleteRows(["new"]));
    const [, , reinsert, secondDelete] = grid.pending;
    await act(async () => secondDelete!.reject(new Error("no")));
    await act(async () => reinsert!.resolve({}));
    await act(async () => firstDelete!.resolve({}));
    expect(grid.data().map((row) => (row as Row).id)).toEqual(["r0", "new", "r1"]);
  });
});
