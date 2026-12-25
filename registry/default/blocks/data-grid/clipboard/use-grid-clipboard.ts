"use client";

import { useCallback, useEffect, type RefObject } from "react";
import type { ViewCoord } from "../types";
import { columnHeaderText } from "../columns/column-format-helpers";
import { runsLength } from "../selection/compact-selection";
import { gridAttrSelector } from "../data-attributes";
import { isOwnEvent } from "../interaction/event-ownership";
import { closestGridRoot } from "../interaction/closest-grid-root";
import { serializeCells } from "./serialize-cells";
import { clipboardTextTooLarge, parseClipboard } from "./parse-clipboard";
import { nextAnnouncement } from "../store/announcements";
import { useDataGridActions, useDataGridInternalActions, useDataGridRawStore, type DataGridActions, type DataGridStoreState } from "../store";
import type { ApplyCellUpdatesOptions } from "../store/action-types";
import { checkedRowsUnloaded, checkedRowsView } from "../store/checked-rows";
import { resolveBulkWrites, type BulkCandidate } from "../validation/validate-batch";
import { createWarnOnce, warnDevOnce } from "../is-dev";
import { isThenable } from "../store/async-gate";
import { allSync, findLastIndex } from "../lib/typed";
import { emitGridError } from "../store/grid-error";
import { reportCallbackError } from "../store/write-ack";
import { GateRun, withPayloadSignal } from "../store/gate-signal";
import { applyUpdatesInPlace, gateTrackerOf, growColumnsOf } from "../store/internal-actions";
import { holdValidateGate, settleValidateGate } from "../store/validate-gate";
import { sourceRefusal } from "../store/write-refusal";
import { toSafeText } from "../cell-types/safe-text";
import { resolveColumnTexts } from "./resolve-texts";
import { pasteTargetIds } from "./paste-target-ids";
import { candidateRowIds, reresolveBulkWrites, snapshotBulkBatch, useBulkGeneration, type BulkGeneration } from "../validation/bulk-generation";
import { dataIndexAt } from "../store/view-rows";
import { buildPasteCandidates, buildPasteWrites, collectPasteCandidates, resolvePasteTarget, settleCandidateValues, targetHeight, tileToSelection, truncatePasteGrid } from "./paste-candidates";
import { copyScopeCellIds, resolveCopyScope, scopeColumns, serializeCopyScope, type CopyScope } from "./copy-scope";

const pasteThrew = (error: unknown) => reportCallbackError("a callback threw during the paste, so the paste is cancelled:", error);

export { buildPasteCandidates, buildPasteWrites, resolvePasteTarget, targetHeight, tileToSelection, truncatePasteGrid };
import { viewReordersRows } from "../store/follow-active-row";
import { startCreatedRows, withAppendedRows } from "../store/commit";
import { announceClipboardTruncated, cellCap, copyRowCap } from "../store/write-cap";
import type { StoreApi } from "zustand";
import { hasBlankRows, isSpareRow, spareRowShown } from "../store/spare-row-view";
import { blankColumnCount, followBlankCell } from "../store/blank-columns";
import { pasteColumns } from "./paste-target-ids";
import { rowIdAtViewRow } from "../store/compute";
// file-local declaration, so the literal below typechecks in consumers without @types/node
declare const process: { env: { NODE_ENV?: string | undefined } };

/** Options for {@link useGridClipboard}. */
export type UseGridClipboardOptions = {
  rootRef: RefObject<HTMLElement | null>;
  /** Prefix formula-like cells with `'` in the copied text/plain payload and the HTML cell text (same opt-in as {@link serializeCells}). Defaults to the grid's `sanitizeClipboardFormulas` prop. */
  sanitizeFormulas?: boolean | undefined;
};

/** Writes both `text/plain` (TSV) and `text/html` (table) to a clipboard event's DataTransfer. */
function writeClipboardEvent(event: ClipboardEvent, cells: string[][], sanitizeFormulas?: boolean): void {
  const { text, html } = serializeCells(cells, { sanitizeFormulas });
  event.clipboardData?.setData("text/plain", text);
  event.clipboardData?.setData("text/html", html);
}

type PasteStore = { getState: () => DataGridStoreState; setState?: StoreApi<DataGridStoreState>["setState"] | undefined; subscribe?: StoreApi<DataGridStoreState>["subscribe"] | undefined };

/** A plain-text paste over its character ceiling writes nothing; the live region reads `labels.grid.tooManyCells`. */
function refuseOversizedText(storeApi: PasteStore | undefined, text: string | undefined, cap: number): boolean {
  if (text === undefined || !clipboardTextTooLarge(text, cap)) return false;
  storeApi?.setState?.((now) => ({ liveAnnouncement: nextAnnouncement(now.liveAnnouncement, "tooManyCells", 0) }));
  return true;
}

function warnPasteTruncated(kept: number, rows: number, max: number): void {
  if (process.env.NODE_ENV !== "production") warnDevOnce(`paste truncated to ${kept} of ${rows} rows: it covers more cells than maxWriteCells (${max}). Raise maxWriteCells.`);
}

/** Serializes a copy scope for the clipboard; a copy over `maxWriteCells` cells keeps the first rows and reads `labels.grid.clipboardTruncated`. */
export function copyCells(storeApi: Required<PasteStore>, s: DataGridStoreState, scope: CopyScope): string[][] {
  const columns = scope.kind === "rect" ? scope.rect.width : scope.kind === "rows" ? s.visibleColumns.length : scope.columns.length;
  const rows = scope.kind === "rect" ? scope.rect.height : scope.kind === "rows" ? runsLength(scope.rows) : s.viewIndex.length;
  if (columns > 0 && rows > copyRowCap(s, columns)) announceClipboardTruncated(storeApi, rows * columns);
  const unloaded = checkedRowsUnloaded(s, false);
  if (unloaded) storeApi.setState?.(unloaded);
  const cells = serializeCopyScope(s, scope);
  return s.copyHeaders ? [scopeColumns(s, scope).map((col) => columnHeaderText(s.visibleColumns[col] ?? {})), ...cells] : cells;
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
 * cells skip the write and reach `onValidationError`. `guard` then decides whether that resolution can land at all; without one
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
  const range = s.selection.current?.range;
  // the selection's action columns take no pasted value
  const width = range ? Math.max(1, s.visibleColumns.slice(range.x, range.x + range.width).filter((column) => column.selectable !== false).length) : 1;
  const tiled = tileToSelection(cells, height, width, cellCap(s));
  const tileCut = tiled !== cells && tiled.length < height;
  if (tileCut) warnPasteTruncated(tiled.length, height, cellCap(s));
  latch.tileCutCells = tileCut ? height * width : null;
  const run = new GateRun("processPaste", pasteRefused);
  let gated: ReturnType<NonNullable<DataGridStoreState["processPaste"]>>;
  try {
    const gate = { signal: run.signal };
    gated = s.processPaste ? s.processPaste(withPayloadSignal({ cells: tiled, target, ...pasteTargetIds(s, target, tiled) }, gate), gate) : tiled;
  } catch (error) {
    run.cancel();
    reportCallbackError("processPaste threw, so the paste is cancelled:", error);
    return false;
  }
  if (!isThenable<string[][] | false>(gated)) return runPaste(s, actions, gated, target, latch, guard, storeApi);

  const gates = storeApi ? gateTrackerOf(storeApi) : undefined;
  const finish = holdPasteGate(latch, "processPaste", run, gates);
  const token = guard?.begin();
  const anchor = pasteAnchor(s, target);
  const snapshot = snapshotBulkBatch(s, anchorRowIds(anchor));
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

/** Whether a cell editor owns the clipboard keys. */
export const editorOpen = (s: Pick<DataGridStoreState, "editing" | "blankEdit">): boolean => Boolean(s.editing) || Boolean(s.blankEdit);

/** Whether a paste can no longer land: the core refuses its `"paste"` write, or a cell editor opened. */
export const pasteRefused = (s: Pick<DataGridStoreState, "readOnly" | "serverHeld" | "editing" | "blankEdit">): boolean => sourceRefusal(s, "paste") !== null || editorOpen(s);

/** Whether a paste that waits for new rows or columns can no longer land: the user can type on meanwhile, but an open draft row holds the place of a new row. */
const growthRefused = (s: DataGridStoreState): boolean => sourceRefusal(s, "paste") !== null || s.spareDraft !== null;

// The pasted blocks that got their columns: an app can add columns that take no paste, and those must not be asked for again.
const grownFor = new WeakSet<string[][]>();

const refusalFor = (s: DataGridStoreState, cells: string[][]) => (grownFor.has(cells) || hasBlankRows(s) ? growthRefused : pasteRefused);

/** `from` is the cursor at the start of a wait for new rows or columns: a user who left it keeps the cursor. */
type PasteLatch = { from?: ViewCoord | null | undefined; tileCutCells: number | null; gate: "processPaste" | "processCellFromClipboard" | "validate" | "resolveTexts" | "createRow" | "columnAction" | null; run: GateRun | null; warnOnce: ReturnType<typeof createWarnOnce> };
const pasteLatches = new WeakMap<object, PasteLatch>();

function holdPasteGate(latch: PasteLatch, gate: NonNullable<PasteLatch["gate"]>, run: GateRun, gates: ReturnType<typeof gateTrackerOf>): () => boolean {
  latch.gate = gate;
  latch.run = run;
  gates?.hold(run);
  return () => {
    gates?.settle(run);
    if (latch.run === run) {
      latch.gate = null;
      latch.run = null;
    }
    return !run.aborted;
  };
}

/** One latch per grid: the pending paste, whatever surface it comes from; a newer paste aborts it. */
function pasteLatchOf(actions: DataGridActions): PasteLatch {
  let latch = pasteLatches.get(actions);
  if (!latch) {
    latch = { tileCutCells: null, gate: null, run: null, warnOnce: createWarnOnce() };
    pasteLatches.set(actions, latch);
  }
  return latch;
}

/** `rowId` is `null` on the spare row, which has no record yet. */
type PasteAnchor = { rowId: string; columnId: string } | { rowId: null; columnId: string; offset: number };

const anchorRowIds = (anchor: PasteAnchor | null): string[] => (anchor === null || anchor.rowId === null ? [] : [anchor.rowId]);

function pasteAnchor(s: DataGridStoreState, target: ViewCoord): PasteAnchor | null {
  const dataRowIndex = dataIndexAt(s, target.row);
  const column = s.visibleColumns[target.col];
  if (column && isSpareRow(s, target.row)) return { rowId: null, columnId: column.id, offset: target.row - s.viewIndex.length };
  const row = dataRowIndex === undefined ? undefined : s.data[dataRowIndex];
  if (dataRowIndex === undefined || row === undefined || !column) return null;
  return { rowId: s.getRowId(row, dataRowIndex), columnId: column.id };
}

/** The paste target as it sits NOW, or `null` when the paste cannot land any more. */
function stillPastable(
  current: DataGridStoreState,
  anchor: PasteAnchor | null,
  target: ViewCoord,
  guard: BulkGeneration | undefined,
  token: number | undefined,
  snapshot: ReturnType<typeof snapshotBulkBatch>,
  refused: (now: DataGridStoreState) => boolean = pasteRefused,
): ViewCoord | null {
  if (refused(current)) return null;
  if (guard && token !== undefined && !guard.isCurrent(token, current, snapshot)) return null;
  if (!anchor) return target;
  const col = current.visibleColumns.findIndex((column) => column.id === anchor.columnId);
  if (col < 0) return null;
  if (anchor.rowId === null) return isSpareRow(current, current.viewIndex.length + anchor.offset) ? { row: current.viewIndex.length + anchor.offset, col } : null;
  for (let viewRow = 0; viewRow < current.viewIndex.length; viewRow++) {
    const dataRowIndex = dataIndexAt(current, viewRow);
    const row = dataRowIndex === undefined ? undefined : current.data[dataRowIndex];
    if (row !== undefined && dataRowIndex !== undefined && current.getRowId(row, dataRowIndex) === anchor.rowId) return { row: viewRow, col };
  }
  return null;
}

/** The rows a paste built with `createRow`, and the check that a later state still fits them: the same missing count, in an unordered view. */
type PasteGrowth = { rows: readonly unknown[]; refit: (now: DataGridStoreState) => DataGridStoreState | null };

/** The candidates on rows that `s` already has; the rows a paste added have no id there. */
const existingCandidates = <T extends { viewRowIndex: number }>(s: DataGridStoreState, candidates: readonly T[], added = 0): T[] =>
  candidates.filter((candidate) => candidate.viewRowIndex < s.viewIndex.length - added);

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
  appended?: readonly unknown[],
): boolean {
  if (finalCells === false) return false;

  // Cap AFTER processPaste so a consumer hook cannot re-expand a truncated grid past the bound.
  const cappedCells = truncatePasteGrid(finalCells, cellCap(s));
  const gridCut = cappedCells.length < finalCells.length;
  if (gridCut) warnPasteTruncated(cappedCells.length, finalCells.length, cellCap(s));
  if (!warmed && (gridCut || latch.tileCutCells !== null)) announceClipboardTruncated(storeApi, latch.tileCutCells ?? finalCells.length * (finalCells[0]?.length ?? 1));
  if (!warmed) latch.tileCutCells = null;
  if (!warmed) latch.from = undefined;

  if (!warmed) {
    const textsRun = new GateRun("resolveTexts", pasteRefused);
    const resolving = resolveColumnTexts(s, cappedCells, target, () => textsRun.signal);
    if (resolving) return holdForTexts(s, actions, cappedCells, target, latch, textsRun, resolving, guard, storeApi, gateToken);
  }

  const missingColumns = appended === undefined && storeApi && !grownFor.has(cappedCells) ? columnsMissingForPaste(s, cappedCells, target) : 0;
  if (missingColumns > 0 && storeApi?.subscribe) return growColumnsForPaste(s, actions, cappedCells, { target, latch, guard, storeApi, subscribe: storeApi.subscribe, gateToken });

  const missing = appended === undefined ? rowsMissingForPaste(s, cappedCells, target) : 0;
  if (missing > 0) return growForPaste(s, actions, cappedCells, target, missing, latch, guard, storeApi, gateToken);

  const refused = refusalFor(s, cappedCells);
  const run = new GateRun("processCellFromClipboard", refused);
  const grow = appended?.length ? { rows: appended, refit: (now: DataGridStoreState) => (rowsMissingForPaste(now, cappedCells, target, false) === appended.length ? withAppendedRows(now, appended) : null) } : undefined;
  const grown = grow ? withAppendedRows(s, grow.rows) : s;
  const { candidates, pending } = collectPasteCandidates(grown, cappedCells, target, latch.warnOnce, run);
  if (pending > 0) {
    const gates = storeApi ? gateTrackerOf(storeApi) : undefined;
    const finish = holdPasteGate(latch, "processCellFromClipboard", run, gates);
    const token = gateToken ?? guard?.begin();
    const snapshot = snapshotBulkBatch(s, candidateRowIds(s, existingCandidates(s, candidates)));
    void settleCandidateValues(candidates).then(
      (settled) => {
        if (!finish()) return;
        const current = storeApi?.getState() ?? s;
        if (refused(current)) return;
        if (guard && token !== undefined && !guard.isCurrent(token, current, snapshot)) return;
        const base = grow ? grow.refit(current) : current;
        if (base) applyResolution(base, actions, settled, guard, storeApi, token, true, grow);
      },
      (error: unknown) => {
        if (!finish()) return;
        reportCallbackError("fromText rejected, so the paste is cancelled:", error);
      },
    ).catch(pasteThrew);
    return true;
  }
  return applyResolution(grown, actions, candidates, guard, storeApi, gateToken, false, grow);
}

/** The rows a paste needs past the last row: only when `createRow` can add them, the view is the data in order, and the paste starts from one cell; a re-check after a wait skips the selection, because the user can move it during the wait. */
function rowsMissingForPaste(s: DataGridStoreState, cells: string[][], target: ViewCoord, fromOneCell = true): number {
  // a spare row grows the rows whatever enablePasteNewRows, sort, or filter say; blank rows do it also under a sort for a paste that starts above them
  const intoSpareRow = isSpareRow(s, target.row) || (s.enablePasteNewRows && hasBlankRows(s) && spareRowShown(s));
  const growable = intoSpareRow || (s.enablePasteNewRows && !s.serverHeld && s.groupMode !== "server" && (s.totalRowCount ?? null) === null && !viewReordersRows(s) && s.viewIndex.length === s.data.length);
  const addable = s.createRow && growable && (!fromOneCell || targetHeight(s) === 1);
  return addable ? Math.max(0, target.row + cells.length - s.viewIndex.length) : 0;
}

/** The columns a paste needs past the last one while blank columns show; columns that are empty in every pasted row ask for none. */
function columnsMissingForPaste(s: DataGridStoreState, cells: string[][], target: ViewCoord): number {
  if (s.enablePasteNewColumns === false || blankColumnCount(s) === 0) return 0;
  // no row to follow while the app adds the columns
  if (target.row < s.viewIndex.length && rowIdAtViewRow(s, target.row) === undefined) return 0;
  const width = cells.reduce((widest, row) => Math.max(widest, findLastIndex(row, (text) => text !== "") + 1), 0);
  const places = target.col < s.visibleColumns.length ? pasteColumns(s, target.col).length : s.visibleColumns.length - target.col;
  return Math.max(0, width - places);
}

type ColumnGrowth = { target: ViewCoord; latch: PasteLatch; guard: BulkGeneration | undefined; storeApi: PasteStore; subscribe: NonNullable<PasteStore["subscribe"]>; gateToken: number | undefined };

/** Asks the app for the missing columns with one `insert`, then runs the paste on the same row and column; a refused insert changes nothing. */
function growColumnsForPaste(s: DataGridStoreState, actions: DataGridActions, cells: string[][], { target, latch, guard, storeApi, subscribe, gateToken }: ColumnGrowth): boolean {
  const finish = holdPasteGate(latch, "columnAction", new GateRun("columnAction", growthRefused), gateTrackerOf(storeApi));
  const token = gateToken ?? guard?.begin();
  latch.from = s.activeCell;
  const startId = s.visibleColumns[target.col]?.id;
  const rowId = rowIdAtViewRow(s, target.row);
  const snapshot = snapshotBulkBatch(s, rowId === undefined ? [] : [rowId]);
  // other writes make blank rows and columns real meanwhile
  const start = followBlankCell({ subscribe }, { coord: target, rowId: rowId ?? null, columnId: startId ?? null });
  let asked = 0;
  let reached: string | undefined;
  let first = 0;
  const countOf = (): number => {
    const now = storeApi.getState();
    const { coord } = start.now();
    first = coord.col - now.visibleColumns.length;
    reached = now.visibleColumns[coord.col]?.id;
    asked = coord.col < 0 ? 0 : columnsMissingForPaste(now, cells, coord);
    return asked;
  };
  void growColumnsOf(storeApi, countOf).finally(start.stop).then((ids) => {
    const now = storeApi.getState();
    const columnId = startId ?? reached ?? ids[first];
    if (!finish() || ids.length < asked || columnId === undefined) return;
    const { rowId: rowNow, coord } = start.now();
    const anchor = rowNow === null ? { rowId: null, columnId, offset: coord.row - now.viewIndex.length } : { rowId: rowNow, columnId };
    const at = stillPastable(now, anchor, target, guard, token, snapshot, growthRefused);
    if (!at) return;
    grownFor.add(cells);
    runPaste(now, actions, cells, at, latch, guard, storeApi, token, true);
  }).catch(pasteThrew);
  return true;
}

/** Builds the missing rows with `createRow`, waiting for a promise, then runs the paste so the rows and the pasted values land as one change. */
function growForPaste(
  s: DataGridStoreState,
  actions: DataGridActions,
  cells: string[][],
  target: ViewCoord,
  missing: number,
  latch: PasteLatch,
  guard: BulkGeneration | undefined,
  storeApi: PasteStore | undefined,
  gateToken: number | undefined,
): boolean {
  const gates = storeApi ? gateTrackerOf(storeApi) : undefined;
  const refused = refusalFor(s, cells);
  const run = new GateRun("createRow", refused);
  const createRow = s.createRow;
  if (!createRow) return false;
  const lastIndex = s.data.length - 1;
  const rows = startCreatedRows(createRow, s.data.length, missing, { signal: run.signal, anchorRowId: lastIndex < 0 ? null : s.getRowId(s.data[lastIndex], lastIndex), position: "below", parentId: null, source: "paste" }, run);
  if (!rows) return false;
  if (allSync(rows)) return runPaste(s, actions, cells, target, latch, guard, storeApi, gateToken, true, rows);
  const finish = holdPasteGate(latch, "createRow", run, gates);
  if (hasBlankRows(s)) latch.from ??= s.activeCell;
  const token = gateToken ?? guard?.begin();
  const anchor = pasteAnchor(s, target);
  const snapshot = snapshotBulkBatch(s, anchorRowIds(anchor));
  void Promise.all(rows).then(
    (resolved) => {
      if (!finish()) return;
      const current = storeApi?.getState() ?? s;
      const now = current.data.length === s.data.length ? stillPastable(current, anchor, target, guard, token, snapshot, refused) : null;
      if (now && rowsMissingForPaste(current, cells, now, false) === resolved.length) runPaste(current, actions, cells, now, latch, guard, storeApi, token, true, resolved);
    },
    (error: unknown) => {
      if (finish()) reportCallbackError("createRow rejected, so the paste is cancelled:", error);
    },
  ).catch(pasteThrew);
  return true;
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
  const finish = holdPasteGate(latch, "resolveTexts", run, gates);
  const token = gateToken ?? guard?.begin();
  const anchor = pasteAnchor(s, target);
  const snapshot = snapshotBulkBatch(s, anchorRowIds(anchor));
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
  grow?: PasteGrowth,
): boolean {
  const resolution = resolveBulkWrites(afterAwait ? reresolveBulkWrites(s, candidates) : candidates, s);
  const write = (updates: Parameters<DataGridActions["applyCellUpdates"]>[0], rejected: ApplyCellUpdatesOptions["rejected"], warnings: ApplyCellUpdatesOptions["warnings"]) => {
    const options = { source: "paste" as const, rejected, warnings, appended: grow && updates.length > 0 ? grow.rows : undefined };
    const { from } = pasteLatchOf(actions);
    const now = storeApi?.getState();
    const left = from !== undefined && now !== undefined && (editorOpen(now) || now.activeCell?.row !== from?.row || now.activeCell?.col !== from?.col);
    if (left && storeApi) applyUpdatesInPlace(storeApi, updates, options);
    else actions.applyCellUpdates(updates, options);
  };
  if (!(resolution instanceof Promise)) {
    // rejected cells are reported by the write itself (same source, after the write's emit)
    write(resolution.writes, resolution.rejected, resolution.warnings);
    return true;
  }

  const token = heldToken ?? guard?.begin();
  const snapshot = snapshotBulkBatch(s, candidateRowIds(s, grow ? existingCandidates(s, candidates, grow.rows.length) : candidates));
  const latch = pasteLatchOf(actions);
  const run = holdValidateGate(storeApi, (now) => sourceRefusal(now, "paste") !== null);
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
      if (sourceRefusal(current, "paste")) return;
      if (guard && token !== undefined && !guard.isCurrent(token, current, snapshot)) return;
      const base = grow ? grow.refit(current) : current;
      if (base) write(reresolveBulkWrites(base, resolved.writes), resolved.rejected, resolved.warnings);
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
 * started (false while editing, on a `readOnly` grid, during a server hold, with no paste target, or after a sync `processPaste` veto); with an
 * async gate or schema the cells commit once it resolves, unless a newer paste supersedes it.
 */
export function pasteText(
  s: DataGridStoreState,
  actions: DataGridActions,
  text: string,
  guard?: BulkGeneration,
  storeApi?: PasteStore,
): boolean {
  if (pasteRefused(s)) return false;
  const cells = parseClipboard({ text }, cellCap(s));
  if (cells.length === 0 && resolvePasteTarget(s)) refuseOversizedText(storeApi, text, cellCap(s));
  return applyParsedPaste(s, actions, cells, guard, storeApi);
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
  const active = (root.getRootNode() as Document | ShadowRoot).activeElement; // the root node of an attached element is a Document or ShadowRoot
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
  const storeApi = useDataGridRawStore();
  // One counter for this grid's paste surface: a second paste supersedes a still-validating first.
  const guard = useBulkGeneration();
  useEffect(() => {
    pasteGuards.set(storeApi, guard);
  }, [storeApi, guard]);

  const onCopy = useCallback(
    (event: ClipboardEvent, root: Element) => {
      const s = checkedRowsView(storeApi.getState());
      if (editorOpen(s) || !ownsClipboardEvent(event, root)) return;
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
      if (editorOpen(s) || !ownsClipboardEvent(event, root)) return;
      const unloaded = checkedRowsUnloaded(s, true);
      if (unloaded) return void storeApi.setState(unloaded);
      const scope = resolveCopyScope(s);
      if (!scope) return;
      event.preventDefault();
      writeClipboardEvent(event, copyCells(storeApi, s, scope), sanitizeFormulas ?? s.sanitizeClipboardFormulas);
      if (sourceRefusal(s, "cut")) return;
      const { rowIds, columnIds } = copyScopeCellIds(s, scope);
      internalActions._deleteCellsById(rowIds, columnIds);
    },
    [storeApi, internalActions, sanitizeFormulas],
  );

  const onPaste = useCallback(
    (event: ClipboardEvent, root: Element) => {
      const s = storeApi.getState();
      if (pasteRefused(s) || !ownsClipboardEvent(event, root)) return;
      // resolvePasteTarget gates BEFORE parsing/preventDefault, so a no-target paste (nothing
      // selected/active) leaves the native paste behavior (e.g. into an unrelated focused input) intact.
      if (!resolvePasteTarget(s)) return;
      const html = event.clipboardData?.getData("text/html");
      const text = event.clipboardData?.getData("text/plain");
      const parsed = parseClipboard({ html: html || undefined, text }, cellCap(s));
      if (parsed.length === 0) {
        if (refuseOversizedText(storeApi, text, cellCap(s))) event.preventDefault();
        return;
      }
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
    const inside = (event: Event) => handlers[event.type as keyof typeof handlers](event as ClipboardEvent, root); // handlers is keyed by the registered event types, so the event is a ClipboardEvent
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
