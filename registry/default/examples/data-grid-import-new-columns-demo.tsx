"use client";

import { useCallback, useId, useState, type ReactNode } from "react";
import {
  DataGridProvider,
  DataGridRoot,
  DataGridHeader,
  DataGridBody,
  type ColumnDef,
} from "@/registry/default/blocks/data-grid/data-grid";
import { useDataGridState } from "@/registry/default/blocks/data-grid-history/data-grid-history";
import { DataGridToolbar } from "@/registry/default/blocks/data-grid-toolbar/data-grid-toolbar";
import { DataGridImportButton, type ImportNewColumn } from "@/registry/default/blocks/data-grid-io/data-grid-io";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";

type Contact = { id: string; name: string; email: string } & Record<string, unknown>;

const initialColumns: ColumnDef<Contact>[] = [
  { id: "name", header: "Name", accessorKey: "name", type: "text", width: 140 },
  { id: "email", header: "Email", accessorKey: "email", type: "text", width: 200 },
];

const seedRows: Contact[] = [
  { id: "c1", name: "Ada Lovelace", email: "ada@example.com" },
  { id: "c2", name: "Alan Turing", email: "alan@example.com" },
];

function createImportedRow(): Contact {
  return { id: crypto.randomUUID(), name: "", email: "" };
}

/** Import that keeps file columns the grid lacks: "Add as new column" in the mapping menu calls onAddColumns, which adds them to the columns state. */
export default function DataGridImportNewColumnsDemo(): ReactNode {
  const grid = useDataGridState(seedRows, { getRowId: (row) => row.id });
  const [columns, setColumns] = useState(initialColumns);
  const [explicit, setExplicit] = useState(false);
  const switchId = useId();
  const addColumns = useCallback((added: ImportNewColumn[]) => {
    setColumns((current) => [
      ...current,
      ...added.map(({ id, header, type }) => ({ id, header, accessorKey: id, type, width: 140 })),
    ]);
  }, []);

  return (
    <div className="flex w-full flex-col gap-3">
      <p className="text-sm text-muted-foreground">
        Import a csv or xlsx file with more columns than the grid. In the mapping menu of a column,
        pick &quot;Add as new column&quot; to keep it as a grid column.
      </p>
      <div className="flex items-center gap-2">
        <Switch id={switchId} checked={explicit} onCheckedChange={setExplicit} />
        <Label htmlFor={switchId}>Map every column by hand</Label>
      </div>
      <div className="flex h-[320px] flex-col overflow-hidden rounded-md border border-border">
        <DataGridProvider {...grid} columns={columns}>
          <DataGridToolbar>
            <DataGridImportButton createRow={createImportedRow} onAddColumns={addColumns} mappingMode={explicit ? "explicit" : "auto"} />
          </DataGridToolbar>
          <DataGridRoot aria-label="Contacts" className="min-h-0 flex-1 rounded-none border-none">
            <DataGridHeader />
            <DataGridBody />
          </DataGridRoot>
        </DataGridProvider>
      </div>
    </div>
  );
}
