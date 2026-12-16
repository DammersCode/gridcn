import { act, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { StoreApi } from "zustand/vanilla";
import { DataGrid, type ColumnDef } from "../data-grid";
import { DataGridProvider, useDataGridRawStore, type DataGridStoreState, type DataGridSyncProps } from "../store";

type Row = { id: string; name: string };

const columns: readonly ColumnDef<Row, unknown>[] = [{ id: "name", header: "Name", accessorKey: "name" }];
const rows: Row[] = [{ id: "a", name: "A" }];

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const flush = () => act(async () => {});
const rejecting = (message: string) => () => Promise.reject(new Error(message));

function mount(props: Partial<DataGridSyncProps<Row>>) {
  let api: StoreApi<DataGridStoreState> | null = null;
  function Probe() {
    api = useDataGridRawStore();
    return null;
  }
  render(
    <DataGridProvider columns={columns} getRowId={(row: Row) => row.id} defaultData={[{ id: "a", name: "A" }, { id: "b", name: "B" }]} {...props}>
      <Probe />
    </DataGridProvider>,
  );
  return () => api!.getState();
}

describe("onRenderedRowsChange", () => {
  it.each([
    ["a throw", () => { throw new Error("range failed"); }],
    ["a rejection", rejecting("range failed")],
  ])("%s goes to reportError and the grid keeps rendering", async (_name, onRenderedRowsChange) => {
    const reportError = vi.fn();
    vi.stubGlobal("reportError", reportError);
    const view = render(
      <div style={{ height: 300, width: 400 }}>
        <DataGrid columns={columns} data={rows} getRowId={(row) => row.id} onRenderedRowsChange={onRenderedRowsChange} />
      </div>,
    );
    await vi.waitFor(() => expect(reportError).toHaveBeenCalledTimes(1));
    expect(String(reportError.mock.calls[0]![0])).toContain("range failed");
    expect(view.container.querySelector('[role="grid"]')).not.toBeNull();
  });
});

describe("a void callback that returns a rejecting promise", () => {
  const cases: [string, Partial<DataGridSyncProps<Row>>, (s: DataGridStoreState) => void][] = [
    ["onDataChange", { onDataChange: rejecting("failed") }, (s) => s.actions.commitCellValue({ rowId: "a", columnId: "name" }, "X")],
    ["a plugin onDataChange", { plugins: [{ name: "obs", onDataChange: rejecting("failed") }] }, (s) => s.actions.commitCellValue({ rowId: "a", columnId: "name" }, "X")],
    ["onSortStateChange", { onSortStateChange: rejecting("failed") }, (s) => s.actions.toggleSort("name")],
    ["onActiveCellChange", { onActiveCellChange: rejecting("failed") }, (s) => s.actions.setActiveCell({ rowId: "b", columnId: "name" })],
    ["onSelectionChange", { onSelectionChange: rejecting("failed") }, (s) => s.actions.selectCell({ rowId: "b", columnId: "name" })],
    ["onPageChange on a page reset", { defaultPageSize: 1, defaultPage: 2, onPageChange: rejecting("failed") }, (s) => s.actions.setFilterJoin("or")],
    ["onSaveRejected", { onSave: async () => ({ rejected: [{ rowId: "a" }] }), onSaveRejected: rejecting("failed") }, (s) => s.actions.commitCellValue({ rowId: "a", columnId: "name" }, "X")],
  ];

  it.each(cases)("%s goes to reportError", async (_name, props, run) => {
    const reportError = vi.fn();
    vi.stubGlobal("reportError", reportError);
    const state = mount(props);
    act(() => run(state()));
    await flush();
    await flush();
    expect(reportError).toHaveBeenCalledTimes(1);
    expect(String(reportError.mock.calls[0]![0])).toContain("failed");
  });

  it.each([
    ["onRowActionSkipped", { onRowActionSkipped: rejecting("failed") }, (s: DataGridStoreState) => void s.actions.insertRowsAt(0, 1, "below")],
    [
      "onGateAborted",
      { onBeforeEditStart: () => new Promise<boolean>(() => {}), onGateAborted: rejecting("failed") },
      (s: DataGridStoreState) => {
        s.actions.startEditing({ rowId: "a", columnId: "name" });
        s.actions.startEditing({ rowId: "b", columnId: "name" });
      },
    ],
  ] as [string, Partial<DataGridSyncProps<Row>>, (s: DataGridStoreState) => void][])("%s goes to console.error, like its throw", async (_name, props, run) => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const state = mount(props);
    act(() => run(state()));
    await flush();
    expect(error.mock.calls.some((call) => call.some((arg) => String(arg).includes("failed")))).toBe(true);
  });
});
