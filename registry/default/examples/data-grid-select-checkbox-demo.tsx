"use client";

import { useState, type ReactNode } from "react";
import { DataGridProvider, DataGridRoot, DataGridHeader, DataGridBody, defineColumns } from "@/registry/default/blocks/data-grid/data-grid";

type Task = { id: string; title: string; status: string | null; done: boolean };

export const selectCheckboxDemoColumns = defineColumns<Task>()([
  { id: "title", header: "Task", accessorKey: "title", width: 160, flex: 1 },
  {
    id: "status",
    header: "Status",
    accessorKey: "status",
    type: "select",
    options: {
      choices: [
        { value: "todo", label: "To do", color: "var(--chart-1)" },
        { value: "doing", label: "In progress", color: "var(--chart-2)" },
        { value: "review", label: "In review", color: "var(--chart-3)" },
        { value: "blocked", label: "Blocked", color: "var(--chart-4)" },
      ],
    },
    width: 130,
  },
  { id: "done", header: "Done", accessorKey: "done", type: "checkbox", width: 80 },
]);

const INITIAL: Task[] = [
  { id: "t1", title: "Write the release notes", status: "doing", done: false },
  { id: "t2", title: "Fix the login form", status: "review", done: false },
  { id: "t3", title: "Update the logo", status: "todo", done: false },
  { id: "t4", title: "Move the database", status: "blocked", done: false },
  { id: "t5", title: "Plan the sprint", status: null, done: true },
];

/**
 * Press Enter on a Status cell to pick a choice, paste `in review` into it to set In review, and press Space on a Done cell to toggle it.
 */
export default function DataGridSelectCheckboxDemo(): ReactNode {
  const [data, setData] = useState<readonly Task[]>(INITIAL);
  return (
    <div className="h-[220px] w-full overflow-hidden rounded-md border border-border">
      <DataGridProvider data={data} onDataChange={setData} columns={selectCheckboxDemoColumns} getRowId={(row) => row.id}>
        <DataGridRoot aria-label="Tasks" className="h-full rounded-none border-none">
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>
    </div>
  );
}
