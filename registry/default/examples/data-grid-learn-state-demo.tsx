"use client";

import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { DataGrid, defineColumns } from "@/registry/default/blocks/data-grid/data-grid";
import { useDataGridState } from "@/registry/default/blocks/data-grid-history/data-grid-history";

type Person = { id: string; name: string; age: number; active: boolean };

const columns = defineColumns<Person>()([
  { id: "name", header: "Name", accessorKey: "name", type: "text", width: 200, pin: "start", readOnly: (person) => !person.active },
  {
    id: "age",
    header: "Age",
    accessorKey: "age",
    type: "number",
    width: 90,
    options: { min: 0, max: 120 },
    validate: (value) => (typeof value === "number" && value < 18 ? "Must be 18 or older" : null),
  },
  { id: "active", header: "Active", accessorKey: "active", type: "checkbox", width: 90 },
  { id: "group", header: "Group", accessorFn: (person) => (person.age >= 18 ? "Adult" : "Minor"), flex: 1 },
] as const);

const initialPeople: Person[] = [
  { id: "1", name: "Ada Lovelace", age: 28, active: true },
  { id: "2", name: "Grace Hopper", age: 34, active: true },
  { id: "3", name: "Margaret Hamilton", age: 31, active: false },
];

/** The Keep edits in state step: `useDataGridState` holds the rows and the undo history; `grid.history` drives the buttons. */
export default function DataGridLearnStateDemo(): ReactNode {
  const grid = useDataGridState(initialPeople);
  return (
    <div className="flex w-full flex-col gap-2">
      <div className="flex items-center gap-2">
        <Button variant="outline" size="sm" disabled={!grid.history.canUndo} onClick={grid.history.undo}>
          Undo
        </Button>
        <Button variant="outline" size="sm" disabled={!grid.history.canRedo} onClick={grid.history.redo}>
          Redo
        </Button>
        <span className="text-sm text-muted-foreground">Edit or paste, then press Ctrl+Z (Cmd+Z on Mac) or Undo.</span>
      </div>
      <DataGrid {...grid} columns={columns} aria-label="People" className="h-[200px]" />
    </div>
  );
}
