import { act, render, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { StoreApi } from "zustand/vanilla";
import { DataGridProvider, DataGridRoot, defineColumns, type DataChange } from "@/registry/default/blocks/data-grid/data-grid";
import { useDataGridStoreApi } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import type { DataGridStoreState } from "@/registry/default/blocks/data-grid/store";
import { spareRowMode, spareRowShown } from "@/registry/default/blocks/data-grid/store/spare-row-view";
import { useDataGridServerRows, type ServerRowsAnswer, type ServerRowsPageRequest, type ServerRowsRequest, type UseDataGridServerRowsResult, type UseDataGridServerRowsScrollResult } from "./use-data-grid-server-rows";

type Row = { id: string; name: string };
const columns = defineColumns<Row>()([{ id: "name", header: "Name", accessorKey: "name", type: "text" }] as const);
const SIZE = 10;
const TOTAL = 25;
const rowAt = (index: number): Row => ({ id: `r${index}`, name: `Person ${index}` });
const createRow = () => ({ id: "new", name: "" });

function useStoreProbe(onStore: (store: StoreApi<DataGridStoreState>) => void) {
  onStore(useDataGridStoreApi() as unknown as StoreApi<DataGridStoreState>);
}

function scrollSetup(source: "counted" | "offset", refuse = false, refreshAfterSave: false | undefined = false) {
  // the fake server keeps the rows it accepts, so a reload after the insert still has them
  const table = Array.from({ length: TOTAL }, (_, i) => rowAt(i));
  const onSave = vi.fn((change: DataChange<Row>): Promise<void> => {
    if (refuse) return Promise.reject(new Error("refused"));
    for (const op of change.ops) if (op.type === "insert") table.splice(op.index, 0, op.row);
    return Promise.resolve();
  });
  const fetchRows = vi.fn(({ start, end }: ServerRowsRequest<number>): Promise<ServerRowsAnswer<Row, number>> => {
    const stop = Math.min(end, table.length);
    const rows = table.slice(start, Math.max(start, stop));
    return Promise.resolve(source === "counted" ? { rows, totalRowCount: table.length } : { rows, hasMore: stop < table.length });
  });
  let server!: UseDataGridServerRowsScrollResult<Row>;
  let store!: StoreApi<DataGridStoreState>;
  function Probe() {
    useStoreProbe((s) => (store = s));
    return null;
  }
  function Harness() {
    server = useDataGridServerRows<Row, number>({ mode: "scroll", loadDelayMs: 0, getRowId: (r) => r.id, fetchRows, blockSize: SIZE, overscan: 0, refreshAfterSave });
    return (
      <DataGridProvider {...server.providerProps} columns={columns} onSave={onSave} spareRow createRow={createRow}>
        <DataGridRoot>
          <Probe />
        </DataGridRoot>
      </DataGridProvider>
    );
  }
  render(<Harness />);
  return {
    onSave,
    state: () => store.getState(),
    window: (end: number, start = 0) => act(() => server.gridProps.onRenderedRowsChange?.({ start, end })),
    ready: () => waitFor(() => expect(store.getState().data).toBe(server.providerProps.data)),
  };
}

describe("the spare row of a scroll source", () => {
  it("shows inline only once the last row of the result is loaded", async () => {
    const grid = scrollSetup("counted");
    await waitFor(() => expect(grid.state().totalRowCount).toBe(TOTAL));
    await grid.ready();
    expect(spareRowShown(grid.state())).toBe(false);
    grid.window(TOTAL, 15);
    await waitFor(() => expect(spareRowShown(grid.state())).toBe(true));
    expect(spareRowMode(grid.state())).toBe("inline");
    expect(grid.state().viewIndex.length).toBe(TOTAL);
  });

  it("shows once a sequential source answers hasMore: false", async () => {
    const grid = scrollSetup("offset");
    await grid.ready();
    expect(spareRowShown(grid.state())).toBe(false);
    for (let end = 20; end <= 40 && !spareRowShown(grid.state()); end += 10) {
      grid.window(end, end - 10);
      await grid.ready();
    }
    await waitFor(() => expect(spareRowShown(grid.state())).toBe(true));
  });

  it("sends the new row to onSave as one insert", async () => {
    const grid = scrollSetup("counted");
    const { onSave } = grid;
    grid.window(TOTAL, 15);
    await waitFor(() => expect(spareRowShown(grid.state())).toBe(true));
    act(() => grid.state().actions.startEditingAt({ row: TOTAL, col: 0 }, "Zed"));
    act(() => grid.state().actions.commitEditing("Zed"));
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave.mock.calls[0]![0].ops).toEqual([{ type: "insert", index: TOTAL, rowId: "new", row: { id: "new", name: "Zed" } }]);
    // the insert moves rows, so the source reloads its blocks; the spare row returns once the last one lands again
    await waitFor(() => expect([spareRowShown(grid.state()), grid.state().data[TOTAL]]).toEqual([true, { id: "new", name: "Zed" }]), { timeout: 5000 });
  });

  it("keeps the cursor on the next spare row through the reload after the save", async () => {
    const grid = scrollSetup("counted", false, undefined);
    grid.window(TOTAL, 15);
    await waitFor(() => expect(spareRowShown(grid.state())).toBe(true));
    act(() => grid.state().actions.startEditingAt({ row: TOTAL, col: 0 }, "Zed"));
    act(() => grid.state().actions.commitEditing("Zed", { dx: 0, dy: 1 }));
    await waitFor(() => expect(grid.onSave).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(grid.state().totalRowCount).toBe(TOTAL + 1), { timeout: 5000 });
    await grid.ready();
    await waitFor(() => expect(spareRowShown(grid.state())).toBe(true));
    expect(grid.state().activeCell).toEqual({ row: TOTAL + 1, col: 0 });
  });

  it("reverts a refused insert and keeps the spare row", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const grid = scrollSetup("counted", true);
    const { onSave } = grid;
    grid.window(TOTAL, 15);
    await waitFor(() => expect(spareRowShown(grid.state())).toBe(true));
    act(() => grid.state().actions.startEditingAt({ row: TOTAL, col: 0 }, "Zed"));
    act(() => grid.state().actions.commitEditing("Zed"));
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(grid.state().data.length).toBe(TOTAL));
    expect(grid.state().data.some((row) => (row as Row | undefined)?.id === "new")).toBe(false);
    expect(spareRowShown(grid.state())).toBe(true);
    act(() => grid.state().actions.startEditingAt({ row: TOTAL, col: 0 }, "Again"));
    expect(grid.state().editing?.coord).toEqual({ row: TOTAL, col: 0 });
  });
});

describe("the spare row of a pages source", () => {
  it("shows on the last page only", async () => {
    const fetchRows = async ({ start, end }: ServerRowsPageRequest): Promise<ServerRowsAnswer<Row>> => ({
      rows: Array.from({ length: Math.max(0, Math.min(end, TOTAL) - start) }, (_, i) => rowAt(start + i)),
      totalRowCount: TOTAL,
    });
    let server!: UseDataGridServerRowsResult<Row>;
    let store!: StoreApi<DataGridStoreState>;
    function Probe() {
      useStoreProbe((s) => (store = s));
      return null;
    }
    function Harness() {
      server = useDataGridServerRows<Row>({ getRowId: (r) => r.id, fetchRows, defaultPageSize: SIZE, pageSizeOptions: [SIZE] });
      return (
        <DataGridProvider {...server.providerProps} columns={columns} spareRow createRow={createRow}>
          <DataGridRoot>
            <Probe />
          </DataGridRoot>
        </DataGridProvider>
      );
    }
    render(<Harness />);
    await waitFor(() => expect(server.loading).toBe(false));
    await waitFor(() => expect(store.getState().data).toBe(server.providerProps.data));
    expect(spareRowShown(store.getState())).toBe(false);
    act(() => server.pager.onPageChange(3));
    await waitFor(() => expect(server.loading).toBe(false));
    await waitFor(() => expect(store.getState().data.length).toBe(TOTAL - 2 * SIZE));
    expect(spareRowShown(store.getState())).toBe(true);
  });
});
