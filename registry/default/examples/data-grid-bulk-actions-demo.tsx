"use client";

import { useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Toaster } from "@/components/ui/sonner";
import { DataGrid, defineColumns, type DataGridApi } from "@/registry/default/blocks/data-grid/data-grid";
import { useDataGridState } from "@/registry/default/blocks/data-grid-history/data-grid-history";
import { exportGrid } from "@/registry/default/blocks/data-grid-io/data-grid-io";

type Order = { id: string; customer: string; status: string };

const initialOrders: Order[] = [
  { id: "SO-4001", customer: "Northwind Traders", status: "open" },
  { id: "SO-4002", customer: "Blue Harbor Cafe", status: "open" },
  { id: "SO-4003", customer: "Alpine Outfitters", status: "packed" },
  { id: "SO-4004", customer: "Greenfield Market", status: "open" },
  { id: "SO-4005", customer: "Copper Kettle", status: "shipped" },
  { id: "SO-4006", customer: "Harbor Lights Inn", status: "packed" },
];

const columns = defineColumns<Order>()([
  { id: "customer", header: "Customer", accessorKey: "customer", type: "text", width: 200, flex: 1 },
  { id: "status", header: "Status", accessorKey: "status", type: "text", width: 120 },
] as const);

/** A bulk bar for the checked rows: one `editRows`, `deleteRows`, or `exportGrid` call per button, and one undo step each. */
export default function DataGridBulkActionsDemo(): ReactNode {
  const grid = useDataGridState(initialOrders);
  const gridRef = useRef<DataGridApi<Order> | null>(null);
  const [checkedCount, setCheckedCount] = useState(0);

  const checkedIds = () => gridRef.current?.getSelection().rowIds ?? [];

  const markShipped = () => {
    const patches = checkedIds().map((rowId) => ({ rowId, changes: { status: "shipped" } }));
    const { skipped } = gridRef.current?.actions.editRows(patches) ?? { skipped: [] };
    if (skipped.length) toast(`${skipped.length} rows were not changed`);
  };

  const deleteChecked = () => {
    gridRef.current?.actions.deleteRows([...checkedIds()]);
  };

  const exportChecked = () => {
    const api = gridRef.current;
    if (api) void exportGrid(api.store.getState(), { scope: "selection" });
  };

  return (
    <div className="flex w-full flex-col gap-2">
      <div className="flex min-h-8 flex-wrap items-center gap-2">
        {checkedCount > 0 ? (
          <div role="toolbar" aria-label="Bulk actions" className="flex flex-wrap items-center gap-2">
            <span className="text-sm">{checkedCount} checked</span>
            <Button type="button" size="sm" onClick={markShipped}>
              Mark shipped
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={deleteChecked}>
              Delete
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={exportChecked}>
              Export CSV
            </Button>
          </div>
        ) : (
          <p className="m-0 text-sm text-muted-foreground">Check rows in the marker column to show the bulk bar.</p>
        )}
        <Button type="button" size="sm" variant="outline" className="ml-auto" disabled={!grid.history.canUndo} onClick={grid.history.undo}>
          Undo
        </Button>
      </div>
      <DataGrid
        aria-label="Orders"
        className="h-[240px] w-full"
        {...grid}
        ref={gridRef}
        columns={columns}
        rowMarkers="checkbox"
        checkedRowsLifetime="until-cleared"
        onSelectionChange={(next) => setCheckedCount(next.rowIds.length)}
      />
      <Toaster />
    </div>
  );
}
