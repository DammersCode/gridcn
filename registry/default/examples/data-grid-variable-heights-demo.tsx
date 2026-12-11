"use client";

import { useMemo, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import {
  DataGridBody,
  DataGridHeader,
  DataGridProvider,
  DataGridRoot,
  defineColumns,
  useDataGridActions,
  useDataGridApi,
} from "@/registry/default/blocks/data-grid/data-grid";

type Ticket = { id: string; ticket: string; title: string; note: string; status: "Open" | "Waiting" | "Closed" };

/** `items[index]`, or a RangeError when it is missing, which would be a bug in this fixed data. */
function at<T>(items: readonly T[], index: number): T {
  const item = items[index];
  if (item === undefined) throw new RangeError(`No item at index ${index}`);
  return item;
}

const TITLES = ["Login fails on Safari", "Export misses the last row", "Slow search on 1M rows", "Typo in the invoice footer", "Dark mode contrast", "Paste drops line breaks"];
const NOTE_LINES = ["Reproduced on the staging build.", "Customer sent a screen recording.", "Waiting for the logs from the support team.", "Fix is in review, needs one more approval."];
const STATUSES = ["Open", "Waiting", "Closed"] as const;

/** 10,000 tickets; every third ticket has a note of one to three lines. */
function generateTickets(): Ticket[] {
  return Array.from({ length: 10_000 }, (_, i) => {
    const lines = i % 3 === 0 ? 1 + ((i / 3) % 3) : 0;
    return {
      id: `t${i}`,
      ticket: `T-${String(i + 1).padStart(5, "0")}`,
      title: at(TITLES, i % TITLES.length),
      note: Array.from({ length: lines }, (_, l) => at(NOTE_LINES, (i + l) % NOTE_LINES.length)).join("\n"),
      status: at(STATUSES, i % STATUSES.length),
    };
  });
}

const lineCount = (note: string) => (note ? note.split("\n").length : 0);

const columns = defineColumns<Ticket>()([
  { id: "ticket", header: "Ticket", accessorKey: "ticket", type: "text", width: 90, readOnly: true },
  { id: "title", header: "Title", accessorKey: "title", type: "text", width: 200 },
  {
    id: "note",
    header: "Note",
    accessorKey: "note",
    type: "longText",
    width: 280,
    flex: 1,
    renderCell: ({ value }) => (
      <div className="flex flex-col">
        {value.split("\n").map((line, i) => (
          <div key={i} className="truncate group-data-[lines=first]/lines:not-first:hidden">
            {line}
          </div>
        ))}
      </div>
    ),
  },
  { id: "status", header: "Status", accessorKey: "status", type: "select", options: { choices: [...STATUSES] }, width: 100 },
] as const);

const getRowId = (row: Ticket) => row.id;

type HeightMode = "all" | "first" | "auto";

function HeightControls({ mode, onModeChange }: { mode: HeightMode; onModeChange: (value: HeightMode) => void }): ReactNode {
  const actions = useDataGridActions();
  const api = useDataGridApi<Ticket>();
  const addLine = () => {
    const row = api.getRowAt(0);
    if (!row) return;
    actions.commitCellValue({ rowId: row.id, columnId: "note" }, row.note ? `${row.note}\nOne more line.` : "One more line.");
  };
  return (
    <div className="flex flex-wrap gap-2">
      <Button size="sm" variant={mode === "all" ? "default" : "outline"} onClick={() => onModeChange("all")}>
        All note lines
      </Button>
      <Button size="sm" variant={mode === "first" ? "default" : "outline"} onClick={() => onModeChange("first")}>
        First line only
      </Button>
      <Button size="sm" variant={mode === "auto" ? "default" : "outline"} onClick={() => onModeChange("auto")}>
        Measure the notes
      </Button>
      <Button size="sm" variant="outline" onClick={addLine}>
        Add a line to the first row
      </Button>
    </div>
  );
}

/** 10,000 tickets whose rows grow with their notes through getRowHeight. */
export default function DataGridVariableHeightsDemo(): ReactNode {
  const rows = useMemo(() => generateTickets(), []);
  const [mode, setMode] = useState<HeightMode>("all");
  return (
    <div className="flex w-full flex-col gap-2">
      <DataGridProvider
        defaultData={rows}
        columns={columns}
        getRowId={getRowId}
        // An inline function is fine: the grid re-reads the heights when a sampled row returns a new height.
        getRowHeight={(row, _index, { rowHeight }) => {
          if (mode === "first") return rowHeight;
          // "auto" measures the rendered note; a row without a note keeps the plain height.
          if (mode === "auto") return row.note ? "auto" : rowHeight;
          return rowHeight + 20 * (Math.max(1, lineCount(row.note)) - 1);
        }}
      >
        <HeightControls mode={mode} onModeChange={setMode} />
        <div data-lines={mode === "first" ? "first" : "all"} className="group/lines h-[380px] overflow-hidden rounded-md border border-border">
          <DataGridRoot aria-label="Tickets" className="h-full rounded-[inherit] border-none">
            <DataGridHeader />
            <DataGridBody />
          </DataGridRoot>
        </div>
      </DataGridProvider>
    </div>
  );
}
