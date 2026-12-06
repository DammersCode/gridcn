"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  DataGridBody,
  DataGridHeader,
  DataGridProvider,
  DataGridRoot,
  type DataGridApi,
  type DensityMode,
} from "@/registry/default/blocks/data-grid/data-grid";
import { treeData } from "@/registry/default/blocks/data-grid/tree-data";
import { detailRows } from "@/registry/default/blocks/data-grid/detail-rows";
import { useDataGridState } from "@/registry/default/blocks/data-grid-history/data-grid-history";
import { aggregateRow, useDataGridPinnedRows } from "@/registry/default/blocks/data-grid-pinned-rows/data-grid-pinned-rows";
import { generateBenchmarkRows, type BenchmarkRow } from "../_lib/dataset";
import type { BenchmarkKind, GridDriver, RowHeightMode } from "../_lib/driver";
import { benchmarkColumns } from "./gridcn-columns";
import { waitForScrollElement } from "./wait-for-scroll";

const DENSITY_PX: Record<DensityMode, number> = { compact: 28, default: 36, comfortable: 44 };
const PINNED_COLUMNS = [
  ["id", "start"],
  ["name", "start"],
  ["score", "end"],
] as const;
const AVERAGES = aggregateRow<BenchmarkRow>({ age: "avg", score: "avg" }, { cells: { id: "averages", role: "Average" } });
const TOTALS = aggregateRow<BenchmarkRow>({ age: "sum", score: "sum" }, { cells: { id: "totals", role: "Total" } });

const getRowId = (row: BenchmarkRow) => row.id;
/** A tree of ten roots where row n has the ten children 10n + 10 to 10n + 19. */
const getParentId = (row: BenchmarkRow) => (row.n < 10 ? null : `row-${Math.floor((row.n - 10) / 10)}`);

function variableHeight(row: BenchmarkRow, _index: number, ctx: { rowHeight: number }): number {
  return ctx.rowHeight + (row.n % 4) * 12;
}

function renderDetail({ row }: { row: BenchmarkRow }): ReactNode {
  return (
    <div className="flex h-full flex-col justify-center gap-1 px-4 text-sm">
      <span className="font-medium">{row.name}</span>
      <span className="text-muted-foreground">
        {row.email} · {row.role} · joined {row.joined} · score {row.score}
      </span>
    </div>
  );
}

type GridcnStageProps = { kind: BenchmarkKind; rows: number; onDriver(driver: GridDriver | null): void };

/** The gridcn grid of one table kind, with the driver the benchmark steps call. */
export default function GridcnStage({ kind, rows, onDriver }: GridcnStageProps): ReactNode {
  const data = useMemo(() => generateBenchmarkRows(rows), [rows]);
  const { plugin: pinnedRows } = useDataGridPinnedRows({ topRows: [AVERAGES], bottomRows: [TOTALS] });
  const plugins = useMemo(() => (kind === "pinned" ? [pinnedRows] : []), [kind, pinnedRows]);
  const grid = useDataGridState(data, { getRowId, plugins });
  const [density, setDensity] = useState<DensityMode>("default");
  const [heights, setHeights] = useState<RowHeightMode>("fixed");
  const apiRef = useRef<DataGridApi<BenchmarkRow>>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const historyRef = useRef(grid.history);
  historyRef.current = grid.history;
  const densityRef = useRef(density);
  densityRef.current = density;

  const getRowHeight = heights === "fixed" ? undefined : heights === "auto" ? () => "auto" as const : variableHeight;

  const buildDriver = useCallback(
    (api: DataGridApi<BenchmarkRow>, scrollEl: HTMLElement): GridDriver => {
      const { actions } = api;
      return {
        scrollEl,
        reset() {
          actions.setSorts([]);
          actions.setFilters([]);
          actions.setSearch("");
          actions.clearSelection();
          if (kind === "grouped" || kind === "pivot") {
            actions.setPivot(undefined);
            actions.setGroupBy([]);
          }
          if (kind === "tree") actions.collapseAll();
          if (kind === "detail") actions.setDetailExpanded({ mode: "collapsed", ids: [] });
          if (kind === "pinned") for (const [id] of PINNED_COLUMNS) actions.setColumnPin(id, null);
          setDensity("default");
          setHeights("fixed");
          scrollEl.scrollTop = 0;
          scrollEl.scrollLeft = 0;
        },
        rowAt: (index) => api.getRowAt(index),
        rowCount: () => api.getViewRowIds().length,
        rowHeight: () => DENSITY_PX[densityRef.current],
        sort: (sorts) => actions.setSorts([...sorts]),
        multiSort: (sorts) => actions.setSorts([...sorts]),
        filter: (filters) => actions.setFilters(filters.map((filter) => ({ ...filter }))),
        search: (text) => actions.setSearch(text),
        setDensity,
        editCells: (cells) => void actions.updateCells(cells.map((cell) => ({ ...cell })), { source: "edit" }),
        bulkEdit: (cells) => void actions.updateCells(cells.map((cell) => ({ ...cell })), { source: "edit" }),
        selectAll: () => actions.selectAll(),
        selectRange(from, to, add) {
          if (add) actions.pushRange(from);
          else actions.selectCell(from);
          actions.extendTo(to);
        },
        undo: () => historyRef.current.undo(),
        redo: () => historyRef.current.redo(),
        pinColumns(pinned) {
          for (const [id, side] of PINNED_COLUMNS) actions.setColumnPin(id, pinned ? side : null);
        },
        setRowHeights: setHeights,
        expandAll: () => void actions.expandAll(),
        collapseAll: () => void actions.collapseAll(),
        expandToDepth: (depth) => void actions.expandToDepth(depth),
        groupBy: (columnIds) => actions.setGroupBy(columnIds),
        pivot: (columnIds) => actions.setPivot(columnIds ? { columnIds } : undefined),
        openDetails: (ids) => actions.setDetailExpanded({ mode: "collapsed", ids }),
      };
    },
    [kind],
  );

  useEffect(() => {
    const controller = new AbortController();
    void waitForScrollElement(() => containerRef.current?.querySelector<HTMLElement>('[role="grid"], [role="treegrid"]') ?? null, controller.signal).then((scrollEl) => {
      const api = apiRef.current;
      if (scrollEl && api) onDriver(buildDriver(api, scrollEl));
    });
    return () => {
      controller.abort();
      onDriver(null);
    };
  }, [buildDriver, onDriver]);

  return (
    <div ref={containerRef} className="flex h-full min-h-0 flex-col overflow-hidden rounded-md border">
      <DataGridProvider
        ref={apiRef}
        {...grid}
        columns={benchmarkColumns}
        getRowHeight={getRowHeight}
        tree={kind === "tree" ? treeData : undefined}
        getParentId={kind === "tree" ? getParentId : undefined}
        detail={kind === "detail" ? detailRows : undefined}
        renderDetail={kind === "detail" ? renderDetail : undefined}
        detailHeight={kind === "detail" ? 72 : undefined}
      >
        <DataGridRoot aria-label="Benchmark grid" density={density} className="min-h-0 flex-1 rounded-none border-none">
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>
    </div>
  );
}
