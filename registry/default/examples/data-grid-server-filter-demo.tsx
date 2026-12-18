"use client";

import { useMemo, type ReactNode } from "react";
import { DataGridProvider, DataGridRoot, DataGridHeader, DataGridBody, defineColumns } from "@/registry/default/blocks/data-grid/data-grid";
import { useDataGridServerRows } from "@/registry/default/blocks/data-grid-server/data-grid-server";
import { DataGridHeaderFilter } from "@/registry/default/blocks/data-grid-toolbar/data-grid-toolbar";
import { createRemoteServer } from "./fake-remote-server";
import { generateSales, type SaleRow } from "./sales-data";

const columns = defineColumns<SaleRow>()([
  { id: "customer", header: "Customer", accessorKey: "customer", type: "text", width: 115, flex: 1 },
  { id: "make", header: "Make", accessorKey: "make", type: "text", width: 90, flex: 1 },
  { id: "model", header: "Model", accessorKey: "model", type: "text", width: 100, flex: 1 },
  { id: "financed", header: "Financed", accessorKey: "financed", type: "checkbox", width: 95 },
] as const);

/**
 * A scrolling grid filtered by a fake server. `useDataGridServerRows` sets `filterMode="server"`, so the view keeps the rows as
 * fetched, the header filter lists the server's values through `fetchFilterValues`, and a filter change starts the blocks over with
 * the new spec. Each answer carries the matching row count.
 */
export default function DataGridServerFilterDemo(): ReactNode {
  const remote = useMemo(() => createRemoteServer({ rows: generateSales(1000) }), []);

  const server = useDataGridServerRows<SaleRow>({
    mode: "scroll",
    fetchRows: async ({ start, end, signal, spec }) => {
      const page = await remote.fetchRange({ start, end, filters: spec.filters, signal });
      return { rows: page.rows, totalRowCount: page.total };
    },
  });

  return (
    <div className="w-full flex flex-col gap-2">
      <p className="text-sm text-muted-foreground">
        {(server.totalRowCount ?? remote.total).toLocaleString("en-US")} rows match<span className={server.loading ? undefined : "invisible"}> · fetching…</span>
      </p>
      <div className="flex h-[420px] flex-col overflow-hidden rounded-md border border-border">
        <DataGridProvider
          {...server.providerProps}
          columns={columns}
          fetchFilterValues={({ columnId, query, filters, filterJoin, searchText, searchByWord, signal }) => remote.fetchValues({ columnId, search: query, filters, join: filterJoin, searchText, searchByWord, signal })}
          readOnly
        >
          <DataGridRoot aria-label="Car sales" className="min-h-0 flex-1 rounded-none border-none" renderHeaderFilter={(ctx) => <DataGridHeaderFilter {...ctx} />} {...server.rootProps}>
            <DataGridHeader />
            <DataGridBody />
          </DataGridRoot>
        </DataGridProvider>
      </div>
    </div>
  );
}
