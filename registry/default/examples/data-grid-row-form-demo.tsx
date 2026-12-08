"use client";

import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DataGrid, defineColumns, type DataGridApi } from "@/registry/default/blocks/data-grid/data-grid";
import { useDataGridHistory } from "@/registry/default/blocks/data-grid-history/data-grid-history";

type Order = { id: string; customerName: string; price: number };

const priceRule = (value: unknown) => (typeof value === "number" && value < 0 ? "Price cannot be negative" : null);

const columns = defineColumns<Order>()([
  { id: "customerName", header: "Customer", accessorKey: "customerName", type: "text", width: 200, flex: 1 },
  { id: "price", header: "Price", accessorKey: "price", type: "number", width: 120, validate: priceRule },
] as const);

const initialOrders: Order[] = [
  { id: "SO-2041", customerName: "Northwind Traders", price: 1280 },
  { id: "SO-2042", customerName: "Blue Harbor Cafe", price: 345.5 },
  { id: "SO-2043", customerName: "Alpine Outfitters", price: 2210 },
  { id: "SO-2044", customerName: "Greenfield Market", price: 99.9 },
];

function OrderForm({ order, onSave }: { order: Order; onSave: (changes: Partial<Order>) => void }): ReactNode {
  const [customerName, setCustomerName] = useState(order.customerName);
  const [price, setPrice] = useState(order.price.toString());
  const error = price.trim() === "" ? "Required" : priceRule(Number(price));

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!error) onSave({ customerName, price: Number(price) });
  };

  return (
    <form onSubmit={submit} aria-label={`Edit ${order.id}`} className="flex flex-wrap items-start gap-2">
      <Input aria-label="Customer" className="w-48" value={customerName} onChange={(event) => setCustomerName(event.target.value)} />
      <Input aria-label="Price" className="w-28" type="number" value={price} onChange={(event) => setPrice(event.target.value)} />
      <Button type="submit" size="sm">
        Save
      </Button>
      {error ? <p className="m-0 self-center text-sm text-destructive">{error}</p> : null}
    </form>
  );
}

/** A form saves two fields of the active row through `actions.editRows`: one validated change and one undo entry. */
export default function DataGridRowFormDemo(): ReactNode {
  const gridRef = useRef<DataGridApi<Order> | null>(null);
  const [orders, setOrders] = useState<readonly Order[]>(initialOrders);
  const [activeId, setActiveId] = useState<string | null>(null);
  const history = useDataGridHistory<Order>();
  const active = orders.find((order) => order.id === activeId);

  return (
    <div className="flex w-full flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <p className="m-0 text-sm text-muted-foreground">Click a row, change both fields, and save. One undo reverts the whole form.</p>
        <Button type="button" size="sm" variant="outline" disabled={!history.canUndo} onClick={history.undo}>
          Undo
        </Button>
      </div>
      <DataGrid
        aria-label="Orders"
        className="h-[200px] w-full"
        ref={gridRef}
        data={orders}
        columns={columns}
        onDataChange={setOrders}
        onActiveCellChange={(cell) => setActiveId(cell?.rowId ?? null)}
        plugins={[history.plugin]}
      />
      {active ? (
        <OrderForm key={`${active.id}:${active.customerName}:${active.price}`} order={active} onSave={(changes) => gridRef.current?.actions.editRows([{ rowId: active.id, changes }])} />
      ) : (
        <p className="m-0 text-sm text-muted-foreground">No row selected.</p>
      )}
    </div>
  );
}
