"use client";

import { useMemo, useState, type ReactNode } from "react";
import { DataGrid, type ColumnDefOf, type DataChange, type DataGridColumnActions } from "@/registry/default/blocks/data-grid/data-grid";
import { useDataGridFill } from "@/registry/default/blocks/data-grid-fill/data-grid-fill";
import { useDataGridHistory } from "@/registry/default/blocks/data-grid-history/data-grid-history";
import { useDataGridServerRows, type ServerRowsRequest } from "@/registry/default/blocks/data-grid-server/data-grid-server";

type SheetRow = { id: string } & Record<string, string>;

const LATENCY_MS = 400;
const wait = () => new Promise<void>((resolve) => setTimeout(resolve, LATENCY_MS));

/** An in-memory server that stores the columns of the sheet beside its rows, and saves only cells of a column it knows. */
function createSimulatedApi() {
  const columnIds = ["item", "owner"];
  const rows: SheetRow[] = Array.from({ length: 30 }, (_, i) => ({ id: `r${i + 1}`, item: `Item ${i + 1}`, owner: ["Kim", "Lee", "Sam"][i % 3] ?? "" }));
  const known = (row: SheetRow): SheetRow => {
    const kept: SheetRow = { id: row.id };
    for (const id of columnIds) {
      const value = row[id];
      if (value !== undefined) kept[id] = value;
    }
    return kept;
  };
  return {
    columnIds: () => [...columnIds],
    async fetchRows({ start, end }: Pick<ServerRowsRequest, "start" | "end">) {
      await wait();
      return { rows: rows.slice(start, end), totalRowCount: rows.length };
    },
    /** `restoredId` is the id of a column that a redo brings back. */
    async insertColumns(index: number, count: number, restoredId?: string) {
      await wait();
      columnIds.splice(index, 0, ...(restoredId ? [restoredId] : Array.from({ length: count }, () => crypto.randomUUID())));
      return [...columnIds];
    },
    async removeColumns(ids: readonly string[]) {
      await wait();
      for (const id of ids) columnIds.splice(columnIds.indexOf(id), 1);
      return [...columnIds];
    },
    async save(change: DataChange<SheetRow>) {
      await wait();
      for (const op of change.ops) {
        if (op.type === "insert") rows.push(known(op.row));
        const at = rows.findIndex((row) => row.id === op.rowId);
        if (op.type === "delete" && at !== -1) rows.splice(at, 1);
        if (op.type === "update" && at !== -1) rows[at] = known(op.row);
      }
    },
  };
}

/** The sheet on a server: `insert` stores the columns first, then `onSave` gets the text and its new rows as one change. */
export default function DataGridSheetServerDemo(): ReactNode {
  const [api] = useState(createSimulatedApi);
  const [columnIds, setColumnIds] = useState(api.columnIds);
  const fill = useDataGridFill();
  const history = useDataGridHistory<SheetRow>();
  const [message, setMessage] = useState("Type into a blank column, or scroll down and type into a blank row.");
  const columns = useMemo<ColumnDefOf<SheetRow>[]>(() => columnIds.map((id, i) => ({ id, header: i === 0 ? "Item" : i === 1 ? "Owner" : `Column ${i + 1}`, accessorKey: id, type: "text" })), [columnIds]);
  const columnActions = useMemo<DataGridColumnActions<SheetRow>>(
    () => ({
      insert: async ({ index, count, column }) => {
        setMessage(`Storing ${count} ${count === 1 ? "column" : "columns"}…`);
        setColumnIds(await api.insertColumns(index, count, column?.id));
      },
      remove: async (ids) => setColumnIds(await api.removeColumns(ids)),
    }),
    [api],
  );
  const server = useDataGridServerRows<SheetRow>({
    mode: "scroll",
    fetchRows: (request) => api.fetchRows(request),
    onSave: async (change) => {
      await api.save(change);
      setMessage(`Saved one change with ${change.ops.length} ${change.ops.length === 1 ? "operation" : "operations"}.`);
    },
  });

  return (
    <div className="flex w-full flex-col gap-2">
      <DataGrid
        {...server.gridProps}
        className="h-80 w-full"
        aria-label="Sheet on a server"
        columns={columns}
        createRow={() => ({ id: crypto.randomUUID() })}
        columnActions={columnActions}
        spareRow="grow"
        spareColumn="grow"
        rowMarkers="number"
        plugins={[history.plugin, fill.plugin]}
      />
      <p className="text-xs text-muted-foreground" aria-live="polite">
        {message}
      </p>
    </div>
  );
}
