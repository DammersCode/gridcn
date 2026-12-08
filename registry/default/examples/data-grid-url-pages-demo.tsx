"use client";

import { Suspense, useMemo, type ReactNode } from "react";
import { NuqsAdapter } from "nuqs/adapters/next/app";
import { DataGrid, defineColumns } from "@/registry/default/blocks/data-grid/data-grid";
import { DataGridPaginationBar } from "@/registry/default/blocks/data-grid-pagination/data-grid-pagination";
import { useDataGridServerRows } from "@/registry/default/blocks/data-grid-server/data-grid-server";
import { useDataGridUrlPagination } from "@/registry/default/blocks/data-grid-url-state/data-grid-url-state";
import { createRemoteServer } from "./fake-remote-server";

type Order = { id: string; customer: string; total: number };

const columns = defineColumns<Order>()([
  { id: "id", header: "Order", accessorKey: "id", type: "text", width: 110 },
  { id: "customer", header: "Customer", accessorKey: "customer", type: "text", width: 160, flex: 1 },
  { id: "total", header: "Total", accessorKey: "total", type: "number", width: 110 },
] as const);

const CUSTOMERS = ["Alder Bakery", "Brightline Studio", "Cobalt Freight", "Dune Outfitters", "Elm Street Clinic", "Fjord Coffee", "Granite Labs"];
const ORDERS: Order[] = Array.from({ length: 137 }, (_, i) => ({ id: `ord-${1001 + i}`, customer: CUSTOMERS[i % CUSTOMERS.length] ?? "", total: 40 + ((i * 7919) % 960) }));

/** The pagination hook reads `useSearchParams()` through nuqs; Next.js requires Suspense around it during static prerendering. */
function OrdersGrid(): ReactNode {
  const remote = useMemo(() => createRemoteServer({ rows: ORDERS }), []);
  const url = useDataGridUrlPagination({ prefix: "orders" });
  const server = useDataGridServerRows<Order>({
    fetchRows: async ({ spec, page, pageSize, signal }) => {
      const answer = await remote.fetchPage({ page, pageSize, sorts: spec.sorts, filters: spec.filters, search: spec.searchText, signal });
      return { rows: answer.rows, totalRowCount: answer.total };
    },
    ...url,
  });
  return (
    <div className="flex w-full flex-col gap-2">
      <p className="m-0 text-sm text-muted-foreground">
        Go to page 3 or pick another page size, then reload this page: the grid fetches the same page again. The URL holds <code>orders_page</code> and{" "}
        <code>orders_pageSize</code>.
      </p>
      <DataGrid aria-label="Orders" {...server.gridProps} columns={columns} readOnly className="h-[380px]" />
      <DataGridPaginationBar {...server.pager} />
    </div>
  );
}

/** A server-paged grid whose `page` and `pageSize` live in the URL through `useDataGridUrlPagination`, spread into `useDataGridServerRows`. */
export default function DataGridUrlPagesDemo(): ReactNode {
  return (
    <NuqsAdapter>
      <Suspense fallback={null}>
        <OrdersGrid />
      </Suspense>
    </NuqsAdapter>
  );
}
