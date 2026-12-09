"use client";

import { useMemo, type ReactNode } from "react";
import { DataGrid, defineColumns } from "@/registry/default/blocks/data-grid/data-grid";
import { generateDemoRows, type DemoRow } from "./demo-data";

const columns = defineColumns<DemoRow>()([
  { id: "name", header: "Name", accessorKey: "name", type: "text", width: 150, flex: 2 },
  { id: "role", header: "Role", accessorKey: "role", type: "text", width: 100, flex: 1 },
  { id: "score", header: "Logins (30 days)", accessorKey: "score", type: "number", width: 90, flex: 1 },
] as const);

/** A grid that holds at most 50 rows: it never needs 15,000,000 px, so it turns scroll scaling off. */
export default function DataGridScrollScalingOffDemo(): ReactNode {
  const rows = useMemo(() => generateDemoRows(50), []);
  // 50 rows of 36 px need 1,800 px, far below 15,000,000 px. The prop saves 0 B of download.
  return <DataGrid aria-label="People" className="h-[320px] w-full" defaultData={rows} columns={columns} getRowId={(row) => row.id} enableScrollScaling={false} />;
}
