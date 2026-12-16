"use client";

import { useState, type ReactNode } from "react";
import { DataGrid, defineColumns } from "@/registry/default/blocks/data-grid/data-grid";
import { dateTimeCellType } from "@/registry/default/blocks/data-grid-date-time/data-grid-date-time";

type Session = { id: string; title: string; startsAt: string | null };

const INITIAL: Session[] = [
  { id: "s1", title: "Kickoff", startsAt: "2026-03-29T00:30:00.000Z" },
  { id: "s2", title: "Design review", startsAt: "2026-03-29T08:00:00.000Z" },
  { id: "s3", title: "Retro", startsAt: "2026-10-25T00:30:00.000Z" },
  { id: "s4", title: "Planning", startsAt: "2026-11-27T13:30:00.000Z" },
  { id: "s5", title: "Unscheduled", startsAt: null },
];

// A pinned locale, zone, and 24-hour format render the same text on the server and in every browser.
const CELL_TYPES = { dateTime: dateTimeCellType };

const DISPLAY: Intl.DateTimeFormatOptions = { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" };

export const dateTimeDemoColumns = defineColumns<Session>()([
  { id: "title", header: "Session", accessorKey: "title", width: 140, flex: 1 },
  { id: "berlin", header: "Berlin", accessorKey: "startsAt", type: "dateTime", options: { timeZone: "Europe/Berlin", locale: "en-GB", displayFormat: DISPLAY }, width: 170, flex: 1 },
  { id: "newYork", header: "New York", accessorKey: "startsAt", type: "dateTime", options: { timeZone: "America/New_York", locale: "en-US", displayFormat: DISPLAY }, width: 170, flex: 1 },
] as const);

/**
 * One instant per row in two `dateTime` columns: each shows and reads wall time in its own zone. Press Enter on a
 * time, type `2026-03-29 02:30` (a Berlin time that the spring-forward gap skips, stored as 03:30) or pick a day, then press Enter.
 */
export default function DataGridDateTimeDemo(): ReactNode {
  const [data, setData] = useState<readonly Session[]>(INITIAL);
  return (
    <div className="h-[240px] w-full overflow-hidden rounded-md border border-border">
      <DataGrid aria-label="Sessions" data={data} onDataChange={setData} columns={dateTimeDemoColumns} cellTypes={CELL_TYPES} getRowId={(row) => row.id} className="h-full rounded-none border-none" />
    </div>
  );
}
