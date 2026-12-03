"use client";

import { useCallback, useEffect, type RefObject } from "react";
import type { CellType, ViewCoord, GridRect } from "../types";
import { getCellValue } from "../columns/column-helpers";
import { forEachMember, runsLength } from "../selection/compact-selection";
import { gridAttrSelector } from "../data-attributes";
import { isOwnEvent } from "../interaction/event-ownership";
import { closestGridRoot } from "../interaction/closest-grid-root";
import { serializeCells } from "./serialize-cells";
import { parseClipboard } from "./parse-clipboard";
import { useDataGridActions, useDataGridInternalActions, useDataGridStoreApi, type AnyColumnDef, type DataGridActions, type DataGridStoreState } from "../store";
import { isColumnReadOnly } from "../store/compute";
import { checkedRowsUnloaded, checkedRowsView } from "../store/checked-rows";
import { resolveBulkWrites, type BulkCandidate, type BulkResolution } from "../validation/validate-batch";
import { createWarnOnce } from "../is-dev";
import { isThenable } from "../store/async-gate";
import { emitGridError } from "../store/grid-error";
import { callOnce, reportCallbackError, reportOnce } from "../store/write-ack";
import { GateRun } from "../store/gate-signal";
import { gateTrackerOf } from "../store/internal-actions";
import { holdValidateGate, settleValidateGate } from "../store/validate-gate";
import { exportText } from "../cell-types/display-text";
import { toSafeText } from "../cell-types/safe-text";
import { resolveColumnValidate } from "../cell-types/capabilities";
import { resolveColumnTexts } from "./resolve-texts";
import { pasteTargetIds } from "./paste-target-ids";
import { isUnparseable, parseWithHook, safeFromText, settleHookFailure, type ParsedCellText } from "../cell-types/safe-from-text";
import { candidateRowIds, reresolveBulkWrites, snapshotBulkBatch, useBulkGeneration, type BulkGeneration } from "../validation/bulk-generation";
import { dataIndexAt } from "../store/view-rows";
import { pivotCellText } from "../store/pivot-view";
import { announceClipboardTruncated, cellCap, copyRowCap, DEFAULT_MAX_WRITE_CELLS } from "../store/write-cap";
import type { StoreApi } from "zustand";
// file-local declaration, so the literal below typechecks in consumers without @types/node
declare const process: { env: { NODE_ENV?: string | undefined } };

/** Options for {@link useGridClipboard}. */
export type UseGridClipboardOptions = {
  rootRef: RefObject<HTMLElement | null>;
  /** Prefix formula-like cells with `'` in the copied text/plain payload and the HTML cell text (same opt-in as {@link serializeCells}). Defaults to the grid's `sanitizeClipboardFormulas` prop. */
  sanitizeFormulas?: boolean | undefined;
};

/**
 * Copy scope: the primary range if one exists (ignoring the range
 * stack — multi-rect copy is document-scoped to the primary range only), else the selected rows
 * (full width) as their disjoint `[start, end)` runs or the selected columns (full height) as their
 * disjoint member list — a CompactSelection from Ctrl-click is RLE and may hold non-contiguous
 * members, so this must not collapse to a min..max bounding rect (that would silently include
 * unselected rows/columns in between).
 */
export type CopyScope = { kind: "rect"; rect: GridRect } | { kind: "rows"; rows: readonly RowRun[] } | { kind: "columns"; columns: number[] };

type RowRun = readonly [start: number, end: number];

/** Resolves the copy scope; returns null when nothing is selected. Exported for direct unit testing; not part of the public hook surface. */
export function resolveCopyScope(s: DataGridStoreState): CopyScope | null {
  if (s.selection.current) return { kind: "rect", rect: s.selection.current.range };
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
    reportOnce(column.accessorFn ?? column, "accessorFn", error);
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
  if (process.env.NODE_ENV !== "production") console.warn(`[data-grid] copy covers ${cells} cells, more than maxWriteCells (${max}); only the first ${rows} rows were copied. Raise maxWriteCells.`);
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
    return serializeDisjointRows(
      s,
      scope.rows,
      Array.from({ length: s.visibleColumns.length }, (_, i) => i),
    );
  }
  return serializeDisjointRows(s, allViewRows(s), scope.columns);
}

/**
 * The row and column ids {@link serializeCopyScope} serializes for `scope`, truncation included:
 * cut clears exactly these cells, by identity, never the view positions they had at copy time.
 */
export function copyScopeCellIds(s: DataGridStoreState, scope: CopyScope): { rowIds: string[]; columnIds: string[] } {
  const span = (start: number, count: number): number[] => Array.from({ length: count }, (_, i) => start + i);
  const viewCols: readonly number[] =
    scope.kind === "rect" ? span(scope.rect.x, scope.rect.width) : scope.kind === "rows" ? span(0, s.visibleColumns.length) : scope.columns;
  const maxRows = copyRowCap(s, viewCols.length);
  const viewRows: readonly RowRun[] =
    scope.kind === "rect" ? [[scope.rect.y, scope.rect.y + Math.min(scope.rect.height, maxRows)]] : scope.kind === "rows" ? scope.rows : allViewRows(s);
  const rowIds: string[] = [];
  forEachMember(viewRows, (viewRow) => {
    const dataRowIndex = dataIndexAt(s, viewRow);
    const row = dataRowIndex === undefined ? undefined : s.data[dataRowIndex];
    if (row !== undefined) rowIds.push(s.getRowId(row, dataRowIndex!));
  }, maxRows);
  const columnIds = viewCols.flatMap((col) => {
    const column = s.visibleColumns[col];
    return column ? [column.id] : [];
  });
  return { rowIds, columnIds };
}

/** Writes both `text/plain` (TSV) and `text/html` (table) to a clipboard event's DataTransfer. */
function writeClipboardEvent(event: ClipboardEvent, cells: string[][], sanitizeFormulas?: boolean): void {
  const { text, html } = serializeCells(cells, { sanitizeFormulas });
  event.clipboardData?.setData("text/plain", text);
  event.clipboardData?.setData("text/html", html);
}

type PasteStore = { getState: () => DataGridStoreState; setState?: StoreApi<DataGridStoreState>["setState"] | undefined };

function warnPasteTruncated(kept: number, rows: number, max: number): void {
  if (process.env.NODE_ENV !== "production") console.warn(`[data-grid] paste truncated to ${kept} of ${rows} rows: it covers more cells than maxWriteCells (${max}). Raise maxWriteCells.`);
}

/** Serializes a copy scope for the clipboard; a copy over `maxWriteCells` cells keeps the first rows and reads `labels.grid.clipboardTruncated`. */
export function copyCells(storeApi: Required<PasteStore>, s: DataGridStoreState, scope: CopyScope): string[][] {
  const columns = scope.kind === "rect" ? scope.rect.width : scope.kind === "rows" ? s.visibleColumns.length : scope.columns.length;
  const rows = scope.kind === "rect" ? scope.rect.height : scope.kind === "rows" ? runsLength(scope.rows) : s.viewIndex.length;
  if (columns > 0 && rows > copyRowCap(s, columns)) announceClipboardTruncated(storeApi, rows * columns);
  const unloaded = checkedRowsUnloaded(s, false);
  if (unloaded) storeApi.setState?.(unloaded);
  return serializeCopyScope(s, scope);
}

/**
 * Repeats the pasted block down and across the target selection when the selection is a whole multiple
 * of it on both axes; a single row also repeats down a selection of any width. The rows stop at
 * `maxCells`, before they are built. Exported for direct unit testing; not part of the public hook surface.
 */
export function tileToSelection(cells: string[][], height: number, width: number, maxCells = DEFAULT_MAX_WRITE_CELLS): string[][] {
  const blockWidth = cells[0]?.length ?? 0;
  const whole = blockWidth > 0 && height % cells.length === 0 && width % blockWidth === 0 && cells.every((row) => row.length === blockWidth);
  const tiledWidth = whole ? width : blockWidth;
  const tiledHeight = whole || cells.length === 1 ? Math.max(height, cells.length) : cells.length;
  if (tiledWidth === blockWidth && tiledHeight === cells.length) return cells;
  const rows = tiledWidth === blockWidth ? cells : cells.map((row) => Array.from({ length: tiledWidth }, (_, c) => row[c % blockWidth]!));
  const cappedHeight = Math.min(tiledHeight, Math.max(cells.length, Math.floor(maxCells / tiledWidth)));
  return Array.from({ length: cappedHeight }, (_, r) => rows[r % rows.length]!);
}

/**
 * Truncates a paste grid to the first rows that fit under `maxCells` (row-summed). The paste anchor
 * is the target's top-left, so the HEAD rows are kept — dropping them would silently skip the rows
 * the user intended to paste first. A first row wider than the cap is cropped to it. Below the cap the input is returned unchanged.
 */
export function truncatePasteGrid(cells: string[][], maxCells: number): string[][] {
  let total = 0;
  for (let i = 0; i < cells.length; i++) {
    const row = cells[i]!; // i < cells.length by loop condition
    if (total + row.length > maxCells) return i === 0 ? [row.slice(0, maxCells)] : cells.slice(0, i);
    total += row.length;
  }
  return cells;
}

/**
 * Resolves the paste target: top-left of `current.range`, else the
 * lowest selected column at row 0, else the lowest selected row at col 0, else the active cell. `activeCell` alone isn't
 * enough — selectRow/selectColumn (row-marker/header click) never set it, so a column- or
 * row-only selection needs its own fallback here rather than silently no-op'ing the paste.
 */
export function resolvePasteTarget(s: DataGridStoreState): ViewCoord | null {
  if (s.selection.current) return { col: s.selection.current.range.x, row: s.selection.current.range.y };
  const firstColumn = s.selection.columns.runs()[0]?.[0];
  if (firstColumn !== undefined) return { col: firstColumn, row: 0 };
  const firstRow = s.selection.rows.runs()[0]?.[0];
  if (firstRow !== undefined) return { col: 0, row: firstRow };
  return s.activeCell;
}

/** Height (in view rows) of the paste target: current range's height if >1 row, else 1 (anchored expand). */
export function targetHeight(s: DataGridStoreState): number {
  const range = s.selection.current?.range;
  return range && range.height > 1 ? range.height : 1;
}

/**
 * Builds the unvalidated candidate cells for an anchored-expand paste: `cells` written at `target`
 * top-left, clipped at grid bounds, skipping readOnly columns and rows that don't resolve. Values are
 * parsed via `processCellFromClipboard` when provided, else the cell type's `fromText`. Validation is
 * the caller's next step ({@link buildPasteWrites} for the sync answer, `resolveBulkWrites` when a
 * column's schema is async). Exported for direct unit testing; not part of the public hook surface.
 */
export function buildPasteCandidates(s: DataGridStoreState, cells: string[][], target: ViewCoord): BulkCandidate[] | Promise<BulkCandidate[]> {
  const { candidates, pending } = collectPasteCandidates(s, cells, target);
  return pending === 0 ? candidates : settleCandidateValues(candidates);
}

/** Resolves the promised `value` of every candidate; a rejected value rejects the batch. */
async function settleCandidateValues(candidates: BulkCandidate[]): Promise<BulkCandidate[]> {
  const values = await Promise.all(candidates.map((candidate) => candidate.value));
  return candidates.map((candidate, i) => settleHookFailure({ ...candidate, value: values[i] }));
}

const pageWarnOnce = createWarnOnce();
const pasteThrew = (error: unknown) => reportCallbackError("a callback threw during the paste, so the paste is cancelled:", error);

// a cell type with this key keeps a cell on a paste of its own copy text that it reads back to another text
const KEEPS_OWN_PASTE = Symbol.for("gridcn.keeps-own-paste");

/** The text is the cell's own copy text, and an opted-in type (`dateTime`, whose copy text is the stored text) reads it back to another text: the paste keeps the stored value. */
function isOwnLossyText(cellType: NonNullable<DataGridStoreState["cellTypes"][string]>, column: DataGridStoreState["visibleColumns"][number], row: unknown, text: string, parsed: ParsedCellText): boolean {
  return (cellType as { [KEEPS_OWN_PASTE]?: unknown })[KEEPS_OWN_PASTE] === true && !isUnparseable(parsed) && !isThenable(parsed.value) && exportText(cellType, parsed.value, column.options) !== text && exportText(cellType, getCellValue<unknown, typeof column>(row, column), column.options) === text;
}

function collectPasteCandidates(s: DataGridStoreState, cells: string[][], target: ViewCoord, warnOnce = pageWarnOnce, run = new GateRun("processCellFromClipboard")): { candidates: BulkCandidate[]; pending: number } {
  const candidates: BulkCandidate[] = [];
  let pending = 0;
  const rowCount = s.viewIndex.length;
  const colCount = s.visibleColumns.length;

  for (let r = 0; r < cells.length; r++) {
    const viewRow = target.row + r;
    if (viewRow >= rowCount) break;
    const dataRowIndex = dataIndexAt(s, viewRow);
    if (dataRowIndex === undefined) continue;
    const row = s.data[dataRowIndex];
    if (row === undefined) continue;
    const rowId = s.getRowId(row, dataRowIndex);

    const sourceRow = cells[r]!; // r < cells.length by loop condition
    for (let c = 0; c < sourceRow.length; c++) {
      const col = target.col + c;
      if (col >= colCount) break;
      const column = s.visibleColumns[col];
      if (!column) continue;
      if (isColumnReadOnly(column, row)) continue;

      const cellType = s.cellTypes[column.type ?? "text"];
      if (!cellType) continue;

      const text = sourceRow[c]!; // c < sourceRow.length by loop condition
      const columnValidate = resolveColumnValidate(column, cellType, s.labels);
      const { processCellFromClipboard } = s;
      let parsed: ParsedCellText;
      if (processCellFromClipboard) parsed = parseWithHook("processCellFromClipboard", () => processCellFromClipboard(text, { row, column, get signal() { return run.signal; }, fromText: (raw) => cellType.fromText(raw, column.options) }), columnValidate, { scope: warnOnce, aborted: () => run.aborted });
      else {
        parsed = safeFromText(cellType, text, column.options, columnValidate);
        if (isOwnLossyText(cellType, column, row, text, parsed)) continue;
      }
      const { value, validate } = parsed;

      if (isThenable(value)) pending++;
      candidates.push({ viewRowIndex: viewRow, columnId: column.id, value, validate, row, rowId, warn: column.validationMode === "warn" });
    }
  }
  return { candidates, pending };
}

/**
 * The paste resolution: {@link buildPasteCandidates} validated through {@link resolveBulkWrites}, so
 * the accepted writes plus the rejected cells — synchronously when every touched column validates
 * synchronously, a Promise for the same when one does not. Tests read the pure answer through it.
 */
export function buildPasteWrites(
  s: DataGridStoreState,
  cells: string[][],
  target: ViewCoord,
): BulkResolution | Promise<BulkResolution> {
  const candidates = buildPasteCandidates(s, cells, target);
  return candidates instanceof Promise ? candidates.then((settled) => resolveBulkWrites(settled, s)) : resolveBulkWrites(candidates, s);
}

/**
 * The paste application core (parse -> tile -> processPaste -> writes -> applyCellUpdates),
 * shared by the native `paste` event handler and {@link pasteText} so
 * both funnel through one pipeline. `cells` is already parsed (HTML-table or TSV); returns `false`
 * when there was nothing to paste (empty parse, no target, or `processPaste` vetoed it) so callers can
 * distinguish "nothing happened" from a successful write. It aborts an earlier paste that is still pending.
 *
 * A touched column with an ASYNC schema makes the write list a Promise: the batch is held, and the
 * single `applyCellUpdates` runs on resolution — still one commit, one DataChange; the rejected
 * cells skip the write and reach `onValidationError`. `guard` then decides whether that resolution may land at all; without one
 * (a direct call in a test) a resolved batch always applies. `true` here means "a paste started",
 * which for an async batch is not yet "cells changed".
 */
function applyParsedPaste(
  s: DataGridStoreState,
  actions: DataGridActions,
  cells: string[][],
  guard?: BulkGeneration,
  storeApi?: PasteStore,
): boolean {
  if (cells.length === 0) return false;
  const target = resolvePasteTarget(s);
  if (!target) return false;
  const latch = pasteLatchOf(actions);
  // The newest paste wins: it aborts a paste whose gate or schema is still pending.
  if (latch.run && !latch.run.aborted) {
    const gates = storeApi ? gateTrackerOf(storeApi) : undefined;
    if (gates) gates.abortRun(latch.run, "superseded");
    else latch.run.cancel();
    latch.gate = null;
    latch.run = null;
  }

  const height = targetHeight(s);
  const width = s.selection.current?.range.width ?? 1;
  const tiled = tileToSelection(cells, height, width, cellCap(s));
  const tileCut = tiled !== cells && tiled.length < height;
  if (tileCut) warnPasteTruncated(tiled.length, height, cellCap(s));
  latch.tileCutCells = tileCut ? height * width : null;
  const run = new GateRun("processPaste", (now) => now.readOnly || now.editing !== null);
  let gated: ReturnType<NonNullable<DataGridStoreState["processPaste"]>>;
  try {
    gated = s.processPaste ? s.processPaste({ cells: tiled, target, signal: run.signal, ...pasteTargetIds(s, target, tiled) }) : tiled;
  } catch (error) {
    run.cancel();
    reportCallbackError("processPaste threw, so the paste is cancelled:", error);
    return false;
  }
  if (!isThenable<string[][] | false>(gated)) return runPaste(s, actions, gated, target, latch, guard, storeApi);

  const gates = storeApi ? gateTrackerOf(storeApi) : undefined;
  latch.gate = "processPaste";
  latch.run = run;
  gates?.hold(run);
  const finish = (): boolean => {
    gates?.settle(run);
    if (latch.run === run) {
      latch.gate = null;
      latch.run = null;
    }
    return !run.aborted;
  };
  const token = guard?.begin();
  const anchor = pasteAnchor(s, target);
  const snapshot = snapshotBulkBatch(s, anchor ? [anchor.rowId] : []);
  void gated.then(
    (final) => {
      if (!finish()) return;
      const current = storeApi?.getState() ?? s;
      try {
        const now = final === false ? null : stillPastable(current, anchor, target, guard, token, snapshot);
        if (!now) return;
        runPaste(current, actions, final, now, latch, guard, storeApi, token);
      } catch (error) {
        pasteThrew(error);
      }
    },
    (error: unknown) => {
      if (!finish()) return;
      reportCallbackError("processPaste rejected, so the paste is cancelled:", error);
    },
  );
  return true;
}

type PasteLatch = { tileCutCells: number | null; gate: "processPaste" | "processCellFromClipboard" | "validate" | "resolveTexts" | null; run: GateRun | null; warnOnce: ReturnType<typeof createWarnOnce> };
const pasteLatches = new WeakMap<object, PasteLatch>();

/** One latch per grid: the pending paste, whatever surface it comes from; a newer paste aborts it. */
function pasteLatchOf(actions: DataGridActions): PasteLatch {
  let latch = pasteLatches.get(actions);
  if (!latch) {
    latch = { tileCutCells: null, gate: null, run: null, warnOnce: createWarnOnce() };
    pasteLatches.set(actions, latch);
  }
  return latch;
}

type PasteAnchor = { rowId: string; columnId: string };

function pasteAnchor(s: DataGridStoreState, target: ViewCoord): PasteAnchor | null {
  const dataRowIndex = dataIndexAt(s, target.row);
  const column = s.visibleColumns[target.col];
  const row = dataRowIndex === undefined ? undefined : s.data[dataRowIndex];
  if (dataRowIndex === undefined || row === undefined || !column) return null;
  return { rowId: s.getRowId(row, dataRowIndex), columnId: column.id };
}

/** The paste target as it sits NOW, or `null` when the paste may not land any more. */
function stillPastable(
  current: DataGridStoreState,
  anchor: PasteAnchor | null,
  target: ViewCoord,
  guard: BulkGeneration | undefined,
  token: number | undefined,
  snapshot: ReturnType<typeof snapshotBulkBatch>,
): ViewCoord | null {
  if (current.readOnly || current.editing) return null;
  if (guard && token !== undefined && !guard.isCurrent(token, current, snapshot)) return null;
  if (!anchor) return target;
  const col = current.visibleColumns.findIndex((column) => column.id === anchor.columnId);
  if (col < 0) return null;
  for (let viewRow = 0; viewRow < current.viewIndex.length; viewRow++) {
    const dataRowIndex = dataIndexAt(current, viewRow);
    const row = dataRowIndex === undefined ? undefined : current.data[dataRowIndex];
    if (row !== undefined && dataRowIndex !== undefined && current.getRowId(row, dataRowIndex) === anchor.rowId) return { row: viewRow, col };
  }
  return null;
}

/** The part of a paste after `processPaste`: cap, parse cells, validate, one `applyCellUpdates`. */
function runPaste(
  s: DataGridStoreState,
  actions: DataGridActions,
  finalCells: string[][] | false,
  target: ViewCoord,
  latch: PasteLatch,
  guard?: BulkGeneration,
  storeApi?: PasteStore,
  gateToken?: number,
  warmed = false,
): boolean {
  if (finalCells === false) return false;

  // Cap AFTER processPaste so a consumer hook cannot re-expand a truncated grid past the bound.
  const cappedCells = truncatePasteGrid(finalCells, cellCap(s));
  const gridCut = cappedCells.length < finalCells.length;
  if (gridCut) warnPasteTruncated(cappedCells.length, finalCells.length, cellCap(s));
  if (!warmed && (gridCut || latch.tileCutCells !== null)) announceClipboardTruncated(storeApi, latch.tileCutCells ?? finalCells.length * (finalCells[0]?.length ?? 1));
  if (!warmed) latch.tileCutCells = null;

  if (!warmed) {
    const textsRun = new GateRun("resolveTexts", (now) => now.readOnly || now.editing !== null);
    const resolving = resolveColumnTexts(s, cappedCells, target, () => textsRun.signal);
    if (resolving) return holdForTexts(s, actions, cappedCells, target, latch, textsRun, resolving, guard, storeApi, gateToken);
  }

  const run = new GateRun("processCellFromClipboard", (now) => now.readOnly || now.editing !== null);
  const { candidates, pending } = collectPasteCandidates(s, cappedCells, target, latch.warnOnce, run);
  if (pending > 0) {
    const gates = storeApi ? gateTrackerOf(storeApi) : undefined;
    latch.gate = "processCellFromClipboard";
    latch.run = run;
    gates?.hold(run);
    const finish = (): boolean => {
      gates?.settle(run);
      if (latch.run === run) {
        latch.gate = null;
        latch.run = null;
      }
      return !run.aborted;
    };
    const token = gateToken ?? guard?.begin();
    const snapshot = snapshotBulkBatch(s, candidateRowIds(s, candidates));
    void settleCandidateValues(candidates).then(
      (settled) => {
        if (!finish()) return;
        const current = storeApi?.getState() ?? s;
        if (current.readOnly || current.editing) return;
        if (guard && token !== undefined && !guard.isCurrent(token, current, snapshot)) return;
        applyResolution(current, actions, settled, guard, storeApi, token, true);
      },
      (error: unknown) => {
        if (!finish()) return;
        reportCallbackError("fromText rejected, so the paste is cancelled:", error);
      },
    ).catch(pasteThrew);
    return true;
  }
  return applyResolution(s, actions, candidates, guard, storeApi, gateToken, false);
}

/** Holds the paste while a column's `resolveTexts` runs, then parses with what it learned. */
function holdForTexts(
  s: DataGridStoreState,
  actions: DataGridActions,
  cells: string[][],
  target: ViewCoord,
  latch: PasteLatch,
  run: GateRun,
  resolving: Promise<void>,
  guard: BulkGeneration | undefined,
  storeApi: PasteStore | undefined,
  gateToken: number | undefined,
): boolean {
  const gates = storeApi ? gateTrackerOf(storeApi) : undefined;
  if (latch.run && latch.run !== run && !latch.run.aborted) {
    if (gates) gates.abortRun(latch.run, "superseded");
    else latch.run.cancel();
  }
  latch.gate = "resolveTexts";
  latch.run = run;
  gates?.hold(run);
  const token = gateToken ?? guard?.begin();
  const anchor = pasteAnchor(s, target);
  const snapshot = snapshotBulkBatch(s, anchor ? [anchor.rowId] : []);
  const finish = (): boolean => {
    gates?.settle(run);
    if (latch.run === run) {
      latch.gate = null;
      latch.run = null;
    }
    return !run.aborted;
  };
  void resolving.then(
    () => {
      if (!finish()) return;
      const current = storeApi?.getState() ?? s;
      const now = stillPastable(current, anchor, target, guard, token, snapshot);
      if (now) runPaste(current, actions, cells, now, latch, guard, storeApi, token, true);
    },
    (error: unknown) => {
      if (!finish()) return;
      const state = storeApi?.getState() ?? s;
      emitGridError({ getState: () => state }, { code: "paste-resolve-failed", message: state.labels.grid.pasteResolveFailed, error }, () => {
        if (process.env.NODE_ENV !== "production") latch.warnOnce("resolve rejected", () => `resolveTexts rejected, so the paste is cancelled: ${toSafeText(error)}`);
      });
    },
  ).catch(pasteThrew);
  return true;
}

/** Validates the candidates and applies them; an async schema holds the batch, still one commit. */
function applyResolution(
  s: DataGridStoreState,
  actions: DataGridActions,
  candidates: BulkCandidate[],
  guard: BulkGeneration | undefined,
  storeApi: PasteStore | undefined,
  heldToken: number | undefined,
  afterAwait: boolean,
): boolean {
  const resolution = resolveBulkWrites(afterAwait ? reresolveBulkWrites(s, candidates) : candidates, s);
  if (!(resolution instanceof Promise)) {
    // rejected cells are reported by the write itself (same source, after the write's emit)
    actions.applyCellUpdates(resolution.writes, "paste", resolution.rejected, resolution.warnings);
    return true;
  }

  const token = heldToken ?? guard?.begin();
  const snapshot = snapshotBulkBatch(s, candidateRowIds(s, candidates));
  const latch = pasteLatchOf(actions);
  const run = holdValidateGate(storeApi, (now) => now.readOnly);
  latch.gate = "validate";
  latch.run = run;
  const finish = (): boolean => {
    if (latch.run === run) {
      latch.gate = null;
      latch.run = null;
    }
    return settleValidateGate(storeApi, run);
  };
  void resolution.then(
    (resolved) => {
      if (!finish()) return;
      const current = storeApi?.getState() ?? s;
      if (current.readOnly) return;
      if (guard && token !== undefined && !guard.isCurrent(token, current, snapshot)) return;
      actions.applyCellUpdates(reresolveBulkWrites(current, resolved.writes), "paste", resolved.rejected, resolved.warnings);
    },
    () => void finish(),
  ).catch(pasteThrew);
  return true;
}

/**
 * Applies pasted plain text through the same pipeline the native `paste` event uses (parse -> tile
 * -> processPaste -> writes -> applyCellUpdates), for triggers outside a native ClipboardEvent
 * (context-menu Paste, programmatic paste). Text-only — no HTML-table fidelity, since there's no
 * `text/html` payload to prefer; parity with a plain-text native paste. Returns whether a paste
 * started (false while editing, on a `readOnly` grid, with no paste target, or after a sync `processPaste` veto); with an
 * async gate or schema the cells commit once it resolves, unless a newer paste supersedes it.
 */
export function pasteText(
  s: DataGridStoreState,
  actions: DataGridActions,
  text: string,
  guard?: BulkGeneration,
  storeApi?: PasteStore,
): boolean {
  if (s.editing || s.readOnly) return false;
  return applyParsedPaste(s, actions, parseClipboard({ text }, cellCap(s)), guard, storeApi);
}

/** The element a clipboard event starts on, read through shadow roots. */
function clipboardOrigin(event: ClipboardEvent): Element | null {
  const origin = event.composedPath()[0] ?? null;
  return origin instanceof Element ? origin : origin instanceof Node ? origin.parentElement : null;
}

/**
 * The element of `root` that a clipboard event belongs to, or `null`. An event that starts in a grid
 * belongs to that grid. The browsers fire at the node that holds the text selection when it sits
 * outside every grid (Firefox: also `<body>`), so such an event belongs to the grid that holds the focus.
 */
function clipboardTarget(event: ClipboardEvent, root: Element): Element | null {
  const origin = clipboardOrigin(event);
  if (origin !== null && closestGridRoot(origin) !== null) return event.composedPath().includes(root) ? origin : null;
  const active = (root.getRootNode() as Document | ShadowRoot).activeElement;
  return active !== null && isOwnEvent({ target: active }, root) ? active : null;
}

/**
 * Whether `root` owns a clipboard event: its target sits in this grid, not in a nested grid or a
 * detail, and is not an editable element a cell renders.
 */
function ownsClipboardEvent(event: ClipboardEvent, root: Element): boolean {
  const target = clipboardTarget(event, root);
  if (!target || !isOwnEvent({ target }, root)) return false;
  if (!(target instanceof HTMLElement)) return true;
  const editable = /^(INPUT|SELECT|TEXTAREA)$/.test(target.tagName) || target.isContentEditable;
  return !editable || target.closest(gridAttrSelector("cellEditor")) !== null;
}

/** The paste guard of each mounted grid root; it lives as long as the grid, not as the menu that started a paste. */
export const pasteGuards = new WeakMap<object, BulkGeneration>();

/**
 * Wires native `copy`/`cut`/`paste` events to the grid so OS-native shortcuts and menu actions work.
 * The root listener takes the events from inside the grid; a document listener takes the events that
 * the browser fires outside it, at a text selection or at `<body>`, while the grid holds the focus.
 * Each grid on a page owns only its own clipboard traffic. Inactive while a cell is being edited (the
 * editor owns its own clipboard then), for events from an input or `contenteditable` that a cell
 * renders, and for events from a nested grid or from the grid's detail element.
 */
export function useGridClipboard(options: UseGridClipboardOptions): void {
  const { rootRef, sanitizeFormulas } = options;
  const actions = useDataGridActions();
  const internalActions = useDataGridInternalActions();
  const storeApi = useDataGridStoreApi();
  // One counter for this grid's paste surface: a second paste supersedes a still-validating first.
  const guard = useBulkGeneration();
  useEffect(() => {
    pasteGuards.set(storeApi, guard);
  }, [storeApi, guard]);

  const onCopy = useCallback(
    (event: ClipboardEvent, root: Element) => {
      const s = checkedRowsView(storeApi.getState());
      if (s.editing || !ownsClipboardEvent(event, root)) return;
      const scope = resolveCopyScope(s);
      if (!scope) return;
      event.preventDefault();
      writeClipboardEvent(event, copyCells(storeApi, s, scope), sanitizeFormulas ?? s.sanitizeClipboardFormulas);
    },
    [storeApi, sanitizeFormulas],
  );

  const onCut = useCallback(
    (event: ClipboardEvent, root: Element) => {
      const s = checkedRowsView(storeApi.getState());
      if (s.editing || !ownsClipboardEvent(event, root)) return;
      const scope = resolveCopyScope(s);
      if (!scope) return;
      event.preventDefault();
      const unloaded = checkedRowsUnloaded(s, true);
      if (unloaded) return void storeApi.setState(unloaded);
      writeClipboardEvent(event, copyCells(storeApi, s, scope), sanitizeFormulas ?? s.sanitizeClipboardFormulas);
      if (s.readOnly) return;
      const { rowIds, columnIds } = copyScopeCellIds(s, scope);
      internalActions._deleteCellsById(rowIds, columnIds);
    },
    [storeApi, internalActions, sanitizeFormulas],
  );

  const onPaste = useCallback(
    (event: ClipboardEvent, root: Element) => {
      const s = storeApi.getState();
      if (s.editing || s.readOnly || !ownsClipboardEvent(event, root)) return;
      // resolvePasteTarget gates BEFORE parsing/preventDefault, so a no-target paste (nothing
      // selected/active) leaves the native paste behavior (e.g. into an unrelated focused input) intact.
      if (!resolvePasteTarget(s)) return;
      const html = event.clipboardData?.getData("text/html");
      const text = event.clipboardData?.getData("text/plain");
      const parsed = parseClipboard({ html: html || undefined, text }, cellCap(s));
      if (parsed.length === 0) return;
      event.preventDefault();
      applyParsedPaste(s, actions, parsed, guard, storeApi);
    },
    [storeApi, actions, guard],
  );

  useEffect(() => {
    const latch = pasteLatchOf(actions);
    return () => {
      if (latch.run) internalActions._gates().abortRun(latch.run);
    };
  }, [actions, internalActions]);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const handlers = { copy: onCopy, cut: onCut, paste: onPaste };
    const inside = (event: Event) => handlers[event.type as keyof typeof handlers](event as ClipboardEvent, root);
    const outside = (event: Event) => {
      if (!event.composedPath().includes(root)) inside(event);
    };
    const doc = root.ownerDocument;
    for (const type of Object.keys(handlers)) {
      root.addEventListener(type, inside);
      doc.addEventListener(type, outside);
    }
    return () => {
      for (const type of Object.keys(handlers)) {
        root.removeEventListener(type, inside);
        doc.removeEventListener(type, outside);
      }
    };
  }, [rootRef, onCopy, onCut, onPaste]);
}
