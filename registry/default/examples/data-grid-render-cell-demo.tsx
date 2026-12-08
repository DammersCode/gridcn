"use client";

import type { ReactNode } from "react";
import { DataGrid, defineColumns } from "@/registry/default/blocks/data-grid/data-grid";

type Player = { id: string; name: string; score: number | null; status: string };

const players: Player[] = [
  { id: "pl-1", name: "Amara Okafor", score: 92, status: "Active" },
  { id: "pl-2", name: "Jonas Larsen", score: 67, status: "Injured" },
  { id: "pl-3", name: "Sofia Alvarez", score: 78, status: "Active" },
  { id: "pl-4", name: "Ravi Qureshi", score: 41, status: "Bench" },
  { id: "pl-5", name: "Clara Moreau", score: null, status: "Bench" },
];

const STATUS_CLASS: Record<string, string> = {
  Active: "bg-primary/15 text-primary",
  Injured: "bg-destructive/15 text-destructive",
};

const columns = defineColumns<Player>()([
  { id: "name", header: "Name", accessorKey: "name", type: "text", width: 160, flex: 1 },
  {
    id: "score",
    header: "Score",
    accessorKey: "score",
    type: "number",
    width: 160,
    renderCell: ({ value }) => (
      <div className="h-2 w-full rounded-full bg-muted">
        <span className="sr-only">{value}</span>
        <div className="h-full rounded-full bg-primary" style={{ width: `${value ?? 0}%` }} />
      </div>
    ),
  },
  {
    id: "status",
    header: "Status",
    accessorKey: "status",
    type: "select",
    options: { choices: ["Active", "Injured", "Bench"] },
    width: 120,
    renderCell: ({ value }) => (
      <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_CLASS[value ?? ""] ?? "bg-muted text-muted-foreground"}`}>{value}</span>
    ),
  },
] as const);

/** `renderCell` draws a score bar and a status badge; the number and select types keep editing, sorting, and copying. */
export default function DataGridRenderCellDemo(): ReactNode {
  return (
    <div className="flex w-full flex-col gap-2">
      <p className="m-0 text-sm text-muted-foreground">Press Enter on a score to edit the number, or copy a badge to get its text.</p>
      <DataGrid aria-label="Players" className="h-[240px] w-full" defaultData={players} columns={columns} />
    </div>
  );
}
