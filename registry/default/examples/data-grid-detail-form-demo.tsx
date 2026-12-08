"use client";

import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DataGrid, defineColumns, useDataGridApi } from "@/registry/default/blocks/data-grid/data-grid";
import { detailRows } from "@/registry/default/blocks/data-grid/detail-rows";

type Order = { id: string; customer: string; total: number; note: string };
type Shipment = { id: string; status: string };
type Load = { state: "loading" } | { state: "done"; shipments: Shipment[] };

const initialOrders: Order[] = [
  { id: "SO-5101", customer: "Northwind Traders", total: 1280, note: "Leave at the back door" },
  { id: "SO-5102", customer: "Blue Harbor Cafe", total: 345.5, note: "" },
  { id: "SO-5103", customer: "Alpine Outfitters", total: 2210, note: "Two boxes" },
  { id: "SO-5104", customer: "Greenfield Market", total: 99.9, note: "" },
];

const SHIPMENTS: Record<string, Shipment[]> = {
  "SO-5101": [{ id: "sh-1", status: "Delivered Mon" }],
  "SO-5103": [
    { id: "sh-2", status: "In transit" },
    { id: "sh-3", status: "Packed" },
  ],
};

const columns = defineColumns<Order>()([
  { id: "customer", header: "Customer", accessorKey: "customer", type: "text", width: 200, flex: 1 },
  { id: "total", header: "Total", accessorKey: "total", type: "number", width: 110 },
  { id: "note", header: "Note", accessorKey: "note", type: "text", width: 200 },
] as const);

function NoteForm({ order, close }: { order: Order; close: () => void }): ReactNode {
  const api = useDataGridApi<Order>();
  const [note, setNote] = useState(order.note);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    api.actions.editRows([{ rowId: order.id, changes: { note } }]);
    close();
    api.focus();
  };

  return (
    <form onSubmit={submit} className="flex gap-2">
      <Input aria-label="Note" className="h-8 max-w-64" value={note} onChange={(event) => setNote(event.target.value)} />
      <Button type="submit" size="sm">
        Save
      </Button>
    </form>
  );
}

// A fake server: answers after 500 ms and stops when the detail row closes first.
function Shipments({ orderId }: { orderId: string }): ReactNode {
  const [load, setLoad] = useState<Load>({ state: "loading" });

  useEffect(() => {
    const timer = setTimeout(() => setLoad({ state: "done", shipments: SHIPMENTS[orderId] ?? [] }), 500);
    return () => clearTimeout(timer);
  }, [orderId]);

  if (load.state === "loading") return <p className="m-0 text-sm text-muted-foreground">Loading shipments</p>;
  if (load.shipments.length === 0) return <p className="m-0 text-sm text-muted-foreground">No shipments yet</p>;
  return <p className="m-0 text-sm">Shipments: {load.shipments.map((s) => s.status).join(", ")}</p>;
}

function renderDetail({ row, close }: { row: Order; close: () => void }): ReactNode {
  return (
    <div className="flex h-full flex-col justify-center gap-2 px-3">
      <NoteForm order={row} close={close} />
      <Shipments orderId={row.id} />
    </div>
  );
}

/** A detail row holds a note form that saves through `editRows`, shipments from a fake server, and only one row opens at a time. */
export default function DataGridDetailFormDemo(): ReactNode {
  const [openId, setOpenId] = useState<string | null>(null);

  return (
    <div className="flex w-full flex-col gap-2">
      <p className="m-0 text-sm text-muted-foreground">Open an order, change its note, and save. Opening another order closes the first.</p>
      <DataGrid
        aria-label="Orders"
        className="h-[300px] w-full"
        defaultData={initialOrders}
        columns={columns}
        getRowId={(row) => row.id}
        detail={detailRows}
        renderDetail={renderDetail}
        detailHeight={96}
        detailExpanded={{ mode: "collapsed", ids: openId ? [openId] : [] }}
        onDetailExpandedChange={(next) => setOpenId(next.mode === "collapsed" ? (next.ids.at(-1) ?? null) : null)}
      />
    </div>
  );
}
