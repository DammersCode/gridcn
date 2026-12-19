import type { ViewCoord } from "../types";
import { getCellValue } from "../columns/column-helpers";
import { isColumnReadOnly } from "../store/compute";
import type { DataGridStoreState } from "../store";
import { resolveBulkWrites, type BulkCandidate, type BulkResolution } from "../validation/validate-batch";
import { createWarnOnce } from "../is-dev";
import { isThenable } from "../store/async-gate";
import { GateRun } from "../store/gate-signal";
import { exportText } from "../cell-types/display-text";
import { resolveColumnValidate } from "../cell-types/capabilities";
import { isUnparseable, parseWithHook, safeFromText, settleHookFailure, type ParsedCellText } from "../cell-types/safe-from-text";
import { dataIndexAt } from "../store/view-rows";
import { DEFAULT_MAX_WRITE_CELLS } from "../store/write-cap";
import { at, fieldOf } from "../lib/typed";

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
  const rows = tiledWidth === blockWidth ? cells : cells.map((row) => Array.from({ length: tiledWidth }, (_, c) => at(row, c % blockWidth)));
  const cappedHeight = Math.min(tiledHeight, Math.max(cells.length, Math.floor(maxCells / tiledWidth)));
  return Array.from({ length: cappedHeight }, (_, r) => at(rows, r % rows.length));
}

/**
 * Truncates a paste grid to the first rows that fit under `maxCells` (row-summed). The paste anchor
 * is the target's top-left, so the HEAD rows are kept — dropping them would silently skip the rows
 * the user intended to paste first. A first row wider than the cap is cropped to it. Below the cap the input is returned unchanged.
 */
export function truncatePasteGrid(cells: string[][], maxCells: number): string[][] {
  let total = 0;
  for (let i = 0; i < cells.length; i++) {
    const row = at(cells, i);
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
export async function settleCandidateValues(candidates: BulkCandidate[]): Promise<BulkCandidate[]> {
  const values = await Promise.all(candidates.map((candidate) => candidate.value));
  return candidates.map((candidate, i) => settleHookFailure({ ...candidate, value: values[i] }));
}

const pageWarnOnce = createWarnOnce();

// a cell type with this key keeps a cell on a paste of its own copy text that it reads back to another text
const KEEPS_OWN_PASTE = Symbol.for("gridcn.keeps-own-paste");

/** The text is the cell's own copy text, and an opted-in type (`dateTime`, whose copy text is the stored text) reads it back to another text: the paste keeps the stored value. */
function isOwnLossyText(cellType: NonNullable<DataGridStoreState["cellTypes"][string]>, column: DataGridStoreState["visibleColumns"][number], row: unknown, text: string, parsed: ParsedCellText): boolean {
  return fieldOf(cellType, KEEPS_OWN_PASTE) === true && !isUnparseable(parsed) && !isThenable(parsed.value) && exportText(cellType, parsed.value, column.options) !== text && exportText(cellType, getCellValue<unknown, typeof column>(row, column), column.options) === text;
}

export function collectPasteCandidates(s: DataGridStoreState, cells: string[][], target: ViewCoord, warnOnce = pageWarnOnce, run = new GateRun("processCellFromClipboard")): { candidates: BulkCandidate[]; pending: number } {
  const candidates: BulkCandidate[] = [];
  let pending = 0;
  const rowCount = s.viewIndex.length;
  // copy leaves action columns out, so the pasted columns land on the selectable columns only
  const targetCols = s.visibleColumns.flatMap((column, col) => (col >= target.col && column.selectable !== false ? [col] : []));

  for (let r = 0; r < cells.length; r++) {
    const viewRow = target.row + r;
    if (viewRow >= rowCount) break;
    const dataRowIndex = dataIndexAt(s, viewRow);
    if (dataRowIndex === undefined) continue;
    const row = s.data[dataRowIndex];
    if (row === undefined) continue;
    const rowId = s.getRowId(row, dataRowIndex);

    const sourceRow = at(cells, r);
    for (let c = 0; c < sourceRow.length; c++) {
      const col = targetCols[c];
      if (col === undefined) break;
      const column = s.visibleColumns[col];
      if (!column) continue;
      if (isColumnReadOnly(column, row, s)) continue;

      const cellType = s.cellTypes[column.type ?? "text"];
      if (!cellType) continue;

      const text = at(sourceRow, c);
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
