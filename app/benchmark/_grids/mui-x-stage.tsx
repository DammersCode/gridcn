"use client";

import { gridExpandedSortedRowEntriesSelector, type GridApi, type GridFilterItem } from "@mui/x-data-grid";
import { useEffect, useMemo, useRef, type ReactNode } from "react";
import { generateBenchmarkRows, ROLES } from "../_lib/dataset";
import type { BenchCell, BenchFilter, GridDriver } from "../_lib/driver";
import MuiGridInner from "./mui-x-grid";
import { waitForScrollElement } from "./wait-for-scroll";

const DENSITY_FACTOR = { compact: 0.7, default: 1, comfortable: 1.3 } as const;
const OPERATOR = { contains: "contains", equals: "equals", gt: ">" } as const;

function filterItem(filter: BenchFilter, id: number): GridFilterItem {
  return { id, field: filter.columnId, operator: OPERATOR[filter.operator], value: filter.operator === "gt" ? Number(filter.value) : filter.value };
}


function rowUpdates(cells: readonly BenchCell[]): { id: string; [field: string]: string | number }[] {
  const byRow = new Map<string, { id: string; [field: string]: string | number }>();
  for (const cell of cells) {
    const update = byRow.get(cell.rowId) ?? { id: cell.rowId };
    update[cell.columnId] = cell.value;
    byRow.set(cell.rowId, update);
  }
  return [...byRow.values()];
}

/** MUI X DataGrid on the flat table. Multi-sort, cell ranges, undo, and column pinning are paid tiers, so the driver leaves them out. */
export default function MuiXStage({ rows, onDriver }: { rows: number; onDriver(driver: GridDriver | null): void }): ReactNode {
  const data = useMemo(() => generateBenchmarkRows(rows), [rows]);
  const byId = useMemo(() => new Map(data.map((row) => [row.id, row])), [data]);
  const apiRef = useRef<GridApi | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    let density: keyof typeof DENSITY_FACTOR = "default";
    void waitForScrollElement(() => containerRef.current?.querySelector<HTMLElement>(".MuiDataGrid-virtualScroller") ?? null, controller.signal).then((scrollEl) => {
      const api = apiRef.current;
      if (!scrollEl || !api) return;
      const entries = () => gridExpandedSortedRowEntriesSelector(apiRef);
      onDriver({
        scrollEl,
        reset() {
          api.setSortModel([]);
          api.setFilterModel({ items: [], quickFilterValues: [] });
          density = "default";
          api.setDensity("standard");
          scrollEl.scrollTop = 0;
          scrollEl.scrollLeft = 0;
        },
        rowAt: (index) => byId.get(String(entries()[index]?.id)),
        rowCount: () => entries().length,
        rowHeight: () => 36 * DENSITY_FACTOR[density],
        sort: (sorts) => api.setSortModel(sorts.slice(0, 1).map((sort) => ({ field: sort.columnId, sort: sort.direction }))),
        filter: (filters) => api.setFilterModel({ items: filters.slice(0, 1).map(filterItem) }),
        search: (text) => api.setQuickFilterValues(text ? [text] : []),
        setDensity(next) {
          density = next;
          api.setDensity(next === "default" ? "standard" : next);
        },
        // The MIT DataGrid takes one row per `updateRows` call (error #88 for more), so bulk edit is left out.
        editCells(cells) {
          for (const update of rowUpdates(cells)) api.updateRows([update]);
        },
      });
    });
    return () => {
      controller.abort();
      onDriver(null);
    };
  }, [byId, onDriver]);

  return (
    <div ref={containerRef} className="h-full w-full">
      <MuiGridInner rows={data} roles={[...ROLES]} apiRef={apiRef} />
    </div>
  );
}
