"use client";

import { useMemo, type ReactNode } from "react";
import {
  DataGridProvider,
  DataGridRoot,
  DataGridHeader,
  DataGridBody,
  defineColumns,
  type CustomFilterOperator,
} from "@/registry/default/blocks/data-grid/data-grid";
import { DataGridToolbar, DataGridFilterMenu } from "@/registry/default/blocks/data-grid-toolbar/data-grid-toolbar";
import { DataGridSortList } from "@/registry/default/blocks/data-grid-sort-list/data-grid-sort-list";
import { generateDemoRows, type DemoRow } from "./demo-data";

const SENIORITY = ["Viewer", "User", "Editor", "Manager", "Admin"];
const isStaff: CustomFilterOperator = { id: "isStaff", label: "is staff", input: "none", match: (role) => role === "Manager" || role === "Admin" };

const columns = defineColumns<DemoRow>()([
  { id: "name", header: "Name", accessorKey: "name", type: "text", width: 100, flex: 1, filter: { operators: ["equals", "notEquals"] } },
  { id: "email", header: "Email", accessorKey: "email", type: "text", width: 130, flex: 2, hidden: true },
  { id: "role", header: "Role", accessorKey: "role", type: "text", width: 90, flex: 1, filter: { operators: ["gt", "lt", isStaff], compare: (a, b) => SENIORITY.indexOf(a) - SENIORITY.indexOf(b) } },
  { id: "score", header: "Logins (30 days)", accessorKey: "score", type: "number", width: 70, flex: 1, filter: { operators: ["gt", "lt"] } },
] as const);

/**
 * Name offers exact-match operators only and Logins offers gt/lt, both through column `filter.operators`. Role orders by seniority with `filter.compare` and adds a custom `isStaff` operator with `match`. Sort list shows every column via `allColumns`, including the hidden Email column.
 */
export default function DataGridFilterOperatorsDemo(): ReactNode {
  const rows = useMemo(() => generateDemoRows(60), []);

  return (
    <div className="w-full flex flex-col gap-3">
      <p className="text-sm text-muted-foreground">
        Filter Name for only equals/not equals, Logins for only greater/less than, or Role by seniority or with the custom is staff operator. Sort by Email
        even though it is hidden from the grid.
      </p>
      <div className="flex h-[420px] flex-col overflow-hidden rounded-md border border-border">
        <DataGridProvider defaultData={rows} columns={columns}>
          <DataGridToolbar>
            <DataGridFilterMenu />
            <DataGridSortList allColumns />
          </DataGridToolbar>
          <DataGridRoot aria-label="People" className="min-h-0 flex-1 rounded-none border-none">
            <DataGridHeader />
            <DataGridBody />
          </DataGridRoot>
        </DataGridProvider>
      </div>
    </div>
  );
}
