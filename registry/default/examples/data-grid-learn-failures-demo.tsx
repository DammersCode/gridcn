"use client";

import { useMemo, useRef, useState, type ReactNode } from "react";
import { Switch } from "@/components/ui/switch";
import { DataGrid, defineColumns, type DataChange } from "@/registry/default/blocks/data-grid/data-grid";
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

/** The Handle failures step: one `onError` reports a failed load and a refused save. The switches break the fake API. */
export default function DataGridLearnFailuresDemo(): ReactNode {
  const remote = useMemo(() => createRemoteServer({ rows: ORDERS }), []);
  const [apiDown, setApiDown] = useState(false);
  const [refuseSaves, setRefuseSaves] = useState(false);
  const [messages, setMessages] = useState<{ id: number; text: string }[]>([]);
  // The fetchers run outside render, so they read the switches through a ref.
  const failures = useRef({ apiDown: false, refuseSaves: false });
  const nextId = useRef(0);

  const server = useDataGridServerRows<Order>({
    fetchRows: async ({ spec, page, pageSize, signal }) => {
      const answer = await remote.fetchPage({ page, pageSize, sorts: spec.sorts, filters: spec.filters, search: spec.searchText, signal });
      if (failures.current.apiDown) throw new Error("503 Service Unavailable");
      return { rows: answer.rows, totalRowCount: answer.total };
    },
    onSave: async (change: DataChange<Order>) => {
      await new Promise((resolve) => setTimeout(resolve, 300));
      if (failures.current.refuseSaves) throw new Error("Save refused");
      remote.applyOps(change.ops);
    },
  });

  const notify = (text: string) => setMessages((prev) => [{ id: nextId.current++, text }, ...prev].slice(0, 3));

  return (
    <div className="flex w-full flex-col gap-2">
      <div className="flex flex-wrap items-center gap-4 text-sm">
        <label className="flex items-center gap-2">
          <Switch
            checked={apiDown}
            onCheckedChange={(on) => {
              failures.current.apiDown = on;
              setApiDown(on);
            }}
          />
          API down
        </label>
        <label className="flex items-center gap-2">
          <Switch
            checked={refuseSaves}
            onCheckedChange={(on) => {
              failures.current.refuseSaves = on;
              setRefuseSaves(on);
            }}
          />
          Refuse saves
        </label>
        <span className="text-muted-foreground">Turn on API down and click Next. Turn on Refuse saves and edit a cell.</span>
      </div>
      <DataGrid aria-label="Orders" {...server.gridProps} className="h-[300px]" columns={columns} onError={({ message }) => notify(message)} />
      <DataGridPaginationBar {...server.pager} />
      <div role="status" className="min-h-14 rounded-md border border-border p-2 text-xs text-muted-foreground">
        <ul className="m-0 list-none p-0">
          {messages.length === 0 ? <li>onError has not run yet.</li> : messages.map(({ id, text }) => <li key={id}>onError: {text}</li>)}
        </ul>
      </div>
    </div>
  );
}
