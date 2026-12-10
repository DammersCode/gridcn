"use client";

import { useCallback, useState, type ReactNode } from "react";
import { DataGrid, defineColumns } from "@/registry/default/blocks/data-grid/data-grid";
import { detailRows } from "@/registry/default/blocks/data-grid/detail-rows";

type Line = { id: string; product: string; quantity: number; price: number };
type Order = { id: string; order: string; customer: string; city: string; date: string; status: "Open" | "Shipped" | "Paid"; items: number; total: number; rep: string; lines: readonly Line[] };

/** `items[index]`, or a RangeError when it is missing, which would be a bug in this fixed data. */
function at<T>(items: readonly T[], index: number): T {
  const item = items[index];
  if (item === undefined) throw new RangeError(`No item at index ${index}`);
  return item;
}

const CUSTOMERS = ["Northwind", "Contoso", "Fabrikam", "Tailspin", "Wingtip", "Litware", "Adatum", "Proseware"];
const CITIES = ["Berlin", "Lisbon", "Oslo", "Madrid", "Vienna", "Dublin", "Prague"];
const PRODUCTS = ["Desk lamp", "Office chair", "Standing desk", "Monitor arm", "Keyboard", "Headset", "Webcam", "Cable kit"];
const STATUSES = ["Open", "Shipped", "Paid"] as const;
const amountOf = (line: Line) => line.quantity * line.price;
const REPS = ["Ada Byron", "Grace Hopper", "Linus Pauling", "Margaret Hamilton"];

/** 500 orders with one to five line items each. */
function generateOrders(): Order[] {
  return Array.from({ length: 500 }, (_, i) => {
    const lines = Array.from({ length: 1 + ((i * 7) % 5) }, (_, l) => {
      const quantity = 1 + ((i + l * 3) % 6);
      const price = 20 + ((i * 13 + l * 29) % 380);
      return { id: `o${i}-l${l}`, product: at(PRODUCTS, (i + l) % PRODUCTS.length), quantity, price };
    });
    return {
      id: `o${i}`,
      order: `SO-${String(10_001 + i)}`,
      customer: at(CUSTOMERS, i % CUSTOMERS.length),
      city: at(CITIES, (i * 3) % CITIES.length),
      date: `2026-${String(1 + (i % 12)).padStart(2, "0")}-${String(1 + (i % 28)).padStart(2, "0")}`,
      status: at(STATUSES, i % STATUSES.length),
      items: lines.reduce((sum, line) => sum + line.quantity, 0),
      total: lines.reduce((sum, line) => sum + amountOf(line), 0),
      rep: at(REPS, i % REPS.length),
      lines,
    };
  });
}

const columns = defineColumns<Order>()([
  { id: "order", header: "Order", accessorKey: "order", type: "text", width: 130, pin: "start", readOnly: true },
  { id: "customer", header: "Customer", accessorKey: "customer", type: "text", width: 180 },
  { id: "city", header: "City", accessorKey: "city", type: "text", width: 140 },
  { id: "date", header: "Date", accessorKey: "date", type: "text", width: 120 },
  { id: "status", header: "Status", accessorKey: "status", type: "select", options: { choices: [...STATUSES] }, width: 110 },
  { id: "items", header: "Items", accessorKey: "items", type: "number", width: 90, readOnly: true },
  { id: "total", header: "Total", accessorKey: "total", type: "number", width: 120, readOnly: true },
  { id: "rep", header: "Sales rep", accessorKey: "rep", type: "text", width: 180 },
] as const);

const lineColumns = defineColumns<Line>()([
  { id: "product", header: "Product", accessorKey: "product", type: "text", width: 180 },
  { id: "quantity", header: "Quantity", accessorKey: "quantity", type: "number", width: 100 },
  { id: "price", header: "Unit price", accessorKey: "price", type: "number", width: 110 },
  { id: "amount", header: "Amount", accessorFn: amountOf, type: "number", width: 110 },
] as const);

const getRowId = (row: { id: string }) => row.id;

const PANEL_PADDING_PX = 24;
const CAPTION_PX = 28;
const BORDERS_PX = 3;
const NESTED_ROW_PX = 36;
// The nested grid fills its detail row through `h-full`, so the row needs a fixed height; 36 px rows hold at the default density only.
const detailHeight = (order: Order) => PANEL_PADDING_PX + CAPTION_PX + BORDERS_PX + NESTED_ROW_PX * (order.lines.length + 1);

/** The order with the edited lines as the nested grid emitted them, and the totals that follow from them. */
function withLines(order: Order, lines: readonly Line[]): Order {
  return { ...order, lines, items: lines.reduce((sum, line) => sum + line.quantity, 0), total: lines.reduce((sum, line) => sum + amountOf(line), 0) };
}

/** 500 orders; each opens a detail row with its line items in a nested grid. Line edits write back to the order. The first order starts open. */
export default function DataGridMasterDetailDemo(): ReactNode {
  const [orders, setOrders] = useState<readonly Order[]>(generateOrders);

  // Memoized: a new renderDetail function re-renders every open detail row.
  const renderDetail = useCallback(
    ({ row }: { row: Order }): ReactNode => (
      <div className="flex h-full flex-col gap-2 p-3">
        <p className="text-sm text-muted-foreground">
          {row.lines.length === 1 ? "1 line" : `${row.lines.length} lines`} for {row.customer}, shipped to {row.city}
        </p>
        <div className="max-w-xl min-h-0 flex-1 overflow-hidden rounded-md border border-border">
          <DataGrid
            aria-label={`Lines of ${row.order}`}
            className="h-full rounded-[inherit] border-none"
            data={row.lines}
            columns={lineColumns}
            getRowId={getRowId}
            onDataChange={(lines) => setOrders((all) => all.map((order) => (order.id === row.id ? withLines(order, lines) : order)))}
          />
        </div>
      </div>
    ),
    [],
  );

  return (
    <div className="h-[420px] w-full overflow-hidden rounded-md border border-border">
      <DataGrid
        aria-label="Orders"
        className="h-full rounded-[inherit] border-none"
        data={orders}
        onDataChange={setOrders}
        columns={columns}
        getRowId={getRowId}
        detail={detailRows}
        renderDetail={renderDetail}
        detailHeight={detailHeight}
        defaultDetailExpanded={{ mode: "collapsed", ids: ["o0"] }}
      />
    </div>
  );
}
