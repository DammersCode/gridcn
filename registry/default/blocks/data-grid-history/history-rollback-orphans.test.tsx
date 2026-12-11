import { act, cleanup, render } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import type { StoreApi } from "zustand/vanilla";
import { DataGridProvider, DataGridRoot, type ColumnDef, type DataChange } from "@/registry/default/blocks/data-grid/data-grid";
import { useDataGridRawStore, type DataGridStoreState } from "@/registry/default/blocks/data-grid/store";
import { useDataGridHistory, type UseDataGridHistoryResult } from "./use-data-grid-history";

type Row = { id: string; a: string };
const columns: readonly ColumnDef<Row, unknown>[] = [{ id: "a", header: "A", accessorKey: "a" }];
afterEach(cleanup);

it("a rolled-back insert does not keep a row out after an undo brings it back and a later delete is rolled back", () => {
  let store!: StoreApi<DataGridStoreState>;
  let h!: UseDataGridHistoryResult<Row>;
  const changes: DataChange<Row>[] = [];
  function Capture() {
    store = useDataGridRawStore();
    return null;
  }
  function Harness() {
    h = useDataGridHistory<Row>();
    return (
      <DataGridProvider defaultData={[{ id: "r0", a: "0" }]} columns={columns} getRowId={(r: Row) => r.id} createRow={() => ({ id: "new", a: "" })} plugins={[h.plugin]} onDataChange={(_n, c) => void changes.push(c)}>
        <DataGridRoot>
          <Capture />
        </DataGridRoot>
      </DataGridProvider>
    );
  }
  render(<Harness />);
  act(() => void store.getState().actions.insertRowsAt(0, 1, "below"));
  const insert = changes.at(-1)!;
  act(() => void store.getState().actions.deleteRows(["new"]));
  act(() => h.rollback(insert));
  act(() => h.undo());
  act(() => void store.getState().actions.deleteRows(["new"]));
  const del2 = changes.at(-1)!;
  act(() => h.rollback(del2));
  expect((store.getState().data as Row[]).some((r) => r.id === "new")).toBe(true);
});
