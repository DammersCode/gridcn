"use client";

import { useMemo, type ReactNode } from "react";
import {
  DataGridBody,
  DataGridHeader,
  DataGridProvider,
  DataGridRoot,
  defineColumns,
  useDataGridLabels,
  useDataGridLiveAnnouncement,
} from "@/registry/default/blocks/data-grid/data-grid";
import { DataGridHeaderFilter } from "@/registry/default/blocks/data-grid-toolbar/data-grid-toolbar";
import { generateDemoRows, type DemoRow } from "./demo-data";

const columns = defineColumns<DemoRow>()([
  { id: "name", header: "Name", accessorKey: "name", type: "text", width: 140, flex: 2 },
  { id: "role", header: "Role", accessorKey: "role", type: "text", width: 110, flex: 1 },
  { id: "score", header: "Logins (30 days)", accessorKey: "score", type: "number", width: 90, flex: 1 },
] as const);

/** This grid announces only checked rows and result counts. A grid with more features has more kinds. */
function LastAnnouncement(): ReactNode {
  const record = useDataGridLiveAnnouncement();
  const { grid } = useDataGridLabels();
  const spoken = record === null ? "none yet" : record.kind === "rowsChecked" ? grid.rowsChecked(record.count) : record.count === 0 ? grid.noResults : grid.resultsCount(record.count);
  return (
    <p className="m-0 min-h-6 rounded-md border px-2 py-1 text-sm" aria-hidden="true">
      Last announcement: <span className="font-medium">{spoken}</span>
    </p>
  );
}

export default function DataGridAnnouncementsDemo(): ReactNode {
  const rows = useMemo(() => generateDemoRows(50), []);

  return (
    <div className="flex w-full flex-col gap-2">
      <p className="m-0 text-sm text-muted-foreground">
        Check rows with the markers or <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>Space</kbd>, or filter a column.
        The line below shows the text a screen reader hears from the grid&apos;s live region.
      </p>
      <DataGridProvider defaultData={rows} columns={columns} rowMarkers="checkbox" announceResults>
        <LastAnnouncement />
        <DataGridRoot aria-label="People" className="h-[360px]" renderHeaderFilter={(ctx) => <DataGridHeaderFilter {...ctx} />}>
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>
    </div>
  );
}
