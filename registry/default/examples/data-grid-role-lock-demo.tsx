"use client";

import { useMemo, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { DataGrid, defineColumns, type ColumnDef } from "@/registry/default/blocks/data-grid/data-grid";

type Role = "admin" | "member" | "guest";
type Order = { id: string; customerName: string; price: number; internalNote: string; locked: boolean };

const ROLES: readonly Role[] = ["admin", "member", "guest"];

const orders: Order[] = [
  { id: "SO-3101", customerName: "Northwind Traders", price: 1280, internalNote: "Pays late, ask for a deposit.", locked: false },
  { id: "SO-3102", customerName: "Blue Harbor Cafe", price: 345.5, internalNote: "Invoiced, do not change.", locked: true },
  { id: "SO-3103", customerName: "Alpine Outfitters", price: 2210, internalNote: "Key account.", locked: false },
];

function useOrderColumns(role: Role): ColumnDef<Order>[] {
  return useMemo(() => {
    const columns = defineColumns<Order>()([
      { id: "customerName", header: "Customer", accessorKey: "customerName", type: "text", width: 180, flex: 1 },
      { id: "price", header: "Price", accessorKey: "price", type: "number", width: 110, readOnly: (row) => role !== "admin" || row.locked },
      { id: "internalNote", header: "Internal note", accessorKey: "internalNote", type: "text", width: 220 },
      { id: "locked", header: "Locked", accessorKey: "locked", type: "checkbox", width: 90, readOnly: true },
    ]);
    return columns.filter((column) => role !== "guest" || column.id !== "internalNote");
  }, [role]);
}

/** A column `readOnly` function and a filtered `columns` array follow the role of the signed-in user. */
export default function DataGridRoleLockDemo(): ReactNode {
  const [role, setRole] = useState<Role>("member");
  const columns = useOrderColumns(role);

  return (
    <div className="flex w-full flex-col gap-2">
      <p className="m-0 text-sm text-muted-foreground">Only an admin edits a price, and nobody edits a locked order. A guest gets no internal note column.</p>
      <div role="group" aria-label="Signed-in role" className="flex gap-2">
        {ROLES.map((r) => (
          <Button key={r} type="button" size="xs" variant={role === r ? "default" : "outline"} aria-pressed={role === r} onClick={() => setRole(r)}>
            {r}
          </Button>
        ))}
      </div>
      <DataGrid aria-label="Orders" className="h-[180px] w-full" defaultData={orders} columns={columns} />
    </div>
  );
}
