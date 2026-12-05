"use client";

import { useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { DataGridProvider, DataGridRoot, DataGridHeader, DataGridBody, defineColumns, type GridErrorEvent } from "@/registry/default/blocks/data-grid/data-grid";
import { useDataGridServerRows } from "@/registry/default/blocks/data-grid-server/data-grid-server";
import { Button } from "@/components/ui/button";
import { Toaster } from "@/components/ui/sonner";

type Task = { id: string; title: string; owner: string };

const columns = defineColumns<Task>()([
  { id: "title", header: "Title", accessorKey: "title", type: "text", width: 200, flex: 1 },
  { id: "owner", header: "Owner", accessorKey: "owner", type: "text", width: 140 },
] as const);

/** `items[index]`, or a RangeError when it is missing, which would be a bug in this fixed data. */
function at<T>(items: readonly T[], index: number): T {
  const item = items[index];
  if (item === undefined) throw new RangeError(`No item at index ${index}`);
  return item;
}

const OWNERS = ["Ada", "Grace", "Linus"];
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// One toast per code: a second failure of the same kind replaces the first.
function showErrorToast(event: GridErrorEvent) {
  toast.error(event.message, { id: event.code, action: event.retry ? { label: "Retry", onClick: event.retry } : undefined });
}

const SEED_TASKS = Array.from({ length: 30 }, (_, i): Task => ({ id: `t${i + 1}`, title: `Task ${i + 1}`, owner: at(OWNERS, i % OWNERS.length) }));

/**
 * One `onError` callback shows a toast for each failed operation of the grid. "Fail next load" makes the next request of
 * `useDataGridServerRows` fail: the toast offers Retry, which loads again. With "Refuse saves" on, an edit is refused: the
 * grid reverts the cell, marks the row, and the toast says how many rows were not saved.
 */
export default function DataGridErrorToastsDemo(): ReactNode {
  const db = useRef(SEED_TASKS);
  const failNextLoad = useRef(false);
  const [refuseSaves, setRefuseSaves] = useState(false);

  const server = useDataGridServerRows<Task>({
    defaultPageSize: 50,
    fetchRows: async ({ page, pageSize }) => {
      await wait(300);
      if (failNextLoad.current) {
        failNextLoad.current = false;
        throw new Error("The server did not answer");
      }
      return { rows: db.current.slice((page - 1) * pageSize, page * pageSize), totalRowCount: db.current.length };
    },
    onSave: async (change) => {
      await wait(300);
      if (refuseSaves) throw new Error("The server refused the change");
      for (const op of change.ops) {
        if (op.type !== "update") continue;
        db.current = db.current.map((task) => (task.id === op.rowId ? { ...task, ...op.row } : task));
      }
    },
  });

  return (
    <div className="flex w-full flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => {
            failNextLoad.current = true;
            server.refresh();
          }}
        >
          Fail next load
        </Button>
        <Button type="button" variant="outline" size="sm" aria-pressed={refuseSaves} onClick={() => setRefuseSaves((on) => !on)}>
          Refuse saves: {refuseSaves ? "on" : "off"}
        </Button>
      </div>
      <div className="flex h-[360px] flex-col overflow-hidden rounded-md border border-border">
        <DataGridProvider {...server.providerProps} columns={columns} onError={showErrorToast}>
          <DataGridRoot aria-label="Tasks" className="min-h-0 flex-1 rounded-none border-none" {...server.rootProps}>
            <DataGridHeader />
            <DataGridBody />
          </DataGridRoot>
        </DataGridProvider>
      </div>
      <Toaster />
    </div>
  );
}
