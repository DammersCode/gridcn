"use client";

import type { ReactNode } from "react";
import { DataGridBody, DataGridHeader, DataGridProvider, DataGridRoot, defineColumns, type GetRowClassName } from "@/registry/default/blocks/data-grid/data-grid";
import { useDataGridState } from "@/registry/default/blocks/data-grid-history/data-grid-history";
import { DataGridColumnsMenu, DataGridFilterMenu, DataGridSearch, DataGridToolbar } from "@/registry/default/blocks/data-grid-toolbar/data-grid-toolbar";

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

const dimInactive: GetRowClassName<Person> = ({ row }) => (row.active ? undefined : "text-muted-foreground");

/** The Style the grid step: comfortable rows, a muted row for each inactive person, and a shadow on the root. */
export default function DataGridLearnStyleDemo(): ReactNode {
  const grid = useDataGridState(people);
  return (
    <div className="flex w-full flex-col gap-2">
      <DataGridProvider {...grid} columns={columns}>
        <DataGridToolbar>
          <DataGridSearch />
          <DataGridFilterMenu />
          <DataGridColumnsMenu />
        </DataGridToolbar>
        <DataGridRoot aria-label="People" className="h-[240px] shadow-sm" density="comfortable" getRowClassName={dimInactive}>
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>
      <p className="m-0 text-sm text-muted-foreground">Check Active for Margaret Hamilton: her row takes the normal text color.</p>
    </div>
  );
}
