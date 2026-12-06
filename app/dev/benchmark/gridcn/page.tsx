"use client";

import { useMemo, useRef, type ReactNode, type RefObject } from "react";
import {
  DataGridProvider,
  DataGridRoot,
  DataGridHeader,
  DataGridBody,
} from "@/registry/default/blocks/data-grid/data-grid";
import { useDataGridState } from "@/registry/default/blocks/data-grid-history/data-grid-history";
import { BenchmarkPageShell, useBenchmarkRowCount } from "../_lib/page-shell";
import { generateBenchmarkRows } from "@/app/benchmark/_lib/dataset";
import { benchmarkColumns as columns } from "@/app/benchmark/_grids/gridcn-columns";
import { useBenchmarkRunner } from "../_lib/use-auto-runner";

function BenchmarkGrid({ rowCount, containerRef }: { rowCount: number; containerRef: RefObject<HTMLDivElement | null> }): ReactNode {
  const rows = useMemo(() => generateBenchmarkRows(rowCount), [rowCount]);
  const grid = useDataGridState(rows, { getRowId: (row) => row.id });

  return (
    <div ref={containerRef} className="flex h-full min-h-0 flex-col overflow-hidden rounded-md border border-border" data-benchmark-grid-root>
      <DataGridProvider {...grid} columns={columns}>
        <DataGridRoot className="min-h-0 flex-1 rounded-none border-none">
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>
    </div>
  );
}

export default function GridcnBenchmarkPage(): ReactNode {
  const [rowCount, setRowCount] = useBenchmarkRowCount();
  const containerRef = useRef<HTMLDivElement>(null);

  const { mountKey } = useBenchmarkRunner("gridcn", containerRef);

  return (
    <BenchmarkPageShell
      title="gridcn"
      gridId="gridcn"
      caveat="Baseline — zero-render CSS-var scroll, DOM row pooling, editing + range selection + clipboard native."
      rowCount={rowCount}
      onRowCountChange={setRowCount}
    >
      <BenchmarkGrid key={`${rowCount}-${mountKey}`} rowCount={rowCount} containerRef={containerRef} />
    </BenchmarkPageShell>
  );
}
