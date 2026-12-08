"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { DataGrid, defineColumns, type DataChange } from "@/registry/default/blocks/data-grid/data-grid";

type Order = { id: string; item: string; qty: number; unitPrice: number; total: number };

const MAX_QTY = 50;
const LATENCY_MS = 600;

const columns = defineColumns<Order>()([
  { id: "item", header: "Item", accessorKey: "item", type: "text", width: 160, flex: 1 },
  { id: "qty", header: `Qty (max ${MAX_QTY})`, accessorKey: "qty", type: "number", width: 110 },
  { id: "unitPrice", header: "Unit price", accessorKey: "unitPrice", type: "number", width: 110, options: { decimals: 2 } },
  { id: "total", header: "Total (server)", accessorKey: "total", type: "number", width: 130, readOnly: true, options: { decimals: 2 } },
] as const);

/** The server prices an order: 10 or more units get 10 % off. */
const priced = (order: Order): Order => ({ ...order, total: Math.round(order.qty * order.unitPrice * (order.qty >= 10 ? 90 : 100)) / 100 });

const SEED: Order[] = [
  ["Oak desk", 2, 349],
  ["Desk lamp", 12, 39.5],
  ["Office chair", 4, 189],
  ["Monitor arm", 6, 74.9],
  ["Cable tray", 20, 18.25],
  ["Whiteboard", 1, 129],
].map(([item, qty, unitPrice], i) => priced({ id: `ord-${101 + i}`, item: String(item), qty: Number(qty), unitPrice: Number(unitPrice), total: 0 }));

const wait = () => new Promise((resolve) => setTimeout(resolve, LATENCY_MS));

/** Stand-in for the orders API: it refuses a whole batch when one quantity is over the stock, and it computes every total. */
function createOrdersApi() {
  const rows = new Map(SEED.map((row) => [row.id, row]));
  return {
    async list(): Promise<Order[]> {
      await wait();
      return [...rows.values()];
    },
    async write(ops: DataChange<Order>["ops"]): Promise<void> {
      await wait();
      const updates = ops.flatMap((op) => (op.type === "update" ? [op.row] : []));
      const over = updates.find((row) => row.qty > MAX_QTY);
      if (over) throw new Error(`${over.item}: only ${MAX_QTY} in stock`);
      for (const row of updates) rows.set(row.id, priced(row));
    },
  };
}

/** Strategy A and B of Revert or refetch after a save: a refused batch reverts, and a saved edit refetches the totals that the server computes. */
export default function DataGridSaveRevertDemo(): ReactNode {
  const api = useMemo(() => createOrdersApi(), []);
  const [data, setData] = useState<readonly Order[]>([]);
  const [status, setStatus] = useState("Loading the orders…");

  useEffect(() => {
    let cancelled = false;
    void api.list().then((rows) => {
      if (cancelled) return;
      setData(rows);
      setStatus("Edit a quantity.");
    });
    return () => {
      cancelled = true;
    };
  }, [api]);

  async function save(change: DataChange<Order>) {
    setStatus("Saving…");
    await api.write(change.ops);
    setData(await api.list());
    setStatus("Saved. The totals come from the server.");
  }

  return (
    <div className="flex w-full flex-col gap-2">
      <p className="m-0 text-sm text-muted-foreground">
        Set a Qty to 10 or more: after the save, the server total takes 10 % off. Set a Qty over {MAX_QTY}: the server refuses and the cell reverts.
      </p>
      <DataGrid
        aria-label="Orders"
        data={data}
        columns={columns}
        getRowId={(row) => row.id}
        onDataChange={setData}
        onSave={save}
        onSaveRejected={({ error }) => setStatus(`Reverted: ${error instanceof Error ? error.message : "the server refused the change"}`)}
        className="h-[260px]"
      />
      <p role="status" className="m-0 text-sm">
        {status}
      </p>
    </div>
  );
}
