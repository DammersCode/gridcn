import { act, render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { StoreApi } from "zustand/vanilla";
import type { ColumnDef } from "../types";
import { DataGridProvider, useDataGridAllColumns, useDataGridRowIds, useDataGridSelectedRows, useDataGridRawStore, type DataGridStoreState } from ".";
import { InstrumentedStoreProbe, type StoreProbeReading } from "../test/store-instrumentation.test-helper";

type Row = { id: string; name: string };

const columns: readonly ColumnDef<Row, unknown>[] = [
  { id: "id", header: "Id", accessorKey: "id" },
  { id: "name", header: "Name", accessorKey: "name" },
];
const rows: Row[] = ["a", "b", "c"].map((id) => ({ id, name: id }));

function mount(useHook: () => unknown) {
  let probe: StoreProbeReading | undefined;
  let store: StoreApi<DataGridStoreState> | undefined;
  function Probe() {
    store = useDataGridRawStore();
    useHook();
    return null;
  }
  render(
    <DataGridProvider columns={columns} getRowId={(row: Row) => row.id} data={rows}>
      <InstrumentedStoreProbe onReady={(p) => { probe = p; }} />
      <Probe />
    </DataGridProvider>,
  );
  if (!probe || !store) throw new Error("probe never mounted");
  return { probe, store };
}

describe("store subscriptions of the shared hooks", () => {
  it("useDataGridSelectedRows subscribes once", () => {
    const own = mount(() => null).probe.liveListeners();
    expect(mount(useDataGridSelectedRows).probe.liveListeners() - own).toBe(1);
  });

  it("useDataGridRowIds reads no row id on a write that keeps the rows and the view, and only the new rows of a new window", () => {
    let reads = 0;
    const counted = (row: Row) => {
      reads++;
      return row.id;
    };
    let store: StoreApi<DataGridStoreState> | undefined;
    function Probe({ indices }: { indices: readonly number[] }) {
      store = useDataGridRawStore();
      useDataGridRowIds(indices);
      return null;
    }
    const grid = (indices: readonly number[]) => (
      <DataGridProvider columns={columns} getRowId={counted} data={rows}>
        <Probe indices={indices} />
      </DataGridProvider>
    );
    const view = render(grid([0, 1]));
    reads = 0;
    act(() => store!.setState({ liveAnnouncement: null }));
    expect(reads).toBe(0);
    view.rerender(grid([0, 1, 2]));
    expect(reads).toBe(1);
    reads = 0;
    act(() => store!.setState({ data: rows.slice() }));
    expect(reads).toBe(3);
  });

  it("useDataGridAllColumns reads no column on a write that keeps the columns", () => {
    const { store } = mount(useDataGridAllColumns);
    let reads = 0;
    const counted = new Proxy(store.getState().columns, {
      get(target, key, receiver) {
        reads++;
        return Reflect.get(target, key, receiver);
      },
    });
    act(() => store.setState({ columns: counted }));
    reads = 0;
    act(() => store.setState({}));
    expect(reads).toBe(0);
  });
});
