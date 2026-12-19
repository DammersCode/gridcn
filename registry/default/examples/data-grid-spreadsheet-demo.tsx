"use client";

import { useId, useMemo, useRef, useState, type ReactNode } from "react";
import { PlusIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  DataGridProvider,
  DataGridRoot,
  DataGridHeader,
  DataGridBody,
  type ColumnDefOf,
  type DataGridApi,
  type DataGridColumnActions,
  type HeaderEndRenderer,
} from "@/registry/default/blocks/data-grid/data-grid";
import { DataGridContextMenu, DataGridHeaderDropdown } from "@/registry/default/blocks/data-grid-context-menu/data-grid-context-menu";
import { useDataGridHistory } from "@/registry/default/blocks/data-grid-history/data-grid-history";

type SheetRow = { id: string } & Record<string, string>;
type SheetColumn = { id: string; title: string };

const initialColumns: SheetColumn[] = [
  { id: "item", title: "Item" },
  { id: "owner", title: "Owner" },
  { id: "status", title: "Status" },
];

const initialRows: SheetRow[] = [
  { id: "r1", item: "Write the brief", owner: "Kim", status: "Done" },
  { id: "r2", item: "Pick a venue", owner: "Lee", status: "Open" },
  { id: "r3", item: "Send invites", owner: "Sam", status: "Open" },
];

function createRow(): SheetRow {
  return { id: crypto.randomUUID() };
}

const renderHeaderEnd: HeaderEndRenderer = ({ addColumn, label }) =>
  addColumn ? (
    <Button size="icon" variant="ghost" className="size-7" aria-label={label} onClick={addColumn}>
      <PlusIcon />
    </Button>
  ) : null;

/** A table editor: click or type into the last row to add a row, use "+" or the header menu to add, rename, delete and move columns, and undo each step with Ctrl+Z. */
export default function DataGridSpreadsheetDemo(): ReactNode {
  const [sheetColumns, setSheetColumns] = useState(initialColumns);
  const [lastAction, setLastAction] = useState("none yet");
  const [addRows, setAddRows] = useState(true);
  const [addColumns, setAddColumns] = useState(true);
  const switchId = useId();
  const gridRef = useRef<DataGridApi<SheetRow>>(null);
  const { plugin } = useDataGridHistory<SheetRow>();

  const columns = useMemo<ColumnDefOf<SheetRow>[]>(() => sheetColumns.map((c) => ({ id: c.id, header: c.title, accessorKey: c.id, type: "text", width: 160 })), [sheetColumns]);

  const columnActions = useMemo<DataGridColumnActions<SheetRow>>(() => ({
    insert: (at) => {
      const id = at.column?.id ?? `col-${crypto.randomUUID().slice(0, 8)}`;
      setSheetColumns((prev) => [...prev.slice(0, at.index), { id, title: at.column ? String(at.column.header) : `Column ${prev.length + 1}` }, ...prev.slice(at.index)]);
      setLastAction(`insert ${id} at ${at.index}`);
      if (!at.column) gridRef.current?.actions.startColumnRename(id);
    },
    rename: (columnId, title) => {
      setSheetColumns((prev) => prev.map((c) => (c.id === columnId ? { ...c, title } : c)));
      setLastAction(`rename ${columnId} to "${title}"`);
    },
    remove: (columnIds) => {
      setSheetColumns((prev) => prev.filter((c) => !columnIds.includes(c.id)));
      setLastAction(`remove ${columnIds.join(", ")}`);
    },
    move: (columnId, toIndex) => {
      setSheetColumns((prev) => {
        const column = prev.find((c) => c.id === columnId);
        const rest = prev.filter((c) => c.id !== columnId);
        return column ? [...rest.slice(0, toIndex), column, ...rest.slice(toIndex)] : prev;
      });
      setLastAction(`move ${columnId} to ${toIndex}`);
    },
  }), []);

  return (
    <div className="flex w-full flex-col gap-2">
      <div className="flex flex-wrap items-center gap-4">
        <div className="flex items-center gap-2">
          <Switch id={`${switchId}-rows`} checked={addRows} onCheckedChange={setAddRows} />
          <Label htmlFor={`${switchId}-rows`}>Add row</Label>
        </div>
        <div className="flex items-center gap-2">
          <Switch id={`${switchId}-columns`} checked={addColumns} onCheckedChange={setAddColumns} />
          <Label htmlFor={`${switchId}-columns`}>Add column</Label>
        </div>
      </div>
      <DataGridProvider
        ref={gridRef}
        defaultData={initialRows}
        columns={columns}
        getRowId={(row) => row.id}
        spareRow={addRows}
        enableRowDelete
        createRow={createRow}
        columnActions={columnActions}
        enableColumnSelection
        rowMarkers="number"
        plugins={[plugin]}
      >
        <DataGridContextMenu>
          <DataGridRoot
            className="h-72"
            aria-label="Spreadsheet editing"
            renderHeaderEnd={addColumns ? renderHeaderEnd : undefined}
            alwaysShowHeaderMenu
            renderHeaderMenu={(ctx) => <DataGridHeaderDropdown {...ctx} />}
          >
            <DataGridHeader />
            <DataGridBody />
          </DataGridRoot>
        </DataGridContextMenu>
      </DataGridProvider>
      <p className="text-xs text-muted-foreground">Last column action: {lastAction}</p>
    </div>
  );
}
