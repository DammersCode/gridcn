"use client";

import { useMemo, type ReactNode } from "react";
import { DataGrid, defineColumns } from "@/registry/default/blocks/data-grid/data-grid";
import { DataGridPaginationBar } from "@/registry/default/blocks/data-grid-pagination/data-grid-pagination";
import { useDataGridServerRows } from "@/registry/default/blocks/data-grid-server/data-grid-server";
import { createRemoteServer } from "./fake-remote-server";

type Order = { id: string; customer: string; total: number };

const columns = defineColumns<Order>()([
  { id: "customer", header: "Customer", accessorKey: "customer", flex: 1 },
  { id: "total", header: "Total", accessorKey: "total", type: "number", width: 120 },
] as const);

const CUSTOMERS = ["Alder Bakery", "Brightline Studio", "Cobalt Freight", "Dune Outfitters", "Elm Street Clinic", "Fjord Coffee", "Granite Labs"];
const ORDERS: Order[] = Array.from({ length: 87 }, (_, i) => ({ id: `ord-${1001 + i}`, customer: CUSTOMERS[i % CUSTOMERS.length] ?? "", total: 40 + ((i * 7919) % 960) }));

/** The Load server rows step: `useDataGridServerRows` fetches one page of orders from a fake API (300 ms), and the pager reads the row count. */
export default function DataGridLearnServerRowsDemo(): ReactNode {
  const remote = useMemo(() => createRemoteServer({ rows: ORDERS }), []);
  const server = useDataGridServerRows<Order>({
    fetchRows: async ({ spec, page, pageSize, signal }) => {
      const answer = await remote.fetchPage({ page, pageSize, sorts: spec.sorts, filters: spec.filters, search: spec.searchText, signal });
      return { rows: answer.rows, totalRowCount: answer.total };
    },
  });
  return (
    <div className="flex w-full flex-col gap-2">
      <p className="m-0 text-sm text-muted-foreground">Click Next to fetch the next page. A click on a header sorts on the server and goes back to page 1.</p>
      <DataGrid aria-label="Orders" {...server.gridProps} columns={columns} className="h-[380px]" />
      <DataGridPaginationBar {...server.pager} />
    </div>
  );
}
