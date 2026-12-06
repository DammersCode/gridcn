"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { DataGridBody, DataGridHeader, DataGridProvider, DataGridRoot, type DataGridApi, type DensityMode } from "@/registry/default/blocks/data-grid/data-grid";
import { treeData } from "@/registry/default/blocks/data-grid/tree-data";
import { detailRows } from "@/registry/default/blocks/data-grid/detail-rows";
import { useDataGridHistory } from "@/registry/default/blocks/data-grid-history/data-grid-history";
import { aggregateRow, useDataGridPinnedRows } from "@/registry/default/blocks/data-grid-pinned-rows/data-grid-pinned-rows";
import { generateBenchmarkRows, type BenchmarkRow } from "../_lib/dataset";
import type { BenchmarkKind, GridDriver, RowHeightMode } from "../_lib/driver";
import { benchmarkColumns } from "./gridcn-columns";
import { createGridcnDriver } from "./gridcn-driver";
import { waitForScrollElement } from "./wait-for-scroll";

const AVERAGES = aggregateRow<BenchmarkRow>({ age: "avg", score: "avg" }, { cells: { id: "averages", role: "Average" } });
const TOTALS = aggregateRow<BenchmarkRow>({ age: "sum", score: "sum" }, { cells: { id: "totals", role: "Total" } });

const getRowId = (row: BenchmarkRow) => row.id;
/** A tree of ten roots where row n has the ten children 10n + 10 to 10n + 19. */
const getParentId = (row: BenchmarkRow) => (row.n < 10 ? null : `row-${Math.floor((row.n - 10) / 10)}`);

let createdRows = 0;
const createRow = (index: number): BenchmarkRow => {
  const n = -++createdRows;
  return { id: `new-${createdRows}`, n, name: "New row", email: `new${createdRows}@example.com`, age: 30, active: true, role: "User", joined: "2024-01-01", score: index % 100 };
};
const duplicateRow = (row: BenchmarkRow): BenchmarkRow => ({ ...row, id: `${row.id}-copy-${++createdRows}` });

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
  const seedRows = useMemo(() => generateBenchmarkRows(rows), [rows]);
  const [data, setData] = useState<readonly BenchmarkRow[]>(seedRows);
  const history = useDataGridHistory<BenchmarkRow>();
  const { plugin: pinnedRows } = useDataGridPinnedRows({ topRows: [AVERAGES], bottomRows: [TOTALS] });
  const plugins = useMemo(() => (kind === "pinned" ? [pinnedRows, history.plugin] : [history.plugin]), [kind, pinnedRows, history.plugin]);
  const [density, setDensity] = useState<DensityMode>("default");
  const [heights, setHeights] = useState<RowHeightMode>("fixed");
  const [mounted, setMounted] = useState(true);
  const apiRef = useRef<DataGridApi<BenchmarkRow>>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const latest = useRef({ data, density, history });
  latest.current = { data, density, history };

  const getRowHeight = heights === "fixed" ? undefined : heights === "auto" ? () => "auto" as const : variableHeight;

  useEffect(() => {
    const controller = new AbortController();
    const container = () => containerRef.current;
    void waitForScrollElement(() => container()?.querySelector<HTMLElement>('[role="grid"], [role="treegrid"]') ?? null, controller.signal).then((scrollEl) => {
      if (!scrollEl) return;
      onDriver(
        createGridcnDriver(
          {
            kind,
            api: () => apiRef.current,
            container,
            seedRows,
            rows: () => latest.current.data,
            setRows: setData,
            density: () => latest.current.density,
            setDensity,
            setHeights,
            setMounted,
            undo: () => latest.current.history.undo(),
            redo: () => latest.current.history.redo(),
            clearHistory: () => latest.current.history.clear(),
          },
          scrollEl,
        ),
      );
    });
    return () => {
      controller.abort();
      onDriver(null);
    };
  }, [kind, seedRows, onDriver]);

  return (
    <div ref={containerRef} className="flex h-full min-h-0 flex-col overflow-hidden rounded-md border">
      {mounted && (
        <DataGridProvider
          ref={apiRef}
          data={data}
          onDataChange={setData}
          getRowId={getRowId}
          plugins={plugins}
          columns={benchmarkColumns}
          getRowHeight={getRowHeight}
          createRow={createRow}
          duplicateRow={duplicateRow}
          enableRowSelection={kind === "data"}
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
      )}
    </div>
  );
}
