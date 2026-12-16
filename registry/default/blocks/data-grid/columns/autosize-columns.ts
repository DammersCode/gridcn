import type { AnyColumnDef } from "../store";
import type { AutosizeOptions, CellType, SortSpec } from "../types";
import { offersSetFilter } from "../cell-types/capabilities";
import { displayText, reportTextThrow } from "../cell-types/display-text";
import { toSafeText } from "../cell-types/safe-text";
import { reportColumnOnce } from "../store/write-ack";
import { getCellValue } from "./column-helpers";
import { columnHeaderText, columnLabelText } from "./column-format-helpers";
import { CELL_PADDING_BUFFER, DEFAULT_CELL_INLINE_PADDING, measureTextWidths } from "./measure-column-text";
import { createChipRowMeasure, type ChipMetrics } from "./measure-chips";
import { clampColumnWidth } from "./resolve-column-width";
import { dataIndexOf, groupIndexAt, groupLayoutOfView } from "../store/view-rows";
import type { DataGridGroupingLabels, DataGridLabels } from "../labels";
import { isPivotColumn, pivotCellText, type PivotView } from "../store/pivot-view";
import { groupRowExpandable } from "../store/group-positions";
import { viewShapeOf } from "../store/view-shape";
import { treeIndentSteps } from "../store/feature-slots";
import { COLLAPSED } from "../store/group-state";
import type { ExpandedState, GroupLayout } from "../group-types";
// file-local declaration, so the literal below typechecks in consumers without @types/node
declare const process: { env: { NODE_ENV?: string | undefined } };

/** Default view rows sampled by one autosize pass. */
export const DEFAULT_AUTOSIZE_SAMPLE_ROWS = 1_000;
/** Hard cap on `AutosizeOptions.sampleRows` (hostile-dataset bound, with the 1,000-char cut). */
export const MAX_AUTOSIZE_SAMPLE_ROWS = 10_000;
/** Texts longer than this are cut before measuring (one 10 MB string cell must not slow a pass). */
const MAX_SAMPLE_TEXT_LENGTH = 1_000;
/** Fixed header allowance for a sorted column: `ms-1` (4px) + the size-3.5 (14px) arrow + room for a 2-digit multi-sort priority number (~10px + 2px gap). */
const SORTED_HEADER_AFFORDANCE = 30;
/** Fixed header allowance for the per-column header-menu trigger: `p-0.5` (2px per side) + a size-3.5 (14px) chevron. */
const HEADER_MENU_AFFORDANCE = 18;
/** Fixed header allowance for the header-filter button, the same size as the header-menu trigger. */
const HEADER_FILTER_AFFORDANCE = 18;
// `--grid-group-indent` falls back to 1rem; the toggle is `size-6` plus the label's `gap-1`.
const DEFAULT_GROUP_INDENT = 16;
const DEFAULT_GROUP_TOGGLE_WIDTH = 28;
// The detail toggle and its spacer are `size-6`.
const DEFAULT_DETAIL_TOGGLE_WIDTH = 24;

/** The view-shaped subset of store state the engine measures over. */
export type AutosizeState = {
  columns: readonly AnyColumnDef[];
  visibleColumns: readonly AnyColumnDef[];
  hiddenColumns: readonly string[];
  columnWidths: Record<string, number>;
  /** View (display) row order, post sort/filter — the rows the sample walks. */
  viewIndex: number[];
  data: readonly unknown[];
  /** The resolved cell-type registry (display text + value access go through the columns' types). */
  cellTypes: Record<string, CellType>;
  sortState: readonly SortSpec[];
  enableColumnResize: boolean;
  /** A consumer header-menu trigger is rendered (adds the trigger allowance to every measured header). */
  hasHeaderMenu: boolean;
  /** A header-filter button is rendered (adds its allowance to the headers of columns with a set filter). */
  hasHeaderFilter: boolean;
  /** The grid scope of the first-throw reports, shared with the sort and search path. */
  dataWrite?: object | undefined;
  /** Under pivot, the pivot rows' cell texts are measured too. */
  pivot?: PivotView | null | undefined;
  /** The locale of pivot cell text and of the chip `+N` text; default `"en-US"`. */
  locale?: string | undefined;
  /** Under pivot, the labels of the group label a pivot row shows in the `groupBy` column. */
  groupingLabels?: Pick<DataGridGroupingLabels, "rowLabel" | "empty"> | undefined;
  /** Under pivot, the group columns: a pivot row above the innermost level shows a toggle. */
  groupBy?: readonly string[] | undefined;
  /** Outside a tree view or under row grouping, no tree lead is measured. */
  groupLayout?: GroupLayout | null | undefined;
  expanded?: ExpandedState | undefined;
  /** The tree column; the first visible column when unset or not visible. */
  treeToggleColumn?: string | undefined;
  /** With `renderDetail`, the toggle column gets the width of a detail toggle on every row. */
  renderDetail?: unknown;
  detailToggleColumn?: string | undefined;
  /** The grid labels a chip cell type reads its `+N` text from. */
  labels?: DataGridLabels | undefined;
};

/** The mounted view-row window `[start, end)` (the rows the user sees), `null` when nothing is mounted. */
export type AutosizeWindow = { start: number; end: number } | null;

/** Canvas fonts for `measureText`: the body cell font and the header cell font (headers render `font-medium`, so the two differ). */
export type AutosizeFonts = {
  /** The computed `font` of one mounted body cell. */
  cellFont: string;
  /** The computed `font` of one mounted header cell. */
  headerFont: string;
  /** Total horizontal padding (px) of a mounted cell; defaults to 16. */
  cellPadding?: number | undefined;
  /** Indent (px) of one group level, `--grid-group-indent`; defaults to 16. */
  groupIndent?: number | undefined;
  /** Width (px) of a group toggle and its gap to the label; defaults to 28. */
  groupToggleWidth?: number | undefined;
  /** Width (px) of a tree toggle and its margin to the cell text; defaults to 28. */
  treeToggleWidth?: number | undefined;
  /** Width (px) of a detail toggle; defaults to 24. */
  detailToggleWidth?: number | undefined;
  /** Reads the styles of a chip and its row, only for a pass with a chip column; without it, such a column is measured as text. */
  chip?: (() => ChipMetrics) | undefined;
};

/**
 * Computes an autosize width for every target column: the widest of (header text + header
 * affordances) and (sampled cell display texts, or the chip rows of a type with `chips`) plus the cell's horizontal padding and a small buffer, clamped through
 * `clampColumnWidth`. Views only: `viewIndex` (sort/filter applied) defines what is measured and
 * lazy holes (an unloaded row) are skipped. Sample = `sampleRows` view rows
 * evenly strided across the view plus the mounted window's rows; texts are cut to
 * `MAX_SAMPLE_TEXT_LENGTH` and deduped per column before measuring.
 */
export function computeAutosizeWidths(
  state: AutosizeState,
  fonts: AutosizeFonts,
  window: AutosizeWindow,
  options?: AutosizeOptions,
): Record<string, number> {
  const { columns, visibleColumns, hiddenColumns, viewIndex, data, cellTypes, sortState, enableColumnResize, hasHeaderMenu, hasHeaderFilter } = state;
  const sampleRows = Math.min(Math.max(options?.sampleRows ?? DEFAULT_AUTOSIZE_SAMPLE_ROWS, 1), MAX_AUTOSIZE_SAMPLE_ROWS);
  const includeHeader = options?.includeHeader ?? true;

  let targets: AnyColumnDef[];
  if (options?.columnIds) {
    const byId = new Map(columns.map((column) => [column.id, column] as const));
    targets = [];
    const unknownIds: string[] = [];
    for (const id of options.columnIds) {
      const column = byId.get(id);
      if (!column) {
        unknownIds.push(id);
        continue;
      }
      if (hiddenColumns.includes(id) || !enableColumnResize || column.resizable === false) continue;
      targets.push(column);
    }
    if (unknownIds.length > 0 && process.env.NODE_ENV !== "production") console.warn(`[data-grid] autosizeColumns: unknown column ids "${unknownIds.join('", "')}"`);
  } else {
    targets = visibleColumns.filter((column) => enableColumnResize && column.resizable !== false);
  }
  if (targets.length === 0) return {};

  // sample view rows: evenly spread across the whole view, plus the last row and every mounted window row
  const count = viewIndex.length;
  const sampled = new Set<number>();
  const spread = Math.min(sampleRows, count);
  for (let k = 0; k < spread; k++) sampled.add(Math.floor((k * count) / spread));
  if (count > 0) sampled.add(count - 1);
  if (window) {
    for (let i = Math.max(window.start, 0); i < Math.min(window.end, count); i++) sampled.add(i);
  }

  const sortedColumnIds = new Set(sortState.map((spec) => spec.columnId));
  const pivotState = state.pivot ? { viewIndex, groupLayout: groupLayoutOfView(viewIndex), cellTypes, locale: state.locale ?? "en-US", pivot: state.pivot, groupBy: state.groupBy } : null;
  // Under pivot the label of a pivot row at any depth sits in the `groupBy` column, the one visible column that is not generated.
  const keyColumnId = pivotState ? visibleColumns.find((column) => !isPivotColumn(column))?.id : undefined;
  const columnById = new Map(columns.map((column) => [column.id, column] as const));
  const groupIndent = fonts.groupIndent ?? DEFAULT_GROUP_INDENT;
  const groupToggleWidth = fonts.groupToggleWidth ?? DEFAULT_GROUP_TOGGLE_WIDTH;
  const leadColumnId = (id: string | undefined) => (id !== undefined && visibleColumns.some((column) => column.id === id) ? id : visibleColumns[0]?.id);
  const treeShape = state.groupLayout === null ? viewShapeOf({ viewIndex, groupLayout: null }) : null;
  const shapeState = { viewIndex, groupLayout: null, expanded: state.expanded ?? COLLAPSED };
  const treeColumnId = treeShape ? leadColumnId(state.treeToggleColumn) : undefined;
  const detailColumnId = state.renderDetail ? leadColumnId(state.detailToggleColumn) : undefined;
  const treeToggleWidth = fonts.treeToggleWidth ?? DEFAULT_GROUP_TOGGLE_WIDTH;
  const detailToggleWidth = fonts.detailToggleWidth ?? DEFAULT_DETAIL_TOGGLE_WIDTH;
  const result: [string, number][] = [];
  let chipMetrics: ChipMetrics | undefined;
  for (const column of targets) {
    const cellType = cellTypes[column.type ?? "text"] ?? cellTypes["text"];
    if (!cellType) continue;
    const cellTexts = new Set<string>();
    const measureChipRow = fonts.chip && cellType.chips && !column.renderCell ? createChipRowMeasure(cellType, column.options, (chipMetrics ??= fonts.chip()), state.labels && { locale: state.locale ?? "en-US", labels: state.labels }) : null;
    let chipWidth = 0;
    // Data texts with a tree or detail toggle in front, keyed by the lead width.
    const ledTexts = new Map<number, Set<string>>();
    // Label texts keyed by the indent and toggle width in front of them.
    const labelTexts = new Map<number, Set<string>>();
    const groupingLabels = state.groupingLabels;
    for (const row of sampled) {
      const dataRow = dataIndexOf(viewIndex, row);
      const rowValue = dataRow === undefined ? undefined : data[dataRow];
      const pivotText = rowValue === undefined && pivotState && isPivotColumn(column) ? pivotCellText(pivotState, row, column) : undefined;
      if (pivotText) cellTexts.add(pivotText.slice(0, MAX_SAMPLE_TEXT_LENGTH));
      const groupIndex = rowValue === undefined && pivotState && groupingLabels ? groupIndexAt(viewIndex, row) : undefined;
      const node = groupIndex === undefined ? undefined : pivotState?.groupLayout?.rows[groupIndex];
      if (node && pivotState && groupingLabels && column.id === keyColumnId) {
        const owner = columnById.get(node.columnId);
        const lead = node.depth * groupIndent + (groupRowExpandable(pivotState, node) ? groupToggleWidth : 0);
        let texts = labelTexts.get(lead);
        if (!texts) labelTexts.set(lead, (texts = new Set()));
        texts.add(groupingLabels.rowLabel(owner ? columnLabelText(owner) : node.columnId, node.label || groupingLabels.empty, node.count).slice(0, MAX_SAMPLE_TEXT_LENGTH));
      }
      if (rowValue === undefined) continue; // lazy hole
      let value: unknown;
      try {
        value = getCellValue<unknown, AnyColumnDef>(rowValue, column);
      } catch (error) {
        reportColumnOnce(state.dataWrite, column, column.id, "accessorFn", error);
        continue;
      }
      const lead =
        (treeShape && column.id === treeColumnId ? treeIndentSteps(treeShape.position(shapeState, row)?.level ?? 1) * groupIndent + treeToggleWidth : 0) +
        (column.id === detailColumnId ? detailToggleWidth : 0);
      const chipRow = measureChipRow?.(value) ?? null;
      if (chipRow !== null) {
        chipWidth = Math.max(chipWidth, lead + chipRow);
        continue;
      }
      let text: string;
      try {
        text = displayText(cellType, value, column.options).slice(0, MAX_SAMPLE_TEXT_LENGTH);
      } catch (error) {
        reportTextThrow(cellType.toDisplayText ?? cellType.toText, error);
        text = toSafeText(value).slice(0, MAX_SAMPLE_TEXT_LENGTH);
      }
      if (lead > 0) {
        let led = ledTexts.get(lead);
        if (!led) ledTexts.set(lead, (led = new Set()));
        led.add(text);
      } else if (text) cellTexts.add(text);
    }
    const headerText = includeHeader
      ? columnHeaderText(column).slice(0, MAX_SAMPLE_TEXT_LENGTH)
      : "";
    const headerWidth = headerText
      ? measureTextWidths([headerText], fonts.headerFont) + (sortedColumnIds.has(column.id) ? SORTED_HEADER_AFFORDANCE : 0) + (hasHeaderMenu ? HEADER_MENU_AFFORDANCE : 0) + (hasHeaderFilter && offersSetFilter(column, cellType) ? HEADER_FILTER_AFFORDANCE : 0)
      : 0;
    // A group row paints `font-medium`, the weight of the header font.
    let cellWidth = Math.max(chipWidth, measureTextWidths([...cellTexts], fonts.cellFont));
    for (const [lead, texts] of labelTexts) cellWidth = Math.max(cellWidth, lead + measureTextWidths([...texts], fonts.headerFont));
    for (const [lead, texts] of ledTexts) cellWidth = Math.max(cellWidth, lead + measureTextWidths([...texts], fonts.cellFont));
    result.push([column.id, clampColumnWidth(column, Math.max(headerWidth, cellWidth) + (fonts.cellPadding ?? DEFAULT_CELL_INLINE_PADDING) + CELL_PADDING_BUFFER)]);
  }
  return Object.fromEntries(result);
}
