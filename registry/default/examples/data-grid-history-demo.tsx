"use client";

import type { ReactNode } from "react";
import {
  DataGridProvider,
  DataGridRoot,
  DataGridHeader,
  DataGridBody,
  defineColumns,
} from "@/registry/default/blocks/data-grid/data-grid";
import { useDataGridState } from "@/registry/default/blocks/data-grid-history/data-grid-history";
import { Button } from "@/components/ui/button";
import { generateDemoRows, type DemoRow } from "./demo-data";

const columns = defineColumns<DemoRow>()([
  { id: "name", header: "Name", accessorKey: "name", type: "text", width: 150, flex: 2 },
  {
    id: "role",
    header: "Role",
    accessorKey: "role",
    type: "select",
    options: {
      choices: [
        "Admin",
        "User",
        "Editor",
        "Viewer",
        "Manager",
      ],
    },
    width: 120,
    flex: 1,
  },
  { id: "score", header: "Logins (30 days)", accessorKey: "score", type: "number", width: 90, flex: 1 },
] as const);

const seedRows = generateDemoRows(6);

/**
 * `useDataGridState` quick start: wires data + operation-based history + `onDataChange` together.
 * Edit a cell, then use the buttons (or Ctrl+Z / Ctrl+Y) to undo/redo.
 */
export default function DataGridHistoryDemo(): ReactNode {
  const grid = useDataGridState(seedRows, { getRowId: (row) => row.id });

  return (
    <div className="w-full flex h-[300px] flex-col gap-2">
      <p className="text-sm text-muted-foreground">
        Edit a cell, then undo/redo with the buttons below or Ctrl+Z / Ctrl+Y (Cmd on Mac).
      </p>
      <div className="flex gap-2">
        <Button variant="outline" size="sm" disabled={!grid.history.canUndo} onClick={grid.history.undo}>
          Undo
        </Button>
        <Button variant="outline" size="sm" disabled={!grid.history.canRedo} onClick={grid.history.redo}>
          Redo
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-hidden rounded-md border border-border">
        <DataGridProvider {...grid} columns={columns}>
          <DataGridRoot aria-label="People" className="h-full rounded-none border-none">
            <DataGridHeader />
            <DataGridBody />
          </DataGridRoot>
        </DataGridProvider>
      </div>
    </div>
  );
}
