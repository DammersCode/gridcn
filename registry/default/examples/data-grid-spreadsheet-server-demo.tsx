"use client";

import { useMemo, useState, type ReactNode } from "react";
import {
  DataGridProvider,
  DataGridRoot,
  DataGridHeader,
  DataGridBody,
  defineColumns,
  type DataChange,
} from "@/registry/default/blocks/data-grid/data-grid";
import { useDataGridServerRows, type ServerRowsRequest } from "@/registry/default/blocks/data-grid-server/data-grid-server";

type Task = { id: string; title: string; owner: string };

const LATENCY_MS = 300;
const OWNERS = ["Kim", "Lee", "Sam"];

const columns = defineColumns<Task>()([
  { id: "title", header: "Title", accessorKey: "title", type: "text", width: 200, flex: 2 },
  { id: "owner", header: "Owner", accessorKey: "owner", type: "text", width: 120, flex: 1 },
] as const);

function createRow(): Task {
  return { id: crypto.randomUUID(), title: "", owner: "" };
}

const wait = (signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, LATENCY_MS);
    signal?.addEventListener("abort", () => (clearTimeout(timer), reject(signal.reason)), { once: true });
  });

/** An in-memory table behind a delay, like a REST endpoint: it refuses a row titled "refuse". */
function createSimulatedApi() {
  const table: Task[] = Array.from({ length: 1000 }, (_, i) => ({ id: `t${i + 1}`, title: `Task ${i + 1}`, owner: OWNERS[i % 3] ?? "" }));
  return {
    async fetchRows({ start, end, signal }: Pick<ServerRowsRequest, "start" | "end" | "signal">) {
      await wait(signal);
      return { rows: table.slice(start, end), totalRowCount: table.length };
    },
    async save(change: DataChange<Task>) {
      await wait();
      for (const op of change.ops) {
        if (op.type === "insert" && op.row.title.trim().toLowerCase() === "refuse") throw new Error("The server refused the row.");
        if (op.type === "insert") table.push({ ...op.row });
        const at = table.findIndex((t) => t.id === op.rowId);
        if (op.type === "update" && at >= 0) table.splice(at, 1, { ...op.row });
        if (op.type === "delete" && at >= 0) table.splice(at, 1);
      }
    },
  };
}

/** Scroll loading with a spare row: it shows once the last row of the result is loaded, and its insert goes to `onSave`. */
export default function DataGridSpreadsheetServerDemo(): ReactNode {
  const api = useMemo(() => createSimulatedApi(), []);
  const [message, setMessage] = useState("Scroll to the end and click \"Add row\". To see a refused insert, press ArrowDown onto it and type \"refuse\".");
  const server = useDataGridServerRows<Task>({
    mode: "scroll",
    fetchRows: (request) => api.fetchRows(request),
    onSave: async (change) => {
      await api.save(change);
      setMessage(`Saved ${change.ops.length} ${change.ops.length === 1 ? "change" : "changes"} from ${change.source}.`);
    },
  });

  return (
    <div className="flex w-full flex-col gap-2">
      <div className="h-80 overflow-hidden rounded-md border border-border">
        <DataGridProvider
          {...server.providerProps}
          columns={columns}
          spareRow
          enableRowDelete
          createRow={createRow}
          onError={(event) => setMessage(event.message)}
        >
          <DataGridRoot aria-label="Tasks on a server" className="h-full rounded-none border-none" {...server.rootProps}>
            <DataGridHeader />
            <DataGridBody />
          </DataGridRoot>
        </DataGridProvider>
      </div>
      <p className="text-xs text-muted-foreground" aria-live="polite">
        {message}
      </p>
    </div>
  );
}
