import { act, render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { StoreApi } from "zustand/vanilla";
import type { ColumnDef } from "../types";
import { DataGridProvider, useDataGridRawStore, type DataGridStoreState, type DataGridSyncProps } from ".";
import { dispatchGridAction } from "../interaction/use-grid-interaction";

type Row = { id: string };

const columns: readonly ColumnDef<Row, unknown>[] = [{ id: "id", header: "Id", accessorKey: "id" }];

function mount(props: Partial<DataGridSyncProps<Row>>) {
  let api: StoreApi<DataGridStoreState> | null = null;
  function Probe() {
    api = useDataGridRawStore();
    return null;
  }
  render(
    <DataGridProvider columns={columns} getRowId={(row: Row) => row.id} defaultData={[{ id: "a" }, { id: "b" }]} {...props}>
      <Probe />
    </DataGridProvider>,
  );
  return api!;
}

const pressDeleteRows = (store: StoreApi<DataGridStoreState>) =>
  act(() =>
    dispatchGridAction({ action: "deleteRows", actions: store.getState().actions, storeApi: store, scrollRef: { current: null }, scrollCellIntoView: () => {}, preventDefault: () => {} }),
  );

describe("enableRowDelete", () => {
  it("lets the key delete when set", () => {
    const store = mount({ enableRowDelete: true });
    act(() => store.getState().actions.selectCellAt({ col: 0, row: 0 }));
    pressDeleteRows(store);
    expect(store.getState().data).toHaveLength(1);
  });

  it.each([{}, { enableRowDelete: false }])("skips the key with reason disabled by default and for false (%o), and keeps actions.deleteRows working", (props) => {
    const onRowActionSkipped = vi.fn();
    const store = mount({ ...props, onRowActionSkipped });
    act(() => store.getState().actions.selectCellAt({ col: 0, row: 0 }));
    pressDeleteRows(store);
    expect(store.getState().data).toHaveLength(2);
    expect(onRowActionSkipped).toHaveBeenCalledWith({ action: "deleteRows", reason: "disabled" });
    act(() => store.getState().actions.deleteRows(["a"]));
    expect(store.getState().data).toHaveLength(1);
  });
});

describe("openCellMenu", () => {
  it("dispatches contextmenu on the active cell element", () => {
    const store = mount({});
    act(() => store.getState().actions.selectCellAt({ col: 0, row: 0 }));
    const scroll = document.createElement("div");
    const cell = document.createElement("div");
    cell.setAttribute("data-active", "true");
    scroll.append(cell);
    const seen = vi.fn();
    cell.addEventListener("contextmenu", seen);
    act(() =>
      dispatchGridAction({ action: "openCellMenu", actions: store.getState().actions, storeApi: store, scrollRef: { current: scroll }, scrollCellIntoView: () => {}, preventDefault: () => {} }),
    );
    expect(seen).toHaveBeenCalledTimes(1);
  });
});
