import { act, cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { DataGridProvider, useDataGridActions, type ColumnDef } from "@/registry/default/blocks/data-grid/data-grid";
import { treeData } from "@/registry/default/blocks/data-grid/tree-data";
import { useDataGridRawStore } from "@/registry/default/blocks/data-grid/store";
import { DataGridStatusBar } from "./status-bar";

afterEach(cleanup);

type Row = { id: string; parent: string | null; amount: number };
const columns: readonly ColumnDef<Row, unknown>[] = [{ id: "amount", header: "Amount", accessorKey: "amount", type: "number" }];
const rows: Row[] = [
  { id: "a", parent: null, amount: 1 },
  { id: "a1", parent: "a", amount: 10 },
  { id: "b", parent: null, amount: 100 },
  { id: "c", parent: null, amount: 1000 },
];

it("a selection move keeps the list of checked rows under closed parents, and the sums follow it", () => {
  let actions: ReturnType<typeof useDataGridActions> | undefined;
  let store: ReturnType<typeof useDataGridRawStore> | undefined;
  function Probe() {
    actions = useDataGridActions();
    store = useDataGridRawStore();
    return null;
  }
  const { container } = render(
    <DataGridProvider data={rows} columns={columns} getRowId={(row) => row.id} tree={treeData} getParentId={(row) => row.parent} checkSubtree rowMarkers="checkbox" checkedRowsLifetime="across-filters">
      <Probe />
      <DataGridStatusBar />
    </DataGridProvider>,
  );
  act(() => actions!.setRowChecked("a", true));
  const filter = vi.spyOn(store!.getState().treeChecks!.checked, "filter");
  act(() => actions!.selectCellAt({ col: 0, row: 1 }));
  expect(container.textContent).toContain("Sum 111");
  act(() => actions!.selectCellAt({ col: 0, row: 2 }));
  expect(container.textContent).toContain("Sum 1,011");
  expect(filter).not.toHaveBeenCalled();
});
