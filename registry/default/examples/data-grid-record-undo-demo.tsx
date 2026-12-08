"use client";

import { useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { DataGrid, defineColumns } from "@/registry/default/blocks/data-grid/data-grid";
import { useDataGridHistory } from "@/registry/default/blocks/data-grid-history/data-grid-history";

type Guest = { id: string; name: string; table: number };

const lists: Record<"Friday" | "Saturday", Guest[]> = {
  Friday: [
    { id: "f-1", name: "Ada Becker", table: 1 },
    { id: "f-2", name: "Kofi Mensah", table: 1 },
    { id: "f-3", name: "Yuki Tanaka", table: 2 },
  ],
  Saturday: [
    { id: "s-1", name: "Elena Rossi", table: 3 },
    { id: "s-2", name: "Omar Haddad", table: 3 },
  ],
};

const columns = defineColumns<Guest>()([
  { id: "name", header: "Guest", accessorKey: "name", type: "text", width: 180, flex: 1 },
  { id: "table", header: "Table", accessorKey: "table", type: "number", width: 90 },
] as const);

/** `record` adds a row as one undo entry, and `datasetKey` clears the history when the list changes. */
export default function DataGridRecordUndoDemo(): ReactNode {
  const [day, setDay] = useState<keyof typeof lists>("Friday");
  const [data, setData] = useState<readonly Guest[]>(lists.Friday);
  const history = useDataGridHistory<Guest>({ datasetKey: day });
  const nextId = useRef(1);

  const addGuest = () => {
    const row = { id: `new-${nextId.current++}`, name: "New guest", table: 1 };
    history.record({ ops: [{ type: "insert", rowId: row.id, row, index: data.length }] }, "Add guest");
  };

  const openList = (next: keyof typeof lists) => {
    setData(lists[next]);
    setDay(next);
  };

  return (
    <div className="flex w-full flex-col gap-2">
      <p className="m-0 text-sm text-muted-foreground">Add a guest, then undo it with the button or Ctrl+Z. Switching the list clears the history.</p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" variant="outline" onClick={addGuest}>
          Add guest
        </Button>
        <Button type="button" size="sm" variant="outline" disabled={!history.canUndo} onClick={history.undo}>
          Undo
        </Button>
        <Button type="button" size="sm" variant="outline" disabled={!history.canRedo} onClick={history.redo}>
          Redo
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={() => openList(day === "Friday" ? "Saturday" : "Friday")}>
          Open {day === "Friday" ? "Saturday" : "Friday"}
        </Button>
      </div>
      <DataGrid aria-label="Guests" className="h-[220px] w-full" data={data} columns={columns} onDataChange={setData} plugins={[history.plugin]} />
    </div>
  );
}
