"use client";

import { useMemo, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { DataGrid, defineColumns } from "@/registry/default/blocks/data-grid/data-grid";

type Order = { id: string; customer: string; notes: string };

const orders: Order[] = [
  { id: "o-1001", customer: "Northwind Traders", notes: "Deliver to the back door after 9 am." },
  { id: "o-1002", customer: "Blue Harbor Cafe", notes: "Call before delivery." },
  { id: "o-1003", customer: "Alpine Outfitters", notes: "Split the order into two boxes." },
  { id: "o-1004", customer: "Greenfield Market", notes: "" },
  { id: "o-1005", customer: "Copper Kettle", notes: "Invoice goes to the head office." },
];

/** `onCellKeyDown` on the Notes column: Enter opens a notes panel instead of the cell editor. */
export default function DataGridVetoKeysDemo(): ReactNode {
  const [open, setOpen] = useState<Pick<Order, "customer" | "notes"> | null>(null);
  const columns = useMemo(
    () =>
      defineColumns<Order>()([
        { id: "customer", header: "Customer", accessorKey: "customer", type: "text", width: 180 },
        {
          id: "notes",
          header: "Notes",
          accessorKey: "notes",
          type: "text",
          flex: 1,
          onCellKeyDown: (ctx) => {
            if (ctx.action !== "edit" || ctx.event.key !== "Enter") return;
            if (ctx.cell) setOpen({ customer: ctx.cell.row.customer, notes: ctx.cell.row.notes });
            return false;
          },
        },
      ] as const),
    [],
  );

  return (
    <div className="flex w-full flex-col gap-2">
      <p className="m-0 text-sm text-muted-foreground">Select a Notes cell and press Enter: the panel opens. F2 or a double-click still edits the cell.</p>
      <DataGrid aria-label="Orders" className="h-[220px] w-full" defaultData={orders} columns={columns} />
      {open ? (
        <section aria-label="Order notes" className="flex items-start justify-between gap-3 rounded-md border bg-muted p-3 text-sm">
          <div>
            <p className="m-0 font-medium">{open.customer}</p>
            <p className="m-0 text-muted-foreground">{open.notes || "No notes yet."}</p>
          </div>
          <Button type="button" size="xs" variant="outline" onClick={() => setOpen(null)}>
            Close
          </Button>
        </section>
      ) : null}
    </div>
  );
}
