"use client";

import { useMemo, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import {
  DataGridBody,
  DataGridHeader,
  DataGridProvider,
  DataGridRoot,
  defineColumns,
  type ColumnLayout,
  type FilterJoinOperator,
  type FilterNode,
  type SortSpec,
} from "@/registry/default/blocks/data-grid/data-grid";
import { DataGridSortList } from "@/registry/default/blocks/data-grid-sort-list/data-grid-sort-list";
import { DataGridColumnsMenu, DataGridFilterMenu, DataGridSearch, DataGridToolbar } from "@/registry/default/blocks/data-grid-toolbar/data-grid-toolbar";
import { generateDemoRows, type DemoRow } from "./demo-data";

type SavedView = { sort: SortSpec[]; filters: FilterNode[]; filterJoin: FilterJoinOperator; search: string; layout: ColumnLayout };

const VIEW_KEY = "gridcn-remember-view-demo";

// The grid drops each saved part that names no column, so any object is safe to pass on.
function isView(value: unknown): value is Partial<SavedView> {
  return typeof value === "object" && value !== null;
}

function readView(): Partial<SavedView> {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(VIEW_KEY) ?? "{}");
    return isView(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function saveView(patch: Partial<SavedView>): void {
  try {
    window.localStorage.setItem(VIEW_KEY, JSON.stringify({ ...readView(), ...patch }));
  } catch {
    // Storage is unavailable in private mode; the view still lives in the grid for this visit.
  }
}

const columns = defineColumns<DemoRow>()([
  { id: "name", header: "Name", accessorKey: "name", type: "text", width: 150, flex: 2 },
  { id: "role", header: "Role", accessorKey: "role", type: "text", width: 100, flex: 1 },
  { id: "age", header: "Age", accessorKey: "age", type: "number", width: 80 },
  { id: "score", header: "Logins (30 days)", accessorKey: "score", type: "number", width: 100 },
] as const);

/** Five default props seed sort, filters, join, search, and layout from localStorage, and their callbacks save each change. */
export default function DataGridRememberViewDemo(): ReactNode {
  const rows = useMemo(() => generateDemoRows(20), []);
  const [generation, setGeneration] = useState(0);

  const reset = () => {
    try {
      window.localStorage.removeItem(VIEW_KEY);
    } catch {
      // Nothing to clear without storage.
    }
    setGeneration((g) => g + 1);
  };

  return (
    <div className="flex h-[360px] w-full flex-col gap-2">
      <p className="m-0 text-sm text-muted-foreground">Sort, filter, search, or resize a column, then reload the page: the view comes back.</p>
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-md border border-border">
        <DataGridProvider
          key={generation}
          defaultData={rows}
          columns={columns}
          getRowId={(row) => row.id}
          defaultSortState={() => readView().sort}
          defaultFilterState={() => readView().filters}
          defaultFilterJoin={() => readView().filterJoin}
          defaultSearchText={() => readView().search}
          defaultColumnLayout={() => readView().layout}
          onSortStateChange={(sort) => saveView({ sort })}
          onFilterStateChange={(filters) => saveView({ filters })}
          onFilterJoinChange={(filterJoin) => saveView({ filterJoin })}
          onSearchTextChange={(search) => saveView({ search })}
          onColumnLayoutChange={(layout) => saveView({ layout })}
        >
          <DataGridToolbar>
            <DataGridSearch />
            <DataGridFilterMenu />
            <DataGridSortList allColumns />
            <DataGridColumnsMenu />
            <Button type="button" variant="outline" size="sm" className="ml-auto" onClick={reset}>
              Reset view
            </Button>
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
