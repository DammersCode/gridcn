"use client";

import { useMemo, useState, type ReactNode } from "react";
import { DataGridProvider, DataGridRoot, DataGridHeader, DataGridBody, defineColumns } from "@/registry/default/blocks/data-grid/data-grid";
import { multiSelectCellType, type MultiSelectChoice, type MultiSelectValue } from "@/registry/default/blocks/data-grid-multi-select/data-grid-multi-select";

type Ticket = { id: string; title: string; labels: MultiSelectValue };

const CHOICES: MultiSelectChoice[] = [
  { value: "bug", label: "Bug", color: "var(--chart-1)" },
  { value: "feature", label: "Feature", color: "var(--chart-2)" },
  { value: "docs", label: "Docs", color: "var(--chart-3)" },
  { value: "ui", label: "UI", color: "var(--chart-4)" },
  { value: "perf", label: "Performance", color: "var(--chart-5)" },
];

const CELL_TYPES = { multiSelect: multiSelectCellType };

const INITIAL: Ticket[] = [
  { id: "t1", title: "Login button overlaps", labels: ["bug", "ui"] },
  { id: "t2", title: "Export to PDF", labels: ["feature"] },
  { id: "t3", title: "Slow first paint", labels: ["bug", "feature", "docs", "ui", "perf"] },
  { id: "t4", title: "Write the setup guide", labels: [] },
];

/**
 * A `multiSelect` column: double-click or press Enter on a Labels cell, type to filter, press Enter or click to check a label, and press
 * Enter again to save. Type a label that does not exist and pick "Create" to add it; Backspace in the empty search box unchecks the last label.
 * The third row counts the labels that do not fit as "+N": drag the edge of the Labels column to see more or fewer. Copy a cell and paste it into another to copy its labels.
 */
export default function DataGridMultiSelectDemo(): ReactNode {
  const [data, setData] = useState<readonly Ticket[]>(INITIAL);
  const [choices, setChoices] = useState(CHOICES);
  const columns = useMemo(
    () =>
      defineColumns<Ticket>()([
        { id: "title", header: "Title", accessorKey: "title", width: 180, flex: 1 },
        {
          id: "labels",
          header: "Labels",
          accessorKey: "labels",
          type: "multiSelect",
          width: 220,
          options: {
            choices,
            onCreateChoice: ({ text }) => {
              setChoices((current) => (current.some((choice) => (typeof choice === "string" ? choice : choice.value) === text) ? current : [...current, text]));
              return text;
            },
          },
        },
      ]),
    [choices],
  );
  return (
    <div className="h-[220px] w-full overflow-hidden rounded-md border border-border">
      <DataGridProvider data={data} onDataChange={setData} columns={columns} getRowId={(row) => row.id} cellTypes={CELL_TYPES}>
        <DataGridRoot aria-label="Tickets" className="h-full rounded-none border-none">
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>
    </div>
  );
}
