"use client";

import { useMemo, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { DataGrid, defineColumns } from "@/registry/default/blocks/data-grid/data-grid";
import { useDataGridServerRows } from "@/registry/default/blocks/data-grid-server/data-grid-server";
import { createRemoteServer } from "./fake-remote-server";

type Order = { id: string; customer: string; placedOn: string; total: number };

const columns = defineColumns<Order>()([
  { id: "id", header: "Order", accessorKey: "id", type: "text", width: 100 },
  { id: "customer", header: "Customer", accessorKey: "customer", type: "text", width: 160, flex: 1 },
  { id: "placedOn", header: "Placed on", accessorKey: "placedOn", type: "text", width: 120 },
  { id: "total", header: "Total", accessorKey: "total", type: "number", width: 110 },
] as const);

const CUSTOMERS = ["Alder Bakery", "Brightline Studio", "Cobalt Freight", "Dune Outfitters", "Elm Street Clinic", "Fjord Coffee", "Granite Labs"];
const IMPORT_SIZE = 5;

const order = (n: number): Order => ({
  id: `ord-${String(n).padStart(4, "0")}`,
  customer: CUSTOMERS[n % CUSTOMERS.length] ?? "",
  placedOn: `2026-${String(1 + (n % 12)).padStart(2, "0")}-${String(1 + (n % 28)).padStart(2, "0")}`,
  total: 40 + ((n * 7919) % 960),
});

/** Scroll mode over a fake API (300 ms). Import adds orders on the server at the top, then `server.refresh()` fetches the rows in view again. */
export default function DataGridRefreshRowsDemo(): ReactNode {
  const remote = useMemo(() => createRemoteServer({ rows: Array.from({ length: 500 }, (_, i) => order(500 - i)) }), []);
  const [count, setCount] = useState(500);
  const server = useDataGridServerRows<Order>({
    mode: "scroll",
    fetchRows: async ({ spec, start, end, signal }) => {
      const answer = await remote.fetchRange({ start, end, sorts: spec.sorts, filters: spec.filters, search: spec.searchText, signal });
      return { rows: answer.rows, totalRowCount: answer.total };
    },
  });

  function importOrders() {
    const first = count + 1;
    const added = Array.from({ length: IMPORT_SIZE }, (_, i) => order(first + IMPORT_SIZE - 1 - i));
    remote.applyOps(added.map((row, index) => ({ type: "insert", rowId: row.id, row, index })));
    setCount(count + IMPORT_SIZE);
    server.refresh();
  }

  return (
    <div className="flex w-full flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Button type="button" variant="outline" size="sm" onClick={importOrders}>
          Import {IMPORT_SIZE} orders
        </Button>
        <span className="text-muted-foreground">
          {count} orders on the server<span className={server.loading ? undefined : "invisible"}> · fetching…</span>
        </span>
      </div>
      <DataGrid aria-label="Orders" {...server.gridProps} columns={columns} readOnly className="h-[320px]" />
    </div>
  );
}
