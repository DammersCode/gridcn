"use client";

import { useCallback, useEffect, useMemo, useRef, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import { getCellValue, numberCellType, useDataGridActions, type CellRef, type GridRect } from "@/registry/default/blocks/data-grid/data-grid";
import {
  applyInlineScrollDelta,
  combineRects,
  scrollContentBy,
  isColumnReadOnly,
  isThenable,
  reportCallbackError,
  inlineAutoScrollStep,
  candidateRowIds,
  gridAttrSelector,
  pointerToCoord,
  dataIndexAt,
  rowAtViewRow,
  rowIdAtViewRow,
  safeSetPointerCapture,
  resolveBulkWrites,
  resolveColumnValidate,
  safeFromText,
  isRejectedText,
  isUnparseable,
  type ParsedCellText,
  snapshotBulkBatch,
  useBulkGeneration,
  useDataGridAnnounce,
  useDataGridStoreApi,
  useDataGridGateTracker,
  type BulkCandidate,
  type GateRun,
  type BulkResolution,
  type InteractionLayout,
  type DataGridReadState,
  GRID_ROLE_SELECTOR,
  sourceRefusal,
  warnDevOnce,
  spareRowOf,
  blankRowsOf,
  blankColumnsOf,
  addBlankColumnsOf,
  applyCellUpdatesInPlace,
  createSpareRowsOf,
} from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { at, isRecord } from "@/registry/default/blocks/data-grid/data-grid-sdk-shared";
import { withPayloadSignal } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import type { GateContext } from "@/registry/default/blocks/data-grid/data-grid";
import { computeFillTarget, fillDirection, generateFill, rectRelativeTo, type FillDirection, type SeriesDescriptor } from "./fill";
import type { FillStoreApi } from "./fill-store";
// file-local declaration, so the literal below typechecks in consumers without @types/node
declare const process: { env: { NODE_ENV?: string | undefined } };

const fillRefused = (s: Parameters<typeof sourceRefusal>[0]) => sourceRefusal(s, "fill") !== null;
const fillThrew = (error: unknown) => reportCallbackError("a callback threw during the fill, so the fill is cancelled:", error, "[data-grid-fill]");
const rowsOf = (rect: GridRect) => Array.from({ length: rect.height }, (_, i) => ({ viewRowIndex: rect.y + i }));
/** Holds `run` as the fill in flight; the returned settle releases it and reports whether the run still counts. */
function holdRun(gates: ReturnType<typeof useDataGridGateTracker>, heldRun: { current: GateRun | null }, run: GateRun): () => boolean {
  heldRun.current = run;
  gates.hold(run);
  return () => {
    gates.settle(run);
    if (heldRun.current === run) heldRun.current = null;
    return !run.aborted;
  };
}

/** Cells a fill is about to write, resolved before the write so a re-sort cannot shift them. */
function flashCellsFor(s: DataGridReadState, writes: readonly { viewRowIndex: number; columnId: string }[]): CellRef[] {
  return writes.flatMap((w) => {
    const rowId = rowIdAtViewRow(s, w.viewRowIndex);
    return rowId === undefined ? [] : [{ rowId, columnId: w.columnId }];
  });
}

const plainOptionsOf = new WeakMap<object, object>();

/** Fill text is plain number text, so a number column reads it without its locale: `1.234` stays 1.234 in a de-DE column. */
function fillTextOptions(cellType: { fromText: unknown }, options: unknown): unknown {
  if (cellType.fromText !== numberCellType.fromText || typeof options !== "object" || options === null) return options;
  let plain = plainOptionsOf.get(options);
  if (plain === undefined) plainOptionsOf.set(options, (plain = { ...options, format: undefined, locale: undefined }));
  return plain;
}

/** rAF-throttled auto-scroll step (px), matching `useGridInteraction`'s drag auto-scroll. */
const AUTO_SCROLL_STEP = 16;
/** Distance (px) from a viewport edge at which drag auto-scroll kicks in. */
const AUTO_SCROLL_ZONE = 24;

/** The context `processFill` receives. */
export type ProcessFillContext = {
  /** The cells the fill extends. For Ctrl/Cmd+D it is the top row, for Ctrl/Cmd+R the left column. */
  source: GridRect;
  /** The new cells the fill writes. */
  target: GridRect;
  /** The fill text for `target`, before parsing and validation. */
  cells: string[][];
  /** @deprecated Read `ctx.signal`, the second argument; removed in 3.0. */
  signal: AbortSignal;
};

/** Options for {@link useFillHandle}. */
export type UseFillHandleOptions = {
  scrollRef: RefObject<HTMLElement | null>;
  layout: InteractionLayout;
  /** Turns the whole fill feature off (handle hidden, `fillDown`/`fillRight` no-op). Default `false`; a read-only grid disables fill regardless of this option. */
  disabled?: boolean | undefined;
  /**
   * Runs before a fill writes (drag release, fill down, fill right). Return the text grid to write, which goes through each column's `fromText` and `validate` like a paste, or `false` to veto the
   * fill: nothing is written and the selection does not expand. A promise holds the fill as the `processFill` gate
   * (`useDataGridGatePending`, `gateTimeoutMs`); the selection expands and the cells write once it resolves. `ctx.signal` aborts
   * when a newer fill supersedes this one, the grid turns read-only, or the grid unmounts: pass it to the request an async `processFill` makes.
   */
  processFill?: ((payload: ProcessFillContext, ctx: GateContext) => string[][] | false | Promise<string[][] | false>) | undefined;
  /** Replaces the built-in series detector (`detectSeries`) — the add-on's default remains the built-in one. */
  detectSeries?: ((values: readonly string[]) => SeriesDescriptor | null) | undefined;
  /** This add-on's local fill-preview store — owns the in-progress drag rect (kept out of core). */
  fillStore: FillStoreApi;
};

/** Reads one cell's text value via its column's cell type `toText`, for use as a fill source. */
function cellText(s: DataGridReadState, viewRow: number, colIndex: number): string {
  const column = s.visibleColumns[colIndex];
  if (!column) return "";
  const row = rowAtViewRow(s, viewRow);
  if (row === undefined) return "";
  const cellType = s.cellTypes[column.type ?? "text"];
  if (!cellType) return "";
  // explicit TData=unknown: row's `undefined`-narrowed type ({} | null) would otherwise drive inference instead of column's own already-unknown TData.
  const value = getCellValue<unknown, typeof column>(row, column);
  const decimals = isRecord(column.options) ? column.options["decimals"] : undefined;
  if (cellType.toText !== numberCellType.toText || decimals === undefined || typeof value !== "number" || !Number.isFinite(value)) return cellType.toText(value, column.options);
  // the stored number, not the text rounded to `decimals`; 15 digits drop float noise such as 0.1 + 0.2, and `fromText` rounds each result again
  return Number.isInteger(value) ? String(value) : String(Number(value.toPrecision(15)));
}

/** The source cell the plain copy puts at strip cell (`row`, `col`): its column and stored value. */
function tiledSourceCell(
  s: DataGridReadState,
  source: GridRect,
  relativeStrip: GridRect,
  direction: FillDirection,
  row: number,
  col: number,
): { columnId: string; value: unknown } | undefined {
  const wrap = (index: number, size: number) => ((index % size) + size) % size;
  const vertical = direction === "up" || direction === "down";
  const sourceRow = vertical ? wrap(relativeStrip.y + row, source.height) : relativeStrip.y + row;
  const sourceCol = vertical ? relativeStrip.x + col : wrap(relativeStrip.x + col, source.width);
  const column = s.visibleColumns[source.x + sourceCol];
  const dataRow = rowAtViewRow(s, source.y + sourceRow);
  if (!column || dataRow === undefined) return undefined;
  return { columnId: column.id, value: getCellValue<unknown, typeof column>(dataRow, column) };
}

/** Reads `rect` as a 2D string grid via each cell type's `toText` — the fill algorithm's raw input. */
export function readRectAsText(s: DataGridReadState, rect: GridRect): string[][] {
  const out: string[][] = [];
  for (let row = rect.y; row < rect.y + rect.height; row++) {
    const line: string[] = [];
    for (let col = rect.x; col < rect.x + rect.width; col++) line.push(cellText(s, row, col));
    out.push(line);
  }
  return out;
}

/**
 * Generates the fill text for `strip` (the new cells only, absolute view coords) by extending
 * `source`: reads source text and runs `generateFill`. `processFill` sees this grid before any
 * parsing or validation. Exported for direct unit testing; not part of the public hook surface.
 */
export function generateFillText(
  s: DataGridReadState,
  source: GridRect,
  strip: GridRect,
  opts: { forceCopy?: boolean | undefined; detect?: ((values: readonly string[]) => SeriesDescriptor | null) | undefined } = {},
): string[][] {
  const sourceValues = readRectAsText(s, source);
  return generateFill(sourceValues, rectRelativeTo(strip, source), fillDirection(source, strip), opts);
}

/** The plain-copy tiling of a fill: the strip as it reads when no series continues, and where each tile comes from. */
export type PlainFill = { source: GridRect; relativeStrip: GridRect; direction: FillDirection; tiled: string[][] };

export function plainFillOf(
  s: DataGridReadState,
  source: GridRect,
  strip: GridRect,
  opts: { detect?: ((values: readonly string[]) => SeriesDescriptor | null) | undefined } = {},
): PlainFill {
  const direction = fillDirection(source, strip);
  const relativeStrip = rectRelativeTo(strip, source);
  return { source, relativeStrip, direction, tiled: generateFill(readRectAsText(s, source), relativeStrip, direction, { ...opts, forceCopy: true }) };
}

/**
 * Builds the unvalidated candidate cells for `strip` from its fill text: converts each text back
 * through its own column's `fromText`, skipping readOnly columns, rows that don't resolve, and
 * cells the text grid does not cover. With `plain`, a run that continues no series, or whose
 * column rejects a generated text, copies the stored source values instead of their text.
 * Exported for direct unit testing; not part of the public hook surface.
 */
export function buildFillCandidatesFromText(s: DataGridReadState, strip: GridRect, filled: readonly (readonly string[])[], plain?: PlainFill): BulkCandidate[] {
  const vertical = plain?.direction === "up" || plain?.direction === "down";
  // a run is the strip column of a vertical fill and the strip row of a horizontal one
  const runOf = (row: number, col: number) => (vertical ? col : row);
  const seriesRuns = new Set<number>();
  const rejectedRuns = new Set<number>();
  const entries: { row: number; col: number; viewRow: number; column: (typeof s.visibleColumns)[number]; cellType: NonNullable<(typeof s.cellTypes)[string]>; dataRow: Exclude<(typeof s.data)[number], undefined>; rowId: string; parsed: ParsedCellText }[] = [];
  let skippedHoleRows = 0;
  for (let row = 0; row < strip.height; row++) {
    const viewRow = strip.y + row;
    const dataRowIndex = dataIndexAt(s, viewRow);
    if (dataRowIndex === undefined) continue;
    const dataRow = s.data[dataRowIndex];
    if (dataRow === undefined) {
      // an unloaded hole of a lazy grid: the row is real (in viewIndex) but has no row object
      skippedHoleRows++;
      continue;
    }
    const rowId = s.getRowId(dataRow, dataRowIndex);

    for (let col = 0; col < strip.width; col++) {
      const colIndex = strip.x + col;
      const column = s.visibleColumns[colIndex];
      if (!column) continue;
      if (column.selectable === false || isColumnReadOnly(column, dataRow, s)) continue;

      const cellType = s.cellTypes[column.type ?? "text"];
      if (!cellType) continue;

      const text = filled[row]?.[col];
      if (text === undefined) continue;
      const parsed = safeFromText(cellType, text, fillTextOptions(cellType, column.options), resolveColumnValidate(column, cellType, s.labels));
      if (plain && text !== plain.tiled[row]?.[col]) seriesRuns.add(runOf(row, col));
      if (plain && text !== "" && (isRejectedText(parsed) || (!isUnparseable(parsed) && cellType.isEmpty(parsed.value)))) rejectedRuns.add(runOf(row, col));
      entries.push({ row, col, viewRow, column, cellType, dataRow, rowId, parsed });
    }
  }

  const candidates: BulkCandidate[] = entries.flatMap((entry) => {
    let { value, validate } = entry.parsed;
    if (plain) {
      const run = runOf(entry.row, entry.col);
      const rejected = rejectedRuns.has(run);
      if (rejected || !seriesRuns.has(run)) {
        const sourceCell = tiledSourceCell(s, plain.source, plain.relativeStrip, plain.direction, entry.row, entry.col);
        // a group row or an unloaded row has no value to copy, so its empty text must not clear the target
        if (!sourceCell) return [];
        if (sourceCell.columnId === entry.column.id) {
          value = sourceCell.value;
          validate = resolveColumnValidate(entry.column, entry.cellType, s.labels);
        } else if (rejected) {
          ({ value, validate } = safeFromText(entry.cellType, at(at(plain.tiled, entry.row), entry.col), fillTextOptions(entry.cellType, entry.column.options), resolveColumnValidate(entry.column, entry.cellType, s.labels)));
        }
      }
    }
    return [{ viewRowIndex: entry.viewRow, columnId: entry.column.id, value, validate, row: entry.dataRow, rowId: entry.rowId, warn: entry.column.validationMode === "warn" }];
  });
  if (skippedHoleRows > 0 && process.env.NODE_ENV !== "production") {
    warnDevOnce(
      `the fill target skipped ${skippedHoleRows} unloaded row(s) (lazy grid): unloaded cells are never filled and the selection still expands over them. Fill over a lazy grid covers loaded rows only.`,
      "[data-grid-fill]",
    );
  }
  return candidates;
}

/** The candidates and the fill text for `strip`; the composition of {@link generateFillText} and {@link buildFillCandidatesFromText}. */
export function buildFillCandidates(
  s: DataGridReadState,
  source: GridRect,
  strip: GridRect,
  opts: { forceCopy?: boolean | undefined; detect?: ((values: readonly string[]) => SeriesDescriptor | null) | undefined } = {},
): { candidates: BulkCandidate[]; filled: string[][] } {
  const filled = generateFillText(s, source, strip, opts);
  return { candidates: buildFillCandidatesFromText(s, strip, filled, plainFillOf(s, source, strip, opts)), filled };
}

/**
 * The fill resolution (accepted writes plus rejected cells) plus `generateFill`'s raw text grid.
 * `resolution` is a Promise when a filled column's schema validates asynchronously — the hook holds
 * the batch until it resolves, then applies the passing cells as one `applyCellUpdates`.
 */
export function buildFillWrites(
  s: DataGridReadState,
  source: GridRect,
  strip: GridRect,
  opts: { forceCopy?: boolean | undefined; detect?: ((values: readonly string[]) => SeriesDescriptor | null) | undefined } = {},
): { resolution: BulkResolution | Promise<BulkResolution>; filled: string[][] } {
  const { candidates, filled } = buildFillCandidates(s, source, strip, opts);
  return { resolution: resolveBulkWrites(candidates, s), filled };
}

/** Handlers for the fill-handle drag gesture and the fillDown/fillRight shortcuts. */
export type FillHandleHandlers = {
  onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
  /** mod+D: fills the selection's top row downward across the rest of the range (no-op when height <= 1). */
  fillDown: (series?: boolean) => void;
  /** mod+R: fills the selection's left column rightward across the rest of the range (no-op when width <= 1). */
  fillRight: (series?: boolean) => void;
  /** Escape: discards an in-progress drag without applying any writes; no-op when no drag is active. */
  cancelFillDrag: () => void;
};

type FillStoreApiOf = ReturnType<typeof useDataGridStoreApi>;
type FillCallbacks = Pick<UseFillHandleOptions, "processFill" | "detectSeries">;

type ProcessFillRun = { processFill: FillCallbacks["processFill"]; source: GridRect; strip: GridRect; filled: string[][]; run: GateRun };

/** Calls `processFill` on the generated text, or passes the text through without one; null when it threw, which cancels the fill. */
function runProcessFill({ processFill, source, strip, filled, run }: ProcessFillRun): { processed: ReturnType<NonNullable<FillCallbacks["processFill"]>> } | null {
  try {
    const gate = { signal: run.signal };
    return { processed: processFill ? processFill(withPayloadSignal({ source, target: strip, cells: filled }, gate), gate) : filled };
  } catch (error) {
    run.cancel();
    reportCallbackError("processFill threw, so the fill is cancelled:", error, "[data-grid-fill]");
    return null;
  }
}

type FillRunInput = {
  storeApi: FillStoreApiOf;
  callbacksRef: { current: FillCallbacks };
};

/** `s` with `rows` as its last data and view rows, so the fill can address the rows it adds at the spare row. */
function withRowsAtEnd(s: DataGridReadState, rows: readonly unknown[]): DataGridReadState {
  return { ...s, data: s.data.concat(rows), viewIndex: s.viewIndex.concat(rows.map((_, i) => s.data.length + i)) };
}

/** A check that the rows and columns of a fill still sit where they sat in `s`: a held fill addresses them by position. */
function sameFillCells(s: DataGridReadState, source: GridRect, strip: GridRect): (now: DataGridReadState) => boolean {
  const rows = [...rowsOf(source), ...rowsOf(strip)];
  const before = candidateRowIds(s, rows);
  const { x, width } = combineRects(source, strip);
  const columnIds = (of: DataGridReadState) => of.visibleColumns.slice(x, x + width).map((column) => column.id);
  const columnsBefore = columnIds(s);
  return (now) => {
    const columnsNow = columnIds(now);
    if (columnsNow.length !== columnsBefore.length || columnsNow.some((id, i) => id !== columnsBefore[i])) return false;
    const ids = candidateRowIds(now, rows);
    return ids.length === before.length && ids.every((id, i) => id === before[i]);
  };
}

type CellCoord = DataGridReadState["activeCell"];
type FillWrite = Parameters<typeof applyCellUpdatesInPlace> extends [unknown, ...infer Rest] ? Rest : never;

/** Applies processed fill text: one `applyCellUpdates` batch, held while an async schema validates, and the selection expanded over source and strip. */
function useFinishFill({ storeApi, callbacksRef }: FillRunInput) {
  const actions = useDataGridActions();
  // One counter for this add-on's fill surface: a newer fill supersedes a still-validating one.
  const guard = useBulkGeneration();
  const gates = useDataGridGateTracker();
  const heldRunRef = useRef<GateRun | null>(null);
  // `from` is the cursor when the fill started: a user who left it while the app made rows or columns keeps the cursor
  const writeFill = useCallback(
    (now: ReturnType<typeof storeApi.getState>, from: CellCoord, source: GridRect, strip: GridRect, processed: string[][], appended?: readonly unknown[]) => {
      const left = now.editing !== null || now.activeCell?.row !== from?.row || now.activeCell?.col !== from?.col;
      const write = (...[updates, options]: FillWrite) => (left ? applyCellUpdatesInPlace(storeApi, updates, options) : actions.applyCellUpdates(updates, options));
      const s = appended ? withRowsAtEnd(now, appended) : now;
      const { detectSeries } = callbacksRef.current;
      const candidates = buildFillCandidatesFromText(s, strip, processed, plainFillOf(s, source, strip, { detect: detectSeries }));

      const resolution = resolveBulkWrites(candidates, s);
      if (resolution instanceof Promise) {
        const token = guard.begin();
        const snapshot = snapshotBulkBatch(s, candidateRowIds(now, candidates));
        if (heldRunRef.current && !heldRunRef.current.aborted) gates.abortRun(heldRunRef.current, "superseded");
        const settle = holdRun(gates, heldRunRef, gates.begin("validate", fillRefused));
        void resolution.then((resolved) => {
          const latest = storeApi.getState();
          if (!settle() || fillRefused(latest) || !guard.isCurrent(token, latest, snapshot)) return;
          if (appended && latest.data.length !== now.data.length) return;
          const current = appended ? withRowsAtEnd(latest, appended) : latest;
          const applied = guard.reresolve(current, resolved.writes);
          const flashed = flashCellsFor(current, applied);
          // rejected cells are reported by the write itself (same source, after the write's emit)
          write(applied, { source: "fill", rejected: resolved.rejected, warnings: resolved.warnings, appended: appended && applied.length > 0 ? appended : undefined });
          // Pulse the cells that actually landed — the re-resolved batch, not the held one.
          actions.flashCells(flashed);
        }, settle).catch(fillThrew);
      } else {
        const flashed = flashCellsFor(s, resolution.writes);
        write(resolution.writes, { source: "fill", rejected: resolution.rejected, warnings: resolution.warnings, appended: appended && resolution.writes.length > 0 ? appended : undefined });
        actions.flashCells(flashed);
      }

      if (left) return;
      // expand selection to combineRects(source, strip): re-derive via the plain selectCell/extendTo
      // primitives (anchor at source's top-left corner, extend to the combined rect's far corner).
      const combined = combineRects(source, strip);
      actions.selectCellAt({ col: combined.x, row: combined.y });
      actions.extendToAt({ col: combined.x + combined.width - 1, row: combined.y + combined.height - 1 });
    },
    [actions, gates, guard, storeApi, callbacksRef],
  );
  // a strip that reaches past the last row first adds those rows through createRow, then writes with them as one change
  const finishFill = useCallback(
    (now: ReturnType<typeof storeApi.getState>, from: CellCoord, source: GridRect, strip: GridRect, processed: string[][]) => {
      const firstSpareRow = spareRowOf(storeApi);
      const missing = firstSpareRow === null ? 0 : strip.y + strip.height - firstSpareRow;
      if (missing <= 0) return writeFill(now, from, source, strip, processed);
      const run = gates.begin("createRow", fillRefused);
      const rows = createSpareRowsOf(storeApi, missing, "fill", run);
      if (!rows) return;
      if (!rows.some(isThenable)) return writeFill(now, from, source, strip, processed, rows);
      const settle = holdRun(gates, heldRunRef, run);
      const inPlace = sameFillCells(now, source, strip);
      void Promise.all(rows).then((resolved) => {
        const current = storeApi.getState();
        if (settle() && !fillRefused(current) && inPlace(current) && spareRowOf(storeApi) === firstSpareRow) writeFill(current, from, source, strip, processed, resolved);
      }, (error: unknown) => {
        if (settle()) reportCallbackError("createRow rejected, so the fill is cancelled:", error, "[data-grid-fill]");
      }).catch(fillThrew);
    },
    [gates, storeApi, writeFill],
  );
  // a strip that reaches past the last column first asks the app for those columns; the ones it would leave empty stay blank
  const fillStrip = useCallback(
    (now: ReturnType<typeof storeApi.getState>, source: GridRect, wanted: GridRect, processed: string[][]) => {
      const from = now.activeCell;
      const real = Math.max(0, now.visibleColumns.length - wanted.x);
      if (wanted.width <= real) return finishFill(now, from, source, wanted, processed);
      const written = processed.reduce((widest, row) => Math.max(widest, row.reduce((last, text, i) => (text === "" ? last : i + 1), 0)), 0);
      const strip = { ...wanted, width: Math.max(real, Math.min(wanted.width, written)) };
      if (strip.width === 0) return;
      if (strip.width === real) return finishFill(now, from, source, strip, processed);
      const settle = holdRun(gates, heldRunRef, gates.begin("columnAction", fillRefused));
      const inPlace = sameFillCells(now, source, source);
      void addBlankColumnsOf(storeApi, strip.x + strip.width).then((added) => {
        const current = storeApi.getState();
        if (settle() && added && !fillRefused(current) && inPlace(current)) finishFill(current, from, source, strip, processed);
      }, settle).catch(fillThrew);
    },
    [finishFill, gates, storeApi],
  );
  return { fillStrip, guard, gates, heldRunRef };
}

/**
 * Runs the shared fill pipeline: generates the fill text for `strip` (extending `source`), runs
 * `processFill` (which can rewrite or veto, and can answer with a promise), parses, validates, applies one `applyCellUpdates` batch, and expands
 * the selection to `combineRects(source, strip)`.
 *
 * With an async schema on a filled column the write batch is HELD: the selection still expands
 * right away (the gesture's own feedback, unrelated to validation), and the cells commit in one
 * batch once every validator resolves. `guard` drops that resolution when a newer fill has started
 * or the rows it targeted are gone. An async `processFill` holds the whole fill, selection included, under the same rules.
 */
function useRunFill(input: FillRunInput) {
  const { storeApi, callbacksRef } = input;
  const announce = useDataGridAnnounce();
  const { fillStrip, guard, gates, heldRunRef } = useFinishFill(input);
  return useCallback(
    (source: GridRect, strip: GridRect, opts: { forceCopy?: boolean | undefined } = {}) => {
      const s = storeApi.getState();
      const refusal = sourceRefusal(s, "fill");
      if (refusal) {
        // the handle stays live through a hold, so a refused drag says why
        if (refusal === "server-held") announce("writeHeld", 0);
        return;
      }
      // Checked before any text is built: the source is read whole, and the strip is generated whole. The store resolves the default.
      const cells = source.width * source.height + strip.width * strip.height;
      const max = s.maxWriteCells ?? Infinity;
      if (cells > max) {
        if (process.env.NODE_ENV !== "production") warnDevOnce(`fill changed nothing: it covers ${cells} cells, more than maxWriteCells (${max}). Select fewer cells, or raise maxWriteCells.`, "[data-grid-fill]");
        announce("tooManyCells", cells);
        return;
      }
      const { processFill, detectSeries } = callbacksRef.current;
      const filled = generateFillText(s, source, strip, { ...opts, detect: detectSeries });
      if (heldRunRef.current && !heldRunRef.current.aborted) gates.abortRun(heldRunRef.current, "superseded");
      const run = gates.begin("processFill", fillRefused);
      const result = runProcessFill({ processFill, source, strip, filled, run });
      if (!result) return;
      const { processed } = result;
      if (!isThenable<string[][] | false>(processed)) {
        if (Array.isArray(processed)) fillStrip(s, source, strip, processed);
        else if (processed !== false && process.env.NODE_ENV !== "production") warnDevOnce("processFill returned neither rows of text nor false, so the fill is cancelled. Return the rows, or false.", "[data-grid-fill]");
        return;
      }

      const settle = holdRun(gates, heldRunRef, run);
      const token = guard.begin();
      const snapshot = snapshotBulkBatch(s, candidateRowIds(s, [...rowsOf(source), ...rowsOf(strip)]));
      const inPlace = sameFillCells(s, source, strip);
      void processed.then(
        (final) => {
          const current = storeApi.getState();
          if (!settle() || final === false || fillRefused(current) || !guard.isCurrent(token, current, snapshot) || !inPlace(current)) return;
          fillStrip(current, source, strip, final);
        },
        (error: unknown) => {
          if (settle()) reportCallbackError("processFill rejected, so the fill is cancelled:", error, "[data-grid-fill]");
        },
      ).catch(fillThrew);
    },
    [announce, fillStrip, gates, guard, storeApi, callbacksRef, heldRunRef],
  );
}

type DragRefs = {
  dragRef: { current: { pointerId: number; source: GridRect } | null };
  rafRef: { current: number | null };
  lastPointerRef: { current: { clientX: number; clientY: number; altKey: boolean } | null };
  captureElementRef: { current: Element | null };
  documentListenersRef: { current: (() => void) | null };
};

type DragEndInput = DragRefs & { fillStore: FillStoreApi; stopLoop: () => void; runFill: ReturnType<typeof useRunFill> };

/** The end of a fill drag: a release fills the previewed strip, Escape or a cancel drops it. */
function useFillDragEnd({ fillStore, stopLoop, runFill, dragRef, lastPointerRef, captureElementRef, documentListenersRef }: DragEndInput) {
  /** Releases pointer capture and clears all drag refs/listeners/rAF loop; returns the drag that was active, if any. */
  const teardownDrag = useCallback(() => {
    const drag = dragRef.current;
    const pointerId = drag?.pointerId;
    // optional methods: jsdom elements have no pointer capture
    const captureEl = captureElementRef.current;
    if (captureEl && pointerId !== undefined && captureEl.hasPointerCapture?.(pointerId)) {
      captureEl.releasePointerCapture?.(pointerId);
    }
    captureElementRef.current = null;
    dragRef.current = null;
    lastPointerRef.current = null;
    stopLoop();
    documentListenersRef.current?.();
    documentListenersRef.current = null;
    return drag;
  }, [stopLoop, dragRef, captureElementRef, lastPointerRef, documentListenersRef]);

  const endDrag = useCallback(() => {
    const pointer = lastPointerRef.current;
    const drag = teardownDrag();
    if (!drag) return;
    const strip = fillStore.getState().fillPreview;
    fillStore.getState().setFillPreview(null);
    if (!strip) return;

    runFill(drag.source, strip, { forceCopy: pointer?.altKey === true });
  }, [fillStore, runFill, teardownDrag, lastPointerRef]);

  /** Escape mid-drag: tears down the drag and clears the preview without applying any writes. */
  const cancelFillDrag = useCallback(() => {
    const drag = teardownDrag();
    if (!drag) return;
    fillStore.getState().setFillPreview(null);
  }, [fillStore, teardownDrag]);
  return { endDrag, cancelFillDrag };
}

type DragStartInput = DragRefs & {
  scrollRef: RefObject<HTMLElement | null>;
  storeApi: FillStoreApiOf;
  disabled: boolean;
  runFrame: () => void;
  previewAtPointer: () => void;
  stopLoop: () => void;
  endDrag: () => void;
  cancelFillDrag: () => void;
};

/** The start of a fill drag on the handle: pointer capture, the frame loop, and the document listeners that end it. */
function useFillDragStart(input: DragStartInput) {
  const { scrollRef, storeApi, disabled, runFrame, previewAtPointer, stopLoop, endDrag, cancelFillDrag, dragRef, rafRef, lastPointerRef, captureElementRef, documentListenersRef } = input;
  const beginDrag = useCallback(
    (source: GridRect, pointerId: number, captureElement?: Element) => {
      dragRef.current = { pointerId, source };
      captureElementRef.current = captureElement ?? null;
      if (rafRef.current === null) rafRef.current = requestAnimationFrame(runFrame);

      if (!documentListenersRef.current) {
        const onMove = (event: PointerEvent) => {
          if (!dragRef.current || dragRef.current.pointerId !== event.pointerId) return;
          lastPointerRef.current = { clientX: event.clientX, clientY: event.clientY, altKey: event.altKey };
        };
        const onUp = (event: PointerEvent) => {
          if (!dragRef.current || dragRef.current.pointerId !== event.pointerId) return;
          if (lastPointerRef.current) {
            lastPointerRef.current.altKey = event.altKey;
            // A release in the same frame as the last move would end the drag before that move's frame runs.
            previewAtPointer();
          }
          endDrag();
        };
        const onCancel = (event: PointerEvent) => {
          if (!dragRef.current || dragRef.current.pointerId !== event.pointerId) return;
          cancelFillDrag();
        };
        const onLostCapture = (event: PointerEvent) => {
          if (event.target === captureElementRef.current) onCancel(event);
        };
        const onBlur = () => cancelFillDrag();
        document.addEventListener("pointermove", onMove);
        document.addEventListener("pointerup", onUp);
        document.addEventListener("pointercancel", onCancel);
        document.addEventListener("lostpointercapture", onLostCapture);
        window.addEventListener("blur", onBlur);
        documentListenersRef.current = () => {
          document.removeEventListener("pointermove", onMove);
          document.removeEventListener("pointerup", onUp);
          document.removeEventListener("pointercancel", onCancel);
          document.removeEventListener("lostpointercapture", onLostCapture);
          window.removeEventListener("blur", onBlur);
        };
      }
    },
    [runFrame, previewAtPointer, endDrag, cancelFillDrag, dragRef, captureElementRef, rafRef, documentListenersRef, lastPointerRef],
  );

  // An <Activity> hide mid-drag runs this cleanup and keeps the hook, so the next press must find no stale drag.
  useEffect(
    () => () => {
      documentListenersRef.current?.();
      documentListenersRef.current = null;
      dragRef.current = null;
    },
    [documentListenersRef, dragRef],
  );
  useEffect(() => stopLoop, [stopLoop]);

  return useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      if (event.button !== 0 || disabled) return;
      const s = storeApi.getState();
      if (!s.selection.current) return;
      event.preventDefault();
      event.stopPropagation();
      // preventDefault above stops the native focus move, so undo shortcuts would miss the grid
      const grid = scrollRef.current;
      const active = grid && [...grid.querySelectorAll<HTMLElement>(gridAttrSelector("active"))].find((cell) => cell.closest(GRID_ROLE_SELECTOR) === grid);
      (active ?? grid)?.focus({ preventScroll: true });
      lastPointerRef.current = { clientX: event.clientX, clientY: event.clientY, altKey: event.altKey };
      // the handle unmounts when auto-scroll moves the source out of the window; the scroll element's capture outlives it
      const captureElement = scrollRef.current ?? event.currentTarget;
      safeSetPointerCapture(captureElement, event.pointerId);
      beginDrag(s.selection.current.range, event.pointerId, captureElement);
    },
    [beginDrag, disabled, scrollRef, storeApi, lastPointerRef],
  );
}

/** mod+D and mod+R: fill the selection from its first row or column, or from its first two with `series`. */
function useFillShortcuts(disabled: boolean, storeApi: FillStoreApiOf, runFill: ReturnType<typeof useRunFill>) {
  const fillDown = useCallback((series = false) => {
    if (disabled) return;
    const range = storeApi.getState().selection.current?.range;
    if (!range || range.height <= 1) return;
    // a series seed is the first two rows, so a third row and below take the next values
    const seed = series && range.height > 2 ? 2 : 1;
    const source: GridRect = { x: range.x, y: range.y, width: range.width, height: seed };
    const strip: GridRect = { x: range.x, y: range.y + seed, width: range.width, height: range.height - seed };
    runFill(source, strip);
  }, [disabled, runFill, storeApi]);

  const fillRight = useCallback((series = false) => {
    if (disabled) return;
    const range = storeApi.getState().selection.current?.range;
    if (!range || range.width <= 1) return;
    const seed = series && range.width > 2 ? 2 : 1;
    const source: GridRect = { x: range.x, y: range.y, width: seed, height: range.height };
    const strip: GridRect = { x: range.x + seed, y: range.y, width: range.width - seed, height: range.height };
    runFill(source, strip);
  }, [disabled, runFill, storeApi]);
  return { fillDown, fillRight };
}

/**
 * Drives the fill-handle drag: pointerdown on the handle starts a document-level drag (capture +
 * rAF-throttled move + auto-scroll), live-updates
 * the add-on's local `fillStore` via `computeFillTarget` (orthogonal axis snap), and on release
 * runs the shared fill pipeline (`buildFillWrites`) as one `applyCellUpdates` batch, expanding the
 * selection to `combineRects(source, strip)`. Alt held at release forces plain-copy tiling over
 * series inference.
 */
export function useFillHandle(options: UseFillHandleOptions): FillHandleHandlers {
  const { scrollRef, layout, processFill, detectSeries, fillStore } = options;
  const disabled = options.disabled === true;
  const storeApi = useDataGridStoreApi();

  const layoutRef = useRef(layout);
  layoutRef.current = layout;
  const callbacksRef = useRef({ processFill, detectSeries });
  callbacksRef.current = { processFill, detectSeries };

  const dragRef = useRef<{ pointerId: number; source: GridRect } | null>(null);
  const rafRef = useRef<number | null>(null);
  const lastPointerRef = useRef<{ clientX: number; clientY: number; altKey: boolean } | null>(null);
  const captureElementRef = useRef<Element | null>(null);
  const documentListenersRef = useRef<(() => void) | null>(null);

  const stopLoop = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  const previewAtPointer = useCallback(() => {
    const scrollElement = scrollRef.current;
    const pointer = lastPointerRef.current;
    const drag = dragRef.current;
    if (!scrollElement || !pointer || !drag) return;
    const s = storeApi.getState();
    const blankRows = blankRowsOf(storeApi);
    const rowCount = s.viewIndex.length + blankRows;
    const blankColumns = blankColumnsOf(storeApi);
    const colCount = s.visibleColumns.length + blankColumns;
    const pointed = pointerToCoord(pointer.clientX, pointer.clientY, scrollElement, { ...layoutRef.current, blankColumnCount: blankColumns }, rowCount);
    // the spare row is one more row a fill can reach, but not while it sticks over rows further up
    const spare = blankRows === 0 && spareRowOf(storeApi) !== null;
    const overSpare = spare && pointed?.row === rowCount - 1 && scrollElement.ownerDocument.elementFromPoint(pointer.clientX, pointer.clientY)?.closest("[data-spare-row]") != null;
    const coord = overSpare && pointed ? { ...pointed, row: rowCount } : pointed;
    fillStore.getState().setFillPreview(computeFillTarget(drag.source, coord, { allowedDirections: "orthogonal", rowCount: rowCount + (spare ? 1 : 0), colCount }));
  }, [fillStore, scrollRef, storeApi]);

  const runFrame = useCallback(() => {
    const scrollElement = scrollRef.current;
    const pointer = lastPointerRef.current;
    const drag = dragRef.current;
    if (!scrollElement || !pointer || !drag) {
      rafRef.current = null;
      return;
    }
    const rect = scrollElement.getBoundingClientRect();

    if (pointer.clientY < rect.top + AUTO_SCROLL_ZONE) scrollContentBy(scrollElement, -AUTO_SCROLL_STEP);
    else if (pointer.clientY > rect.bottom - AUTO_SCROLL_ZONE) scrollContentBy(scrollElement, AUTO_SCROLL_STEP);
    const direction = layoutRef.current.direction ?? "ltr";
    const inlineStep = inlineAutoScrollStep(pointer.clientX, rect, AUTO_SCROLL_ZONE, direction);
    if (inlineStep !== 0) applyInlineScrollDelta(scrollElement, inlineStep * AUTO_SCROLL_STEP, direction);

    previewAtPointer();
    rafRef.current = requestAnimationFrame(runFrame);
  }, [previewAtPointer, scrollRef]);

  const runFill = useRunFill({ storeApi, callbacksRef });
  const dragRefs = { dragRef, rafRef, lastPointerRef, captureElementRef, documentListenersRef };
  const { endDrag, cancelFillDrag } = useFillDragEnd({ fillStore, stopLoop, runFill, ...dragRefs });
  const onPointerDown = useFillDragStart({ scrollRef, storeApi, disabled, runFrame, previewAtPointer, stopLoop, endDrag, cancelFillDrag, ...dragRefs });
  const { fillDown, fillRight } = useFillShortcuts(disabled, storeApi, runFill);

  // Stable object identity when none of the four callbacks changed — the add-on's own plugin
  // closure and DataGridRoot's context value depend on this reference, so a fresh literal here
  // would defeat that memo on every render.
  return useMemo(
    () => ({ onPointerDown, fillDown, fillRight, cancelFillDrag }),
    [onPointerDown, fillDown, fillRight, cancelFillDrag],
  );
}
