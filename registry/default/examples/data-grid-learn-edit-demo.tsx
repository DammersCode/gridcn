"use client";

import type { ReactNode } from "react";
import { DataGrid, defineColumns } from "@/registry/default/blocks/data-grid/data-grid";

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

const people: Person[] = [
  { id: "1", name: "Ada Lovelace", age: 28, active: true },
  { id: "2", name: "Grace Hopper", age: 34, active: true },
  { id: "3", name: "Margaret Hamilton", age: 31, active: false },
];

/** The Edit cells step: the Name of an inactive person is locked, and an Age under 18 never enters the data. */
export default function DataGridLearnEditDemo(): ReactNode {
  return (
    <div className="flex w-full flex-col gap-2">
      <p className="m-0 text-sm text-muted-foreground">
        Type in the Name of Margaret Hamilton: the cell stays locked. Type 12 in an Age cell and press Enter: the editor shows the message.
      </p>
      <DataGrid defaultData={people} columns={columns} aria-label="People" className="h-[200px]" />
    </div>
  );
}
