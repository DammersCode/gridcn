"use client";

import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { DataGrid, defineColumns } from "@/registry/default/blocks/data-grid/data-grid";

type Order = { id: string; email: string; total: number; locked: boolean };

const orders: Order[] = [
  { id: "o-1", email: "ada@northwind.example", total: 1280, locked: false },
  { id: "o-2", email: "kofi@blueharbor.example", total: 345.5, locked: true },
  { id: "o-3", email: "yuki@alpine.example", total: 2210, locked: false },
  { id: "o-4", email: "elena@greenfield.example", total: 99.9, locked: false },
];

const FROZEN_IDS = new Set(["o-4"]);

const columns = defineColumns<Order>()([
  { id: "email", header: "Email (read-only)", accessorKey: "email", type: "text", width: 220, flex: 1, readOnly: true },
  { id: "total", header: "Total", accessorKey: "total", type: "number", width: 110, readOnly: (row) => row.locked },
  { id: "locked", header: "Locked", accessorKey: "locked", type: "checkbox", width: 90 },
] as const);

/** Column `readOnly` as a constant and as a row function, a grid-wide `readOnly` switch, and an `onBeforeEditStart` veto. */
export default function DataGridEditableColumnsDemo(): ReactNode {
  const [readOnly, setReadOnly] = useState(false);
  const [lastEnd, setLastEnd] = useState("none yet");

  return (
    <div className="flex w-full flex-col gap-2">
      <p className="m-0 text-sm text-muted-foreground">
        Double-click, press Enter, or type on a Total. Locked rows keep their total, and the last row refuses every edit. Last edit end: <span className="font-mono">{lastEnd}</span>
      </p>
      <Button type="button" size="sm" variant={readOnly ? "default" : "outline"} aria-pressed={readOnly} className="self-start" onClick={() => setReadOnly((value) => !value)}>
        Read-only grid
      </Button>
      <DataGrid
        aria-label="Orders"
        className="h-[220px] w-full"
        defaultData={orders}
        columns={columns}
        readOnly={readOnly}
        onBeforeEditStart={({ rowId }) => !FROZEN_IDS.has(rowId)}
        onEditEnd={(event) => setLastEnd(event.result)}
      />
    </div>
  );
}
