"use client";

import { useMemo, useState, type ReactNode } from "react";
import {
  DataGridBody,
  DataGridHeader,
  DataGridProvider,
  DataGridRoot,
  defineColumns,
  useDataGridSelectedRows,
  type SortSpec,
} from "@/registry/default/blocks/data-grid/data-grid";
import { DataGridStatusBar } from "@/registry/default/blocks/data-grid-status-bar/data-grid-status-bar";
import { DataGridPaginationBar, useDataGridServerPager } from "@/registry/default/blocks/data-grid-pagination/data-grid-pagination";
import { generateSales, type SaleRow } from "./sales-data";

const TOTAL = 237;
const PAGE_SIZE = 10;
const SALES = generateSales(TOTAL);

const columns = defineColumns<SaleRow>()([
  { id: "id", header: "ID", accessorKey: "id", type: "text", width: 90 },
  { id: "customer", header: "Customer", accessorKey: "customer", type: "text", width: 140, flex: 1 },
  { id: "make", header: "Make", accessorKey: "make", type: "text", width: 100, flex: 1 },
  { id: "model", header: "Model", accessorKey: "model", type: "text", width: 100, flex: 1 },
  { id: "price", header: "Price", accessorKey: "price", type: "number", width: 100 },
] as const);

const collator = new Intl.Collator("en-US", { numeric: true });

/** The "server" sorts every row before it cuts the page. */
function sortSales(sortState: readonly SortSpec[]): readonly SaleRow[] {
  const specs = sortState.flatMap(({ columnId, direction }) => {
    const key = columns.find((column) => column.id === columnId)?.accessorKey;
    return key ? [{ key, sign: direction === "asc" ? 1 : -1 }] : [];
  });
  if (specs.length === 0) return SALES;
  return [...SALES].sort((a, b) => {
    for (const { key, sign } of specs) {
      const delta = collator.compare(String(a[key]), String(b[key]));
      if (delta !== 0) return sign * delta;
    }
    return 0;
  });
}

function SelectionPanel(): ReactNode {
  const selected = useDataGridSelectedRows();
  const summary = selected.mode === "allMatching" ? `all matching, ${selected.count?.toLocaleString("en-US") ?? "an unknown number of"} rows` : `${selected.count ?? "?"} checked`;
  const [listName, list] = selected.mode === "ids" ? ["ids", selected.ids] : selected.mode === "allMatching" ? ["excludedIds", selected.excludedIds] : ["checkedIds", selected.checkedIds];
  return (
    <div className="flex flex-col gap-2 rounded-md border border-border p-2 text-sm">
      <strong>{summary}</strong>
      <code className="block truncate text-xs text-muted-foreground">
        {listName}: [{list.slice(0, 6).join(", ")}
        {list.length > 6 ? `, +${list.length - 6} more` : ""}]
      </code>
    </div>
  );
}

/** A paged "server": checks survive page changes, and "select all matching" covers rows that were never loaded. */
export default function DataGridServerSelectionDemo(): ReactNode {
  const [page, setPage] = useState(1);
  const [sortState, setSortState] = useState<readonly SortSpec[]>([]);
  const sorted = useMemo(() => sortSales(sortState), [sortState]);
  const rows = useMemo(() => sorted.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE), [sorted, page]);
  const onSortStateChange = (next: readonly SortSpec[]) => {
    setSortState(next);
    setPage(1);
  };
  const { pager } = useDataGridServerPager({ page, pageSize: PAGE_SIZE, totalRowCount: TOTAL, onPageChange: setPage, pageSizeOptions: [PAGE_SIZE] });

  return (
    <div className="flex w-full flex-col gap-2">
      <p className="m-0 text-sm text-muted-foreground">
        Check rows on page 1, go to page 3, and check more. Then check the header checkbox: the bar under the grid offers "Select all {TOTAL} matching". Uncheck a row and change pages.
      </p>
      <DataGridProvider data={rows} columns={columns} readOnly rowMarkers="checkbox" checkedRowsLifetime="across-filters" totalRowCount={TOTAL} sortState={sortState} onSortStateChange={onSortStateChange}>
        <DataGridRoot aria-label="Car sales" className="h-[360px]">
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
        <DataGridPaginationBar {...pager} />
        <DataGridStatusBar />
        <SelectionPanel />
      </DataGridProvider>
    </div>
  );
}
