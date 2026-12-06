import type { BenchmarkRow } from "./dataset";

export type BenchmarkGridId = "gridcn" | "mui-x" | "react-data-grid";

export const GRID_LABELS: Record<BenchmarkGridId, string> = {
  gridcn: "gridcn",
  "mui-x": "MUI X DataGrid (MIT)",
  "react-data-grid": "react-data-grid",
};

export type BenchmarkKind = "flat" | "pinned" | "heights" | "tree" | "detail" | "grouped" | "pivot";

export type BenchSort = { columnId: string; direction: "asc" | "desc" };
export type BenchFilter = { columnId: string; operator: "contains" | "equals" | "gt"; value: string };
export type BenchCell = { rowId: string; columnId: "name" | "email" | "age" | "score"; value: string | number };
export type RowHeightMode = "fixed" | "variable" | "auto";
export type Density = "compact" | "default" | "comfortable";

/**
 * What one grid can do for a step. A step lists the members it needs; a grid without one of them
 * shows the step as unsupported instead of running a stand-in.
 */
export type GridDriver = {
  scrollEl: HTMLElement;
  /** Clears what the steps change: sort, filter, search, selection, density, pins, groups, details, scroll. */
  reset(): void;
  rowAt(viewRowIndex: number): BenchmarkRow | undefined;
  rowCount(): number;
  rowHeight(): number;
  sort?: ((sorts: readonly BenchSort[]) => void) | undefined;
  multiSort?: ((sorts: readonly BenchSort[]) => void) | undefined;
  filter?: ((filters: readonly BenchFilter[]) => void) | undefined;
  search?: ((text: string) => void) | undefined;
  setDensity?: ((density: Density) => void) | undefined;
  editCells?: ((cells: readonly BenchCell[]) => void) | undefined;
  selectAll?: (() => void) | undefined;
  selectRange?: ((from: { rowId: string; columnId: string }, to: { rowId: string; columnId: string }, add: boolean) => void) | undefined;
  undo?: (() => void) | undefined;
  redo?: (() => void) | undefined;
  pinColumns?: ((pinned: boolean) => void) | undefined;
  setRowHeights?: ((mode: RowHeightMode) => void) | undefined;
  expandAll?: (() => void) | undefined;
  collapseAll?: (() => void) | undefined;
  expandToDepth?: ((depth: number) => void) | undefined;
  groupBy?: ((columnIds: readonly string[]) => void) | undefined;
  pivot?: ((columnIds: readonly string[] | null) => void) | undefined;
  openDetails?: ((rowIds: readonly string[]) => void) | undefined;
};

export type Capability = Exclude<keyof GridDriver, "scrollEl" | "reset" | "rowAt" | "rowCount" | "rowHeight">;

export function missingCapabilities(driver: GridDriver, needs: readonly Capability[]): Capability[] {
  return needs.filter((need) => driver[need] === undefined);
}
