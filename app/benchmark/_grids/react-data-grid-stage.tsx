"use client";

import { useEffect, useMemo, useRef, type ReactNode } from "react";
import { generateBenchmarkRows, type BenchmarkRow } from "../_lib/dataset";
import type { BenchCell, GridDriver } from "../_lib/driver";
import ReactDataGridInner, { type ReactDataGridHandle } from "./react-data-grid-grid";
import { waitForScrollElement } from "./wait-for-scroll";

const DENSITY_PX = { compact: 28, default: 36, comfortable: 44 } as const;

function applyCells(rows: readonly BenchmarkRow[], cells: readonly BenchCell[]): BenchmarkRow[] {
  const byRow = new Map<string, BenchCell[]>();
  for (const cell of cells) byRow.set(cell.rowId, [...(byRow.get(cell.rowId) ?? []), cell]);
  return rows.map((row) => {
    const changes = byRow.get(row.id);
    if (!changes) return row;
    const next = { ...row };
    for (const cell of changes) {
      if (cell.columnId === "age" || cell.columnId === "score") next[cell.columnId] = Number(cell.value);
      else next[cell.columnId] = String(cell.value);
    }
    return next;
  });
}

/** react-data-grid on the flat table. Sort, filter, and search are app code in react-data-grid, so the driver leaves them out. */
export default function ReactDataGridStage({ rows, onDriver }: { rows: number; onDriver(driver: GridDriver | null): void }): ReactNode {
  const data = useMemo(() => generateBenchmarkRows(rows), [rows]);
  const handleRef = useRef<ReactDataGridHandle>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    let rowHeight: number = DENSITY_PX.default;
    void waitForScrollElement(() => containerRef.current?.querySelector<HTMLElement>('[role="grid"]') ?? null, controller.signal).then((scrollEl) => {
      const handle = handleRef.current;
      if (!scrollEl || !handle) return;
      // The handle object changes with every rows update; read the live one.
      const liveRows = () => handleRef.current?.getRows() ?? [];
      onDriver({
        scrollEl,
        reset() {
          rowHeight = DENSITY_PX.default;
          handle.setRowHeight(rowHeight);
          scrollEl.scrollTop = 0;
          scrollEl.scrollLeft = 0;
        },
        rowAt: (index) => liveRows()[index],
        rowCount: () => liveRows().length,
        rowHeight: () => rowHeight,
        setDensity(density) {
          rowHeight = DENSITY_PX[density];
          handle.setRowHeight(rowHeight);
        },
        editCells: (cells) => handle.setRows((current) => applyCells(current, cells)),
      });
    });
    return () => {
      controller.abort();
      onDriver(null);
    };
  }, [onDriver]);

  return (
    <div ref={containerRef} className="h-full w-full">
      <ReactDataGridInner rows={data} handleRef={handleRef} />
    </div>
  );
}
