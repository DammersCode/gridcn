"use client";

import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { DataGrid, defineColumns, type DataGridPlugin, type OverlayPluginCtx } from "@/registry/default/blocks/data-grid/data-grid";
import { OverlayRect } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { generateDemoRows, type DemoRow } from "./demo-data";

const columns = defineColumns<DemoRow>()([
  { id: "name", header: "Name", accessorKey: "name", type: "text", width: 150, pin: "start" },
  { id: "email", header: "Email", accessorKey: "email", type: "text", width: 240 },
  { id: "role", header: "Role", accessorKey: "role", type: "text", width: 110 },
  { id: "age", header: "Age", accessorKey: "age", type: "number", width: 80 },
  { id: "joined", header: "Joined", accessorKey: "joined", type: "date", width: 120 },
  { id: "score", header: "Logins (30 days)", accessorKey: "score", type: "number", width: 140 },
] as const);

const HighlightedColumn = createContext<number | null>(null);

function ColumnOverlay(ctx: OverlayPluginCtx): ReactNode {
  const column = useContext(HighlightedColumn);
  if (column === null) return null;
  const rect = { x: column, y: ctx.clampRowStart, width: 1, height: ctx.clampRowEnd - ctx.clampRowStart };
  return <OverlayRect ctx={ctx} rect={rect} className="bg-primary/10" />;
}

function createColumnHighlight(): DataGridPlugin {
  return { name: "column-highlight", Overlay: ColumnOverlay };
}

/** A plugin `Overlay` paints a tinted band over one column that follows scroll, resize, and the pinned Name column. */
export default function DataGridPluginDemo(): ReactNode {
  const rows = useMemo(() => generateDemoRows(200), []);
  const [column, setColumn] = useState<number | null>(null);
  const [plugin] = useState(createColumnHighlight);

  return (
    <HighlightedColumn.Provider value={column}>
      <div className="flex w-full flex-col gap-2">
        <div role="group" aria-label="Tinted column" className="flex flex-wrap gap-2">
          {columns.map((col, index) => (
            <Button key={col.id} type="button" size="xs" variant={column === index ? "default" : "outline"} aria-pressed={column === index} onClick={() => setColumn(column === index ? null : index)}>
              {col.header}
            </Button>
          ))}
        </div>
        <DataGrid aria-label="People" className="h-[260px] w-full" defaultData={rows} columns={columns} getRowId={(row) => row.id} plugins={[plugin]} />
      </div>
    </HighlightedColumn.Provider>
  );
}
