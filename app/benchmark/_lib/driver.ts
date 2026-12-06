import type { BenchmarkRow } from "./dataset";

export type BenchmarkKind = "flat" | "pinned" | "heights" | "tree" | "detail" | "grouped" | "pivot" | "live" | "data" | "input" | "mount" | "journey";

export type BenchSort = { columnId: string; direction: "asc" | "desc" };
export type BenchFilter = { columnId: string; operator: "contains" | "equals" | "gt"; value: string };
export type BenchCell = { rowId: string; columnId: "name" | "email" | "age" | "score"; value: string | number };
/** How a live update moves sorted rows: `"frame"` re-sorts the touched rows once per frame, `"defer"` leaves them until the next sort. */
export type StreamReorder = "frame" | "defer";
export type KeyPress = { key: string; ctrl?: boolean; shift?: boolean };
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
  /** A running count of grid work: store writes, scroll events, and mounts. The runner shows each step's count and fails a step without any. */
  gridWork(): number;
  sort?: ((sorts: readonly BenchSort[]) => void) | undefined;
  multiSort?: ((sorts: readonly BenchSort[]) => void) | undefined;
  filter?: ((filters: readonly BenchFilter[]) => void) | undefined;
  search?: ((text: string) => void) | undefined;
  setDensity?: ((density: Density) => void) | undefined;
  editCells?: ((cells: readonly BenchCell[]) => void) | undefined;
  /** Writes many rows in one call. */
  bulkEdit?: ((cells: readonly BenchCell[]) => void) | undefined;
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
  /** Writes server-pushed values: no undo entry, no validation. */
  stream?: ((cells: readonly BenchCell[], reorder: StreamReorder) => void) | undefined;
  /** Clicks the cell at a view row index the way a mouse does: pointer and mouse events on its element; `double` adds a dblclick. */
  clickCell?: ((viewRowIndex: number, columnId: string, double?: boolean) => void) | undefined;
  /** Dispatches a keydown on the focused element, as a held or pressed key does. */
  pressKey?: ((press: KeyPress) => void) | undefined;
  /** Types into the open cell editor: one input event per character. */
  typeText?: ((text: string) => void) | undefined;
  /** Dispatches a paste event with tab-separated text on the focused cell. */
  paste?: ((text: string) => void) | undefined;
  /** Exports the whole view to CSV through the public export call and resolves with the file size in bytes. */
  exportCsv?: (() => Promise<number>) | undefined;
  /** Builds a new array of all rows with new scores, as a refresh from a server sends, and returns the call that hands it to the grid. */
  replaceData?: ((seed: number) => () => void) | undefined;
  /** Builds the rows plus `count` new rows at the end and returns the call that hands them to the grid. */
  appendRows?: ((count: number) => () => void) | undefined;
  insertRows?: ((viewRowIndex: number, count: number) => void) | undefined;
  deleteRows?: ((rowIds: readonly string[]) => void) | undefined;
  duplicateRows?: ((rowIds: readonly string[]) => void) | undefined;
  checkAllRows?: ((checked: boolean) => void) | undefined;
  /** Sets a column width; `commit` false previews it as a drag does. */
  resizeColumn?: ((columnId: string, width: number, commit: boolean) => void) | undefined;
  autosizeColumns?: (() => void) | undefined;
  /** Opens or closes the group row or tree parent at a view row index. */
  toggleRow?: ((viewRowIndex: number) => void) | undefined;
  /** Removes the grid and resolves once it is gone. */
  unmount?: (() => Promise<void>) | undefined;
  /** Mounts the grid again with the same rows and resolves once its first row is in the page. */
  mount?: (() => Promise<void>) | undefined;
};

export type Capability = Exclude<keyof GridDriver, "scrollEl" | "reset" | "rowAt" | "rowCount" | "rowHeight" | "gridWork">;

export function missingCapabilities(driver: GridDriver, needs: readonly Capability[]): Capability[] {
  return needs.filter((need) => driver[need] === undefined);
}
