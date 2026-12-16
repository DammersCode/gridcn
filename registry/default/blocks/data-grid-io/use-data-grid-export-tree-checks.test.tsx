import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { DataGridProvider, type ColumnDef } from "@/registry/default/blocks/data-grid/data-grid";
import { useDataGridRawStore } from "@/registry/default/blocks/data-grid/store";
import { treeData } from "@/registry/default/blocks/data-grid/tree-data";
import { useDataGridExport } from "./use-data-grid-export";

type Row = { id: string; parent: string | null; name: string };
const columns: readonly ColumnDef<Row, unknown>[] = [{ id: "name", header: "Name", accessorKey: "name" }];
const rows: Row[] = [
  { id: "p", parent: null, name: "Parent" },
  { id: "c", parent: "p", name: "Child" },
];

function Wrapper({ children }: { children: ReactNode }) {
  return (
    <DataGridProvider data={rows} columns={columns} getRowId={(row) => row.id} tree={treeData} getParentId={(row) => row.parent} checkSubtree checkedRowsLifetime="until-cleared">
      {children}
    </DataGridProvider>
  );
}

describe("export under checkSubtree", () => {
  it("an export of the checked rows of a server tree with unloaded descendants announces the left-out rows", async () => {
    const { result } = renderHook(() => ({ io: useDataGridExport(), store: useDataGridRawStore() }), { wrapper: Wrapper });
    act(() => result.current.store.getState().actions.setRowChecked("p", true));
    // a server tree reports count null while a checked row has unloaded descendants
    act(() => result.current.store.setState((s) => ({ treeChecks: { ...s.treeChecks!, count: null } })));
    const output = vi.fn();
    await act(async () => void (await result.current.io.exportGrid({ scope: "checked-rows", output })));
    expect(output).toHaveBeenCalledTimes(1);
    expect(result.current.store.getState().liveAnnouncement?.kind).toBe("checkedRowsUnloaded");
  });

  it("an export of the selection with a cell range beside unloaded checked rows announces the left-out rows", async () => {
    const { result } = renderHook(() => ({ io: useDataGridExport(), store: useDataGridRawStore() }), { wrapper: Wrapper });
    act(() => result.current.store.getState().actions.setRowChecked("p", true));
    act(() => result.current.store.setState((s) => ({ treeChecks: { ...s.treeChecks!, count: null } })));
    act(() => result.current.store.getState().actions.selectCellAt({ col: 0, row: 0 }));
    await act(async () => void (await result.current.io.exportGrid({ scope: "selection", output: vi.fn() })));
    expect(result.current.store.getState().liveAnnouncement?.kind).toBe("checkedRowsUnloaded");
  });
});
