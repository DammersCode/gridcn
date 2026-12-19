import type { CellType, GridRect } from "../types";
import { getCellValue } from "../columns/column-helpers";
import { forEachMember, runsLength } from "../selection/compact-selection";
import type { AnyColumnDef, DataGridStoreState } from "../store";
import { callOnce, reportColumnOnce } from "../store/write-ack";
import { exportText } from "../cell-types/display-text";
import { dataIndexAt } from "../store/view-rows";
import { pivotCellText } from "../store/pivot-view";
import { cellCap, copyRowCap } from "../store/write-cap";
import { warnDevOnce } from "../is-dev";
// file-local declaration, so the literal below typechecks in consumers without @types/node
declare const process: { env: { NODE_ENV?: string | undefined } };


/**
 * Copy scope: the primary range if one exists (ignoring the range
 * stack — multi-rect copy is document-scoped to the primary range only), else the selected rows
 * (full width) as their disjoint `[start, end)` runs or the selected columns (full height) as their
 * disjoint member list — a CompactSelection from Ctrl-click is RLE and can hold non-contiguous
 * members, so this must not collapse to a min..max bounding rect (that would silently include
 * unselected rows/columns in between).
 */
export type CopyScope = { kind: "rect"; rect: GridRect } | { kind: "rows"; rows: readonly RowRun[] } | { kind: "columns"; columns: number[] };

type RowRun = readonly [start: number, end: number];

/** Resolves the copy scope; returns null when nothing is selected. Exported for direct unit testing; not part of the public hook surface. */
export function resolveCopyScope(s: DataGridStoreState): CopyScope | null {
  if (s.selection.current) {
    const { range } = s.selection.current;
    // the spare row after the last view row holds nothing to copy
    const height = Math.min(range.height, s.viewIndex.length - range.y);
    if (height <= 0) return null;
    return { kind: "rect", rect: height === range.height ? range : { ...range, height } };
  }
  if (s.selection.rows.length > 0) return { kind: "rows", rows: s.selection.rows.runs() };
  // The column channel holds at most one member per visible column.
  const cols = s.selection.columns.toArray();
  if (cols.length > 0) return { kind: "columns", columns: cols };
  return null;
}

/** Serializes one view row's `[colStart, colStart + colCount)` slice via each cell type's `toText`. */
function serializeRowSlice(s: DataGridStoreState, viewRow: number, colStart: number, colCount: number): string[] {
  const dataRowIndex = dataIndexAt(s, viewRow);
  const row = dataRowIndex === undefined ? undefined : s.data[dataRowIndex];
  const cells: string[] = [];
  for (let col = colStart; col < colStart + colCount; col++) {
    const column = s.visibleColumns[col];
    if (column?.selectable === false) continue;
    const pivotText = row === undefined ? pivotCellText(s, viewRow, column, "export") : undefined;
    if (pivotText !== undefined) {
      cells.push(pivotText);
      continue;
    }
    if (!column || row === undefined) {
      cells.push("");
      continue;
    }
    cells.push(cellClipboardText(s, row, column, s.cellTypes[column.type ?? "text"]));
  }
  return cells;
}

/** One cell's copy text; a throwing `accessorFn` copies empty text and a throwing `processCellForClipboard` the cell type's text, so one cell never empties the clipboard. */
function cellClipboardText(s: DataGridStoreState, row: unknown, column: AnyColumnDef, cellType: CellType | undefined): string {
  let value: unknown;
  try {
    value = getCellValue<unknown, AnyColumnDef>(row, column);
  } catch (error) {
    reportColumnOnce(s.dataWrite, column, column.id, "accessorFn", error);
    return "";
  }
  const text = cellType ? exportText(cellType, value, column.options) : "";
  const process = s.processCellForClipboard;
  return process ? callOnce(process, "processCellForClipboard", () => process(value, { row, column, text }), () => text) : text;
}

/** Serializes `rect` to a 2D string grid via each cell type's `toText`, honoring `processCellForClipboard` when provided. */
export function serializeRect(s: DataGridStoreState, rect: GridRect): string[][] {
  const out: string[][] = [];
  for (let viewRow = rect.y; viewRow < rect.y + rect.height; viewRow++) {
    out.push(serializeRowSlice(s, viewRow, rect.x, rect.width));
  }
  return out;
}

function warnCopyTruncated(cells: number, max: number, rows: number): void {
  if (process.env.NODE_ENV !== "production") warnDevOnce(`copy covers ${cells} cells, more than maxWriteCells (${max}); only the first ${rows} rows were copied. Raise maxWriteCells.`);
}

/**
 * Serializes an explicit, disjoint list of view rows against an explicit, disjoint list of view
 * columns — the shared engine for the "rows" (all visible columns) and "columns" (explicit column
 * indices) copy-scope branches. Column + cellType resolution happens once per selected column,
 * hoisted OUTSIDE the row loop, instead of `serializeRowSlice`'s per-(row,col) re-resolution.
 * Truncates at `maxWriteCells`.
 */
function serializeDisjointRows(s: DataGridStoreState, rows: readonly RowRun[], cols: readonly number[]): string[][] {
  const resolved = cols.map((col) => {
    const column = s.visibleColumns[col];
    return column ? { column, cellType: s.cellTypes[column.type ?? "text"] } : null;
  });

  const total = runsLength(rows);
  const max = cellCap(s);
  const maxRows = cols.length === 0 ? total : copyRowCap(s, cols.length);
  const rowCount = Math.min(total, maxRows);
  if (rowCount < total) warnCopyTruncated(total * cols.length, max, rowCount);

  const out: string[][] = [];
  forEachMember(rows, (viewRow) => {
    const dataRowIndex = dataIndexAt(s, viewRow);
    const row = dataRowIndex === undefined ? undefined : s.data[dataRowIndex];
    const cells: string[] = [];
    for (const entry of resolved) {
      const pivotText = row === undefined ? pivotCellText(s, viewRow, entry?.column, "export") : undefined;
      if (pivotText !== undefined) {
        cells.push(pivotText);
        continue;
      }
      if (!entry || row === undefined) {
        cells.push("");
        continue;
      }
      cells.push(cellClipboardText(s, row, entry.column, entry.cellType));
    }
    out.push(cells);
  }, rowCount);
  return out;
}

/** Every view row as one run — the "columns" scope's implicit row list. */
function allViewRows(s: DataGridStoreState): readonly RowRun[] {
  return [[0, s.viewIndex.length]];
}

/**
 * Serializes a copy scope, preserving disjoint row/column membership (a Ctrl-click multi-select
 * copies exactly the selected rows/columns, never the rows/columns in between). All three scopes
 * are capped at `maxWriteCells`. The rect scope needs the cap too because two-stage Ctrl+A
 * produces a whole-grid rect (selection/select-all-progression.ts), so "visually bounded by what
 * the user dragged" does not bound a select-all copy.
 */
export function serializeCopyScope(s: DataGridStoreState, scope: CopyScope): string[][] {
  if (scope.kind === "rect") {
    const max = cellCap(s);
    const maxRows = copyRowCap(s, scope.rect.width);
    if (scope.rect.height > maxRows) warnCopyTruncated(scope.rect.width * scope.rect.height, max, maxRows);
    return serializeRect(s, { ...scope.rect, height: Math.min(scope.rect.height, maxRows) });
  }
  if (scope.kind === "rows") {
    return serializeDisjointRows(s, scope.rows, scopeColumns(s, scope));
  }
  return serializeDisjointRows(s, allViewRows(s), scopeColumns(s, scope));
}

const span = (start: number, count: number): number[] => Array.from({ length: count }, (_, i) => start + i);

/** The view column indices a copy of `scope` covers; action columns (`selectable: false`) are left out. */
export const scopeColumns = (s: DataGridStoreState, scope: CopyScope): readonly number[] =>
  (scope.kind === "rect" ? span(scope.rect.x, scope.rect.width) : scope.kind === "rows" ? span(0, s.visibleColumns.length) : scope.columns).filter((col) => s.visibleColumns[col]?.selectable !== false);

/**
 * The row and column ids {@link serializeCopyScope} serializes for `scope`, truncation included:
 * cut clears exactly these cells, by identity, never the view positions they had at copy time.
 */
export function copyScopeCellIds(s: DataGridStoreState, scope: CopyScope): { rowIds: string[]; columnIds: string[] } {
  const viewCols = scopeColumns(s, scope);
  const maxRows = copyRowCap(s, viewCols.length);
  const viewRows: readonly RowRun[] =
    scope.kind === "rect" ? [[scope.rect.y, scope.rect.y + Math.min(scope.rect.height, maxRows)]] : scope.kind === "rows" ? scope.rows : allViewRows(s);
  const rowIds: string[] = [];
  forEachMember(viewRows, (viewRow) => {
    const dataRowIndex = dataIndexAt(s, viewRow);
    if (dataRowIndex === undefined) return;
    const row = s.data[dataRowIndex];
    if (row !== undefined) rowIds.push(s.getRowId(row, dataRowIndex));
  }, maxRows);
  const columnIds = viewCols.flatMap((col) => {
    const column = s.visibleColumns[col];
    return column ? [column.id] : [];
  });
  return { rowIds, columnIds };
}
