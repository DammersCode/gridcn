import type {
  ColumnPin,
  CellType,
  CompactSelectionLike,
  FilterNode,
  GridRect,
  GridSelection,
  SortSpec,
  ViewCoord,
} from "../types";
import { DEFAULT_LABELS, deepMergeLabels, defaultLabelsFor, type DataGridLabels, type DeepPartialLabels } from "../labels";
import {
  buildViewIndex,
  findSearchMatches,
  groupChildren,
  isFilterGroup,
  MAX_FILTER_GROUP_DEPTH,
  searchTextReader,
  updateViewIndex,
  type CellAccessor,
  type SearchMatch,
} from "../sort-filter";
import { forEachFilterSpec } from "../sort-filter/filter-tree";
import { withSortLocale } from "../sort-filter/sort-collator";
import { getCellValue } from "../columns/column-helpers";
import { reportColumnOnce } from "./write-ack";
import { selectCell } from "../selection/selection-ops";
import { keepsCheckedRows } from "./hidden-checked-rows";
import { carryViewShape, viewShapeOfView } from "./view-shape";
import { groupedPageSpan } from "./view-paging";
import { dataIndexOf, groupLayoutOfView, recordKeyAt, rowAtViewRow, rowIdAtViewRow } from "./view-rows";
import { computeGroupedView, type GroupingInput } from "./group-view";
import { treeHitsToView, treeLeavesOf } from "./feature-slots";
import { CompactSelection, forEachMember } from "../selection/compact-selection";
import { textAccessorFor } from "./text-accessor";
import { moveGroupBlock, moveWithinGroups, type ColumnGroupModel } from "../columns/column-groups";
import { withLogicalPin } from "../columns/column-pin";
import type { createWarnOnce } from "../is-dev";
import { warnLegacyFilterKeys, withLogicalFilter } from "../columns/legacy-filter-keys";
import { pivotCellAt, pivotTextReader } from "./pivot-view";
import { searchedColumnIds } from "./view-filters";
import type {
  AnyColumnDef,
  DataGridStoreState,
  ReadableStoreState,
  InternalSyncProps,
  SelectionChangeDetails,
} from "./types";
import { at, fieldOf } from "../lib/typed";
// file-local declaration, so the literal below typechecks in consumers without @types/node
declare const process: { env: { NODE_ENV?: string | undefined } };

/** Stable key for a search-match Set membership check: `"${viewRow}:${columnId}"`. */
export function searchMatchKey(viewRow: number, columnId: string): string {
  return `${viewRow}:${columnId}`;
}

/** Shared empty-Set identity for the no-search-active state, so `useDataGridIsSearchMatch` never allocates on the hot path. */
export const EMPTY_SEARCH_MATCH_SET: ReadonlySet<string> = new Set();

const FLASH_KEY_SEPARATOR = "\u0000";

/** Key for {@link DataGridStoreState.flashingCells}: row id plus column id, so a sort or reorder moves the pulse with its row. */
export function flashCellKey(rowId: string, columnId: string): string {
  return `${rowId}${FLASH_KEY_SEPARATOR}${columnId}`;
}

/** True when a loaded row in the old view no longer sits at its position in the next view; holes and appended rows do not count. */
export function viewRowsMoved(
  s: Pick<ReadableStoreState, "viewIndex" | "data" | "getRowId">,
  nextViewIndex: readonly number[],
  nextData: readonly unknown[],
  nextGetRowId: DataGridStoreState["getRowId"],
): boolean {
  if (nextViewIndex.length < s.viewIndex.length) return true;
  for (let viewRow = 0; viewRow < s.viewIndex.length; viewRow++) {
    const oldId = rowIdAtViewRow(s, viewRow);
    if (oldId === undefined) continue;
    const nextRowId = rowIdAtViewRow({ viewIndex: nextViewIndex, data: nextData, getRowId: nextGetRowId }, viewRow);
    if (nextRowId !== oldId) return true;
  }
  return false;
}

/** True when a visible column moves or disappears; a column appended at the end moves nothing. */
export function visibleColumnsMoved(oldColumns: readonly AnyColumnDef[], nextColumns: readonly AnyColumnDef[]): boolean {
  if (oldColumns === nextColumns) return false;
  if (nextColumns.length < oldColumns.length) return true;
  for (let i = 0; i < oldColumns.length; i++) {
    if (at(oldColumns, i).id !== at(nextColumns, i).id) return true;
  }
  return false;
}

/** The row id portion of a {@link flashCellKey}. */
export function flashKeyRowId(key: string): string {
  return key.slice(0, key.indexOf(FLASH_KEY_SEPARATOR));
}

/** The column id portion of a {@link flashCellKey}. */
export function flashKeyColumnId(key: string): string {
  return key.slice(key.indexOf(FLASH_KEY_SEPARATOR) + 1);
}

const HOLE_ROW_ID_PREFIX = "__lazy-unloaded-";

/** Placeholder row id for a hole in `data` (an unloaded lazy row) — index-derived, stable only while the hole keeps its index. */
export function holeRowId(dataRowIndex: number): string {
  return `${HOLE_ROW_ID_PREFIX}${dataRowIndex}`;
}

const holeSafeRowIds = new WeakMap<object, (row: unknown, index: number) => string>();

/** Wraps a consumer `getRowId` so an unloaded hole gets its placeholder id and the function never sees `undefined`; one wrapper per function. */
export function holeSafeRowId(getRowId: (row: unknown, index: number) => string): (row: unknown, index: number) => string {
  let wrapped = holeSafeRowIds.get(getRowId);
  if (!wrapped) {
    wrapped = (row, index) => (row === undefined ? holeRowId(index) : getRowId(row, index));
    holeSafeRowIds.set(getRowId, wrapped);
  }
  return wrapped;
}

/** Whether `rowId` is the placeholder id of an unloaded row (a hole of a lazy source). */
export function isPlaceholderRowId(rowId: string): boolean {
  return holeRowIndex(rowId) >= 0;
}

/** The data index a {@link holeRowId} placeholder encodes, or -1 when `rowId` is not a placeholder. */
export function holeRowIndex(rowId: string): number {
  if (!rowId.startsWith(HOLE_ROW_ID_PREFIX)) return -1;
  const index = Number(rowId.slice(HOLE_ROW_ID_PREFIX.length));
  return Number.isInteger(index) && index >= 0 ? index : -1;
}

/** The active cell fitted into a rebuilt view: an out-of-range coord clamps to the nearest edge, and an empty view or column set clears it. */
export function clampActiveCell(activeCell: ViewCoord | null, viewLength: number, columnCount: number): ViewCoord | null {
  if (activeCell === null) return null;
  if (viewLength === 0 || columnCount === 0) return null;
  const row = Math.min(activeCell.row, viewLength - 1);
  const col = Math.min(activeCell.col, columnCount - 1);
  return row === activeCell.row && col === activeCell.col ? activeCell : { row, col };
}

/** The selection after the cursor lands on `coord`: a single cell, with the checked rows kept unless `checkedRowsLifetime` is `'until-click'`. */
export function selectCellOf(s: Pick<DataGridStoreState, "selection" | "checkedRowsLifetime">, coord: ViewCoord): GridSelection {
  const next = selectCell(coord);
  return keepsCheckedRows(s) ? { ...next, rows: s.selection.rows } : next;
}

/** The cursor fitted into a rebuilt view: a move collapses the selection onto the clamped cell, a clear drops its current range. */
export function clampCursor(
  s: Pick<DataGridStoreState, "activeCell" | "selection">,
  viewLength: number,
  columnCount: number,
): Pick<DataGridStoreState, "activeCell"> & Partial<Pick<DataGridStoreState, "selection">> {
  const activeCell = clampActiveCell(s.activeCell, viewLength, columnCount);
  if (activeCell === s.activeCell) return { activeCell };
  if (activeCell === null) return s.selection.current === null ? { activeCell } : { activeCell, selection: { ...s.selection, current: null } };
  return { activeCell, selection: { ...selectCell(activeCell), rows: s.selection.rows, columns: s.selection.columns } };
}

/**
 * The row channel carried into a rebuilt view by record identity: each checked view row maps to its
 * data row, through `toNextDataRow` when `data` was replaced, and back into `nextViewIndex`. A
 * record that left the view leaves the channel. Returns `rows` itself when nothing moved.
 */
export function remapRowChannel(
  rows: CompactSelectionLike,
  prevViewIndex: readonly number[],
  nextViewIndex: readonly number[],
  toNextDataRow?: (prevDataRow: number) => number | undefined,
): CompactSelectionLike {
  if (rows.length === 0 || (prevViewIndex === nextViewIndex && !toNextDataRow)) return rows;
  const wanted = new Set<number | string>();
  forEachMember(rows.runs(), (viewRow) => {
    const prevRecord = recordKeyAt(prevViewIndex, viewRow);
    if (prevRecord === undefined) return;
    const nextRecord = typeof prevRecord === "number" && toNextDataRow ? toNextDataRow(prevRecord) : prevRecord;
    if (nextRecord !== undefined) wanted.add(nextRecord);
  });
  const found: number[] = [];
  for (let viewRow = 0; viewRow < nextViewIndex.length && found.length < wanted.size; viewRow++) {
    const key = recordKeyAt(nextViewIndex, viewRow);
    if (key !== undefined && wanted.has(key)) found.push(viewRow);
  }
  const next = CompactSelection.fromArray(found);
  return rows.equals(next) ? rows : next;
}

/** The column channel carried into rebuilt visible columns by column id; a column that left the view leaves the channel. */
export function remapColumnChannel(
  columns: CompactSelectionLike,
  prevVisibleColumns: readonly AnyColumnDef[],
  nextVisibleColumns: readonly AnyColumnDef[],
): CompactSelectionLike {
  if (columns.length === 0 || prevVisibleColumns === nextVisibleColumns) return columns;
  const nextIndexById = new Map(nextVisibleColumns.map((column, index) => [column.id, index] as const));
  const found: number[] = [];
  forEachMember(columns.runs(), (col) => {
    const id = prevVisibleColumns[col]?.id;
    const next = id === undefined ? undefined : nextIndexById.get(id);
    if (next !== undefined) found.push(next);
  });
  const next = CompactSelection.fromArray(found);
  return columns.equals(next) ? columns : next;
}

/**
 * Whether `rects` cover the same set of records after a view rebuild. Each covered view row maps to
 * its data row, through `toNextDataRow` when `data` was replaced, and is compared with the data row
 * the rebuilt view shows at that position. `sameRecordAt` is a cheap per-position check that
 * answers before any mapping when every covered position still shows its record.
 */
export function rectsKeepRecords(
  rects: readonly GridRect[],
  prevViewIndex: readonly number[],
  nextViewIndex: readonly number[],
  toNextDataRow?: (prevDataRow: number) => number | undefined,
  sameRecordAt?: (viewRow: number) => boolean,
): boolean {
  if (prevViewIndex === nextViewIndex && !toNextDataRow) return true;
  if (sameRecordAt && rects.every((rect) => allRowsSame(rect, sameRecordAt))) return true;
  const prevRecords = new Set<number | string | undefined>();
  const nextRecords = new Set<number | string | undefined>();
  for (const rect of rects) {
    for (let viewRow = rect.y; viewRow < rect.y + rect.height; viewRow++) {
      const prevRecord = recordKeyAt(prevViewIndex, viewRow);
      prevRecords.add(typeof prevRecord !== "number" || !toNextDataRow ? prevRecord : toNextDataRow(prevRecord));
      nextRecords.add(recordKeyAt(nextViewIndex, viewRow));
    }
  }
  if (prevRecords.size !== nextRecords.size) return false;
  for (const record of prevRecords) if (!nextRecords.has(record)) return false;
  return true;
}

/** Whether every column a range covers still shows the same column id at its position. */
export function rectsKeepColumns(
  rects: readonly GridRect[],
  prevVisibleColumns: readonly AnyColumnDef[],
  nextVisibleColumns: readonly AnyColumnDef[],
): boolean {
  if (prevVisibleColumns === nextVisibleColumns) return true;
  for (const rect of rects) {
    for (let col = rect.x; col < rect.x + rect.width; col++) {
      if (prevVisibleColumns[col]?.id !== nextVisibleColumns[col]?.id) return false;
    }
  }
  return true;
}

function allRowsSame(rect: GridRect, sameRecordAt: (viewRow: number) => boolean): boolean {
  for (let viewRow = rect.y; viewRow < rect.y + rect.height; viewRow++) if (!sameRecordAt(viewRow)) return false;
  return true;
}

export { rowIdAtViewRow, textAccessorFor };

export { cellErrorKey, clearErrorsForOps, splitCellErrorKey, EMPTY_CELL_ERRORS, mergeCellErrors, pruneCellErrors } from "./cell-errors";

export {
  applyDefaultColumnLayout, carryRuntimePins, columnFlag, completeColumnOrder, computeColumnLayout, computeVisibleColumns, defHiddenColumnIds,
  firstChangedSeedField, isColumnLayoutObject, layoutSnapshotsEqual, normalizeColumnLayout, pinsOf, sanitizeColumnLayout, type ColumnLayoutParts,
} from "./column-layout";

/** Shared empty-Set identity for the no-flash-active state, so per-row flash derivation never allocates on the common path. */
export const EMPTY_FLASHING_CELLS: ReadonlySet<string> = new Set();

/** Shared empty-Map identity for the no-search-active state; mirrors {@link EMPTY_SEARCH_MATCH_SET}. */
export const EMPTY_SEARCH_MATCH_ROWS: ReadonlyMap<number, ReadonlySet<number>> = new Map();

/**
 * One-slot memo for {@link deepMergeLabels}: `_syncProps` runs on every consumer render, but the
 * `labels` override prop is normally a stable (or absent) reference — re-merging then would hand
 * out a fresh `DataGridLabels` object every render, defeating any subscriber's `useMemo`/`useCallback`
 * keyed on label identity. Returns the previous merge result when `override` is reference-equal to
 * the last call's and `locale` is unchanged.
 */
export function memoizedMergeLabels(): (override: DeepPartialLabels | undefined, locale: string) => DataGridLabels {
  let lastOverride: DeepPartialLabels | undefined;
  let lastLocale = DEFAULT_LOCALE;
  let lastResult: DataGridLabels = DEFAULT_LABELS;
  return (override, locale) => {
    if (override === lastOverride && locale === lastLocale) return lastResult;
    lastOverride = override;
    lastLocale = locale;
    lastResult = deepMergeLabels(defaultLabelsFor(locale), override);
    return lastResult;
  };
}

/** The locale of a grid without a `locale` prop; pinned so the server and the browser format alike. */
export const DEFAULT_LOCALE = "en-US";

type WarnOnce = ReturnType<typeof createWarnOnce>;

const GRID_LOCALE = Symbol.for("gridcn.grid-locale");
type LocaleOptions = { locale?: string | undefined; format?: unknown; displayFormat?: unknown; [GRID_LOCALE]?: true | undefined };
// A cell type that always formats through Intl carries this key, so it takes the grid locale without a format option.
const FOLLOWS_GRID_LOCALE = Symbol.for("gridcn.follows-grid-locale");
const LOCALE_FORMAT_KEYS = new Map<string, "format">([["number", "format"]]);
const columnsByLocale = new WeakMap<AnyColumnDef, { key: string; resolved: AnyColumnDef }>();

/** The option a column needs before it takes the grid locale: `null` when it needs none, `undefined` when it never takes it. */
function localeTriggerOf(type: string | undefined, cellTypes: Record<string, CellType> | undefined): "format" | null | undefined {
  if (type === undefined) return undefined;
  const cellType = cellTypes?.[type];
  return type === "date" || (cellType !== undefined && fieldOf(cellType, FOLLOWS_GRID_LOCALE) === true) ? null : LOCALE_FORMAT_KEYS.get(type);
}

/**
 * `columns` with the grid `locale` merged into the `options` of `number` columns with `format`, `date` columns (which read typed text in its order), and columns of a cell type that always formats through Intl (such as `dateTime`) that set no `locale` themselves; a `number` column without `format` ignores the grid locale. A `date` column takes it for the order of typed text, and shows its display style only where `displayFormat` is set. The default locale changes nothing. A column resolved earlier is resolved again from its own `options`.
 */
export function withGridLocale(columns: readonly AnyColumnDef[], locale: string, cellTypes: Record<string, CellType> | undefined, warnOnce?: WarnOnce): readonly AnyColumnDef[] {
  let resolved: AnyColumnDef[] | null = null;
  columns.forEach((column, index) => {
    const next = resolveColumnLocale(column, locale, cellTypes, warnOnce);
    if (next === column) return;
    resolved ??= [...columns];
    resolved[index] = next;
  });
  return resolved ?? columns;
}

function resolveColumnLocale(source: AnyColumnDef, locale: string, cellTypes: Record<string, CellType> | undefined, warnOnce?: WarnOnce): AnyColumnDef {
  warnLegacyFilterKeys(source, warnOnce);
  const column = withLogicalFilter(withLogicalPin(source, warnOnce));
  const options = column.options as LocaleOptions | undefined; // column options are cell-type specific; the locale fields are read here
  const injected = options?.[GRID_LOCALE] === true;
  if (options?.locale !== undefined && !injected) return column;
  const trigger = localeTriggerOf(column.type, cellTypes);
  const wanted = trigger !== undefined && locale !== DEFAULT_LOCALE && (trigger === null || options?.[trigger] !== undefined);
  if (injected ? wanted && options.locale === locale : !wanted) return column;
  const key = wanted ? locale : "";
  const cached = columnsByLocale.get(column);
  if (cached?.key === key) return cached.resolved;
  const own: LocaleOptions = { ...options };
  delete own.locale;
  delete own[GRID_LOCALE];
  const resolved = { ...column, options: wanted ? { ...own, locale, [GRID_LOCALE]: true } : own } as AnyColumnDef; // the spread keeps every column field and replaces only options
  columnsByLocale.set(column, { key, resolved });
  return resolved;
}

/** Module-wide monotonic counter backing {@link genFilterId} — no nanoid/uuid dep for a purely-local, never-persisted id. */
let filterIdCounter = 0;

/** Generates a stable-for-this-session filter row id; counter-based (not crypto.randomUUID) so it works identically in SSR and tests without a Web Crypto polyfill. */
export function genFilterId(): string {
  filterIdCounter += 1;
  return `f${filterIdCounter}`;
}

/**
 * Backfills a missing `filterId` on any {@link FilterNode} that lacks one, at every level
 * (backward-compat: consumers can still pass plain `{columnId, operator, value}` via the controlled
 * `filterState` prop) while preserving every id that already exists, so list rendering keyed on
 * `filterId` never jitters when `_syncProps` runs again with the same logical filters. Returns the
 * input array itself when nothing is missing, so a stable prop reference stays a stable sync input.
 */
export function withFilterIds(nodes: FilterNode[], warn?: (key: string, message: string) => void): FilterNode[] {
  return fillFilterIds(nodes, 0, warn);
}

/** A group nested deeper than `MAX_FILTER_GROUP_DEPTH` drops with its rows, which also bounds every later tree walk on untrusted state. */
function fillFilterIds(nodes: FilterNode[], depth: number, warn?: (key: string, message: string) => void): FilterNode[] {
  let changed = false;
  const next: FilterNode[] = [];
  for (const node of nodes) {
    if (!isFilterGroup(node)) {
      if (node.filterId) next.push(node);
      else {
        changed = true;
        next.push({ ...node, filterId: genFilterId() });
      }
      continue;
    }
    if (depth >= MAX_FILTER_GROUP_DEPTH) {
      if (process.env.NODE_ENV !== "production") warn?.("filter depth", `a filter group nests deeper than ${MAX_FILTER_GROUP_DEPTH} levels, so the grid drops it with its rows: flatten the group`);
      changed = true;
      continue;
    }
    const children = groupChildren(node);
    const filled = fillFilterIds(children, depth + 1, warn);
    if (node.filterId && filled === children) next.push(node);
    else {
      changed = true;
      next.push({ ...node, filterId: node.filterId || genFilterId(), filters: filled });
    }
  }
  // the input is never mutated in place by the store (every update builds a new array)
  return changed ? next : nodes;
}

/** True when `a`/`b` have the same length and every element is `===`-equal at each position. */
export function sameElements(a: readonly number[], b: readonly number[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

const NO_SORTS: SortSpec[] = [];

/** The sorts a view rebuild applies: none in `"server"` mode, where the consumer's rows arrive pre-ordered. */
export function viewSorts(mode: "client" | "server", sorts: SortSpec[]): SortSpec[] {
  return mode === "server" ? NO_SORTS : sorts;
}

/**
 * Computes the row-index view (filter + sort). `prevViewIndex`, when given, is returned instead of
 * the freshly built array when the two are element-wise identical (e.g. re-applying an already-
 * applied sort) — Zustand subscribers keyed on `viewIndex` identity then skip re-rendering on a
 * no-op update. Every call site funnels through this one wrapper so the reuse applies everywhere.
 */
export function computeViewIndex(
  data: readonly unknown[],
  allColumns: readonly AnyColumnDef[],
  sortState: SortSpec[],
  filterState: readonly FilterNode[],
  prevViewIndex?: number[],
  cellTypes?: Record<string, CellType>,
  window: ViewWindow = null,
  sortLocale?: string,
  grouping?: GroupingInput | null,
  errorScope?: object,
): number[] {
  const accessor = textAccessorFor(allColumns, data, cellTypes, errorScope);
  const grouped = grouping && withSortLocale(sortLocale, () => computeGroupedView({ data, columns: allColumns, accessor, sortState, filterState, cellTypes, grouping }));
  if (grouped) return windowView(grouped, window, prevViewIndex);
  const next = withSortLocale(sortLocale, () => buildViewIndex(data.length, accessor, { sorts: sortState, filters: filterState }));
  const prevFull = prevViewIndex ? fullViewOf(prevViewIndex) : undefined;
  const full = prevFull && !viewShapeOfView(prevFull) && sameElements(next, prevFull) ? prevFull : next;
  return windowView(full, window, prevViewIndex);
}

/** The page of the view the grid shows: `pageSize` rows of the sorted and filtered list. `null` shows every row. */
export type ViewWindow = { page: number; pageSize: number } | null;

const FULL_VIEW = new WeakMap<readonly number[], number[]>();
const PAGE_START = new WeakMap<readonly number[], number>();

/** The whole sorted and filtered list behind a paged `viewIndex`; a view without a window is its own full list. */
export function fullViewOf(viewIndex: number[]): number[];
export function fullViewOf(viewIndex: readonly number[]): readonly number[];
export function fullViewOf(viewIndex: readonly number[]): readonly number[] {
  return FULL_VIEW.get(viewIndex) ?? viewIndex;
}

/** Where a paged `viewIndex` starts in its full list; 0 for a view without a window. */
export function pageStartOf(viewIndex: readonly number[]): number {
  return PAGE_START.get(viewIndex) ?? 0;
}

/** The last page that holds rows (at least 1) for `total` rows. */
export function lastPageOf(total: number, pageSize: number): number {
  return Math.max(1, Math.ceil(total / Math.max(1, pageSize)));
}

/** The page the window shows: `page` clamped into `[1, lastPage]`. */
export function effectivePage(page: number, total: number, pageSize: number): number {
  return Math.min(Math.max(1, Math.floor(page) || 1), lastPageOf(total, pageSize));
}

export function viewWindowOf(s: Pick<DataGridStoreState, "page" | "pageSize">): ViewWindow {
  return s.pageSize === null ? null : { page: s.page, pageSize: s.pageSize };
}

/** The one page size rule: a finite number >= 1 rounds down; anything else (NaN, 0, negative, Infinity, unset) is `null`, the surface's default. */
export function usablePageSize(size: number | null | undefined): number | null {
  return size != null && Number.isFinite(size) && size >= 1 ? Math.floor(size) : null;
}

/** Slices `full` to the window and remembers the full list; keeps `prev` when it already shows the same rows of the same list. */
export function windowView(full: number[], window: ViewWindow, prev?: number[]): number[] {
  if (window === null) return full;
  const size = Math.max(1, Math.floor(window.pageSize));
  const span = groupedPageSpan(full, window.page, size);
  const start = span ? span.start : (effectivePage(window.page, full.length, size) - 1) * size;
  const slice = full.slice(start, span ? span.end : start + size);
  if (prev && FULL_VIEW.get(prev) === full && sameElements(slice, prev)) return prev;
  FULL_VIEW.set(slice, full);
  PAGE_START.set(slice, start);
  carryViewShape(full, slice, start);
  return slice;
}

/**
 * Fraction of incremental view-index updates that re-derive the full {@link buildViewIndex} and
 * compare, in dev only. Sampled, so a streaming feed still runs at streaming speed while a
 * systematic divergence surfaces within a few ticks.
 */
export const INCREMENTAL_VIEW_ASSERT_RATE = 0.05;

const reportedDivergence = new WeakSet<object>();

/**
 * Maintains `prevViewIndex` across a value patch that touched `touchedRows` (data indices) without
 * re-sorting every row: each touched row is pulled out, re-tested for filter membership, and
 * binary-searched back in under the comparator chain {@link buildViewIndex} uses. Returns `null`
 * whenever the incremental path cannot prove it matches the rebuild — the caller then falls back to
 * {@link computeViewIndex}, which stays the untouched reference implementation.
 */
export function incrementalViewIndex(
  data: readonly unknown[],
  allColumns: readonly AnyColumnDef[],
  sortState: SortSpec[],
  filterState: readonly FilterNode[],
  prevViewIndex: number[],
  touchedRows: readonly number[],
  cellTypes?: Record<string, CellType>,
  sortLocale?: string,
  errorScope?: object,
): number[] | null {
  // A view longer than the data can only come from a row removal the caller failed to declare.
  if (prevViewIndex.length > data.length) return null;
  const accessor = textAccessorFor(allColumns, data, cellTypes, errorScope);
  const opts = { sorts: sortState, filters: filterState };
  const result = withSortLocale(sortLocale, () => updateViewIndex(prevViewIndex, touchedRows, accessor, opts));
  if (result.viewIndex === null) return null;
  if (process.env.NODE_ENV !== "production" && Math.random() < INCREMENTAL_VIEW_ASSERT_RATE) {
    const reference = withSortLocale(sortLocale, () => buildViewIndex(data.length, accessor, opts));
    if (!sameElements(result.viewIndex, reference)) {
      const scope = errorScope ?? allColumns;
      if (!reportedDivergence.has(scope)) {
        reportedDivergence.add(scope);
        const filterIds: string[] = [];
        forEachFilterSpec(filterState, (spec) => filterIds.push(spec.columnId));
        console.error(`[data-grid] incremental view index diverged from the full rebuild; using the rebuild. Report this as a gridcn bug with the column ids of the sorts ${JSON.stringify(sortState.map((sort) => sort.columnId))} and filters ${JSON.stringify(filterIds)}.`);
      }
      return reference;
    }
  }
  return result.viewIndex;
}

type StoreSearchOptions = DataGridStoreState["searchOptions"];

/** The search options a store starts with: case-insensitive substring. */
export const DEFAULT_SEARCH_OPTIONS: StoreSearchOptions = { matchCase: false, wholeCell: false, ignoreDiacritics: false };

/** `options` with `ignoreDiacritics`; the same object when the flag is unchanged. */
export const withIgnoreDiacritics = (options: StoreSearchOptions, ignoreDiacritics: boolean): StoreSearchOptions =>
  options.ignoreDiacritics === ignoreDiacritics ? options : { ...options, ignoreDiacritics };

/** Max search hits collected before {@link findSearchMatches} early-exits; bounds worst-case work at 100k+ rows. */
export const MAX_SEARCH_MATCHES = 1000;

/** Groups `matches` by view row into column-index Sets — see {@link DataGridStoreState.searchMatchRows}. */
export function buildSearchMatchRows(matches: readonly SearchMatch[], visibleColumns: readonly AnyColumnDef[]): ReadonlyMap<number, ReadonlySet<number>> {
  if (matches.length === 0) return EMPTY_SEARCH_MATCH_ROWS;
  const colIndexById = new Map(visibleColumns.map((c, i) => [c.id, i] as const));
  const rows = new Map<number, Set<number>>();
  for (const match of matches) {
    const col = colIndexById.get(match.columnId);
    if (col === undefined) continue;
    let cols = rows.get(match.row);
    if (!cols) rows.set(match.row, (cols = new Set()));
    cols.add(col);
  }
  return rows;
}

/** What a search reads; `dataWrite` scopes the once-per-grid reports of a throwing column function. */
export type SearchSource = Pick<DataGridStoreState, "data" | "columns" | "viewIndex" | "visibleColumns" | "searchText" | "cellTypes" | "searchOptions" | "locale" | "getRowId"> & { dataWrite?: object | undefined };

/** Recomputes `searchMatches`/`searchMatchSet`/`searchMatchRows`/`searchMatchesCapped` of `base` with the fields of `next` in place of its own; empty state when the search text is blank. */
export function computeSearchMatches(base: SearchSource, next?: Partial<SearchSource>): Pick<DataGridStoreState, "searchMatches" | "searchMatchSet" | "searchMatchRows" | "searchMatchesCapped"> {
  if ((next?.searchText ?? base.searchText).trim() === "") {
    return { searchMatches: [], searchMatchSet: EMPTY_SEARCH_MATCH_SET, searchMatchRows: EMPTY_SEARCH_MATCH_ROWS, searchMatchesCapped: false };
  }
  const { data, columns, viewIndex, visibleColumns, searchText, cellTypes, searchOptions, locale, getRowId, dataWrite } = next ? { ...base, ...next } : base;
  const dataAccessor = textAccessorFor(columns, data, cellTypes, dataWrite);
  // A paged grid searches its whole view: `searchMatches` rows are full-view rows, and the highlight lookups below are page rows.
  const searched = fullViewOf(viewIndex);
  const pageStart = pageStartOf(viewIndex);
  const leaves = treeLeavesOf(searched);
  // A closed tree parent hides rows that the search still finds.
  const rows = leaves !== null && leaves.length !== searched.length ? leaves : searched;
  // viewRow is always < rows.length (findSearchMatches iterates 0..rows.length)
  const readSearchText = searchTextReader(dataAccessor);
  const pivotText = pivotTextReader(rows, visibleColumns, cellTypes ?? {}, locale);
  const viewAccessor: CellAccessor = {
    getText: (viewRow, columnId) => pivotText(viewRow, columnId) ?? dataAccessor.getText(dataIndexOf(rows, viewRow) ?? -1, columnId),
    getSearchText: (viewRow, columnId) => pivotText(viewRow, columnId) ?? readSearchText(dataIndexOf(rows, viewRow) ?? -1, columnId),
    getValue: (viewRow, columnId) => dataAccessor.getValue?.(dataIndexOf(rows, viewRow) ?? -1, columnId),
    filterMatch: (columnId, operator) => dataAccessor.filterMatch?.(columnId, operator),
    // Only over a flat view of every row, so no row is read that the cell-by-cell scan leaves out.
    searchRows:
      rows.length !== data.length || groupLayoutOfView(rows) !== null || rows !== searched
        ? undefined
        : (columnIds, test, viewRows) => {
            const mark = new Uint8Array(data.length);
            for (const viewRow of viewRows) mark[at(rows, viewRow)] = 1;
            // data order, not view order: a sorted view would jump through memory once per column
            const dataRows: number[] = [];
            for (let row = 0; row < mark.length; row++) if (mark[row] === 1) dataRows.push(row);
            for (const row of dataAccessor.searchRows?.(columnIds, test, dataRows) ?? dataRows) mark[row] = 2;
            return viewRows.filter((viewRow) => mark[at(rows, viewRow)] === 2);
          },
  };
  const scanned = findSearchMatches(
    rows.length,
    viewAccessor,
    searchText,
    searchedColumnIds(visibleColumns),
    MAX_SEARCH_MATCHES + 1,
    searchOptions,
  );
  for (const match of scanned) {
    const dataIndex = dataIndexOf(rows, match.row);
    if (dataIndex !== undefined && data[dataIndex] !== undefined) match.rowId = getRowId(data[dataIndex], dataIndex);
  }
  if (rows !== searched) treeHitsToView(scanned, searched);
  const searchMatchesCapped = scanned.length > MAX_SEARCH_MATCHES;
  const searchMatches = searchMatchesCapped ? scanned.slice(0, MAX_SEARCH_MATCHES) : scanned;
  const onPage = searched === viewIndex && rows === searched ? searchMatches : searchMatches.filter((m) => m.row >= pageStart && m.row < pageStart + viewIndex.length).map((m) => ({ ...m, row: m.row - pageStart }));
  const searchMatchSet = new Set(onPage.map((m) => searchMatchKey(m.row, m.columnId)));
  const searchMatchRows = buildSearchMatchRows(onPage, visibleColumns);
  return { searchMatches, searchMatchSet, searchMatchRows, searchMatchesCapped };
}

const DEFAULT_SORTING_ORDER: readonly (SortSpec["direction"] | null)[] = ["asc", "desc", null];

/** The entry after `current` in `order` (default asc, desc, none); an unsorted column counts as `null`, and a state outside `order` takes its first entry. */
export function nextDirection(current: SortSpec["direction"] | undefined, order: readonly (SortSpec["direction"] | null)[] = DEFAULT_SORTING_ORDER): SortSpec["direction"] | null {
  const cycle = order.length > 0 ? order : DEFAULT_SORTING_ORDER;
  const at = cycle.indexOf(current ?? null);
  return (at === -1 || at + 1 === cycle.length ? cycle[0] : cycle[at + 1]) ?? null;
}

/**
 * Additive (shift-click) toggle: cycles the column's direction in place when it's
 * already part of the multi-sort, preserving its priority; only newly-sorted
 * columns are appended. Matches spreadsheet multi-sort semantics.
 */
export function toggleSortAdditive(sortState: SortSpec[], columnId: string, direction: SortSpec["direction"] | null): SortSpec[] {
  const index = sortState.findIndex((sort) => sort.columnId === columnId);
  if (index === -1) {
    return direction === null ? sortState : [...sortState, { columnId, direction }];
  }
  if (direction === null) return sortState.filter((sort) => sort.columnId !== columnId);
  return sortState.map((sort, i) => (i === index ? { columnId, direction } : sort));
}

/** Resolves a column's readOnly flag/predicate against its data row. A column with neither `setValue` nor `accessorKey` (accessorFn-only, display computed) has no write path, so it's readOnly by construction — fill/paste/delete skip it instead of crashing in setCellValue. A predicate that throws makes the cell read-only and reports its first throw once per grid and column: pass the store `state`, whose `dataWrite` is the grid scope. */
export function isColumnReadOnly(column: AnyColumnDef, row: unknown, state: object): boolean {
  if (!column.setValue && !column.accessorKey) return true;
  const { readOnly } = column;
  if (typeof readOnly !== "function") return Boolean(readOnly);
  try {
    return readOnly.call(column, row);
  } catch (error) {
    const grid = fieldOf(state, "dataWrite");
    reportColumnOnce(typeof grid === "object" && grid !== null ? grid : undefined, readOnly, column.id, "readOnly", error);
    return true;
  }
}

/** Clamps `n` into `[0, max]`; `max < 0` (empty view) clamps to 0. */
export function clampIndex(n: number, max: number): number {
  return Math.max(0, Math.min(n, Math.max(0, max)));
}

/** Which pin zone a column belongs to, for reorder zone-containment (pinned columns reorder only within their pin zone). */
export function pinZone(column: AnyColumnDef | undefined): ColumnPin | "middle" {
  return column?.pin ?? "middle";
}

/**
 * Computes the next `columnOrder` id array moving `id` to sit immediately before/after `targetId`.
 * Returns the input `orderedIds` unchanged (by reference) when the move is a no-op or crosses pin
 * zones (pinned columns only reorder within their own zone — a cross-zone drop target is ignored).
 */
export function reorderColumnIds(
  orderedIds: readonly string[],
  columns: readonly AnyColumnDef[],
  id: string,
  targetId: string,
  position: "before" | "after",
  groups?: ColumnGroupModel | null,
): readonly string[] {
  if (id === targetId) return orderedIds;
  const byId = new Map(columns.map((c) => [c.id, c] as const));
  if (pinZone(byId.get(id)) !== pinZone(byId.get(targetId))) return orderedIds;
  if (groups) return moveWithinGroups(orderedIds, groups, id, targetId, position) ?? orderedIds;

  const withoutId = orderedIds.filter((c) => c !== id);
  const targetIndex = withoutId.indexOf(targetId);
  if (targetIndex === -1) return orderedIds;
  const insertAt = position === "before" ? targetIndex : targetIndex + 1;
  return [...withoutId.slice(0, insertAt), id, ...withoutId.slice(insertAt)];
}

/**
 * Moves group `groupId` as one block next to `targetId`. Returns `orderedIds` unchanged when the
 * move leaves the group's parent, drops onto the group itself, or its members and the target sit
 * in different pin zones.
 */
export function reorderGroupBlock(
  orderedIds: readonly string[],
  columns: readonly AnyColumnDef[],
  groups: ColumnGroupModel,
  groupId: string,
  targetId: string,
  position: "before" | "after",
): readonly string[] {
  const byId = new Map(columns.map((c) => [c.id, c] as const));
  const zone = pinZone(byId.get(targetId));
  const members = orderedIds.filter((id) => groups.paths.get(id)?.includes(groupId));
  if (members.length === 0 || members.some((id) => pinZone(byId.get(id)) !== zone)) return orderedIds;
  return moveGroupBlock(orderedIds, groups, groupId, targetId, position) ?? orderedIds;
}

/**
 * Reads raw cell VALUES (not clipboard text — no `toText`/`processCellForClipboard`) over `rect`
 * from `s`, view-row-major. Shared by `onSelectionChange`'s `details.getValues()` and
 * {@link readSelectionValues}; mirrors clipboard's `serializeRect`/`serializeRowSlice` read path
 * (same `getCellValue` per cell) but stops short of text serialization. A hole (unresolvable
 * column or data row — e.g. a lazy-loading skeleton row) reads as `undefined`, matching how
 * `getCellValue` itself treats a missing row.
 */
export function getRangeValues(s: DataGridStoreState, rect: GridRect): unknown[][] {
  const out: unknown[][] = [];
  for (let viewRow = rect.y; viewRow < rect.y + rect.height; viewRow++) {
    const row = rowAtViewRow(s, viewRow);
    const cells: unknown[] = [];
    for (let col = rect.x; col < rect.x + rect.width; col++) {
      const column = s.visibleColumns[col];
      const pivotCell = pivotCellAt(s, viewRow, column);
      cells.push(pivotCell !== undefined ? pivotCell : !column || row === undefined ? undefined : getCellValue<unknown, typeof column>(row, column));
    }
    out.push(cells);
  }
  return out;
}

/**
 * Row ids for every selected row, in view order, across BOTH selection channels: the row channel
 * (marker checkboxes) and any cell range, including the ctrl-click `rangeStack` — the same union
 * `useDataGridIsRowSelected` reports per row (the row highlight). The marker checkboxes show the row channel only.
 */
export function getSelectedRowIds(s: DataGridStoreState): string[] {
  const checks = s.treeChecks;
  const out: string[] = checks ? [...checks.checkedIds] : [];
  const current = s.selection.current;
  const inRange = (viewRow: number) => {
    if (!current) return false;
    const inRect = (r: GridRect) => viewRow >= r.y && viewRow < r.y + r.height;
    return inRect(current.range) || current.rangeStack.some(inRect);
  };
  for (let viewRow = 0; viewRow < s.viewIndex.length; viewRow++) {
    // With a tree check rule the row channel holds the view rows of the checked set, which `out` already lists.
    const checked = s.selection.rows.hasIndex(viewRow);
    if (checks ? checked || !inRange(viewRow) : !checked && !inRange(viewRow)) continue;
    const dataRowIndex = dataIndexOf(s.viewIndex, viewRow);
    if (dataRowIndex === undefined) continue;
    const row = s.data[dataRowIndex];
    if (row !== undefined) out.push(s.getRowId(row, dataRowIndex));
  }
  return out;
}

/** Builds the `details` argument passed to `onSelectionChange`; see {@link SelectionChangeDetails}. */
export function makeSelectionChangeDetails(getSnapshot: () => DataGridStoreState, phase: SelectionChangeDetails["phase"] = "end"): SelectionChangeDetails {
  return {
    phase,
    getValues() {
      const s = getSnapshot();
      const range = s.selection.current?.range;
      return range ? getRangeValues(s, range) : [];
    },
    getRowIds() {
      return getSelectedRowIds(getSnapshot());
    },
  };
}

type ModeProps = Pick<InternalSyncProps, "sortMode" | "filterMode" | "totalRowCount">;

/** A grid whose `data` is a window of a larger result (`totalRowCount`) cannot sort it locally without being wrong, so the window defaults to the server. */
export function resolveSortMode(props: ModeProps): "client" | "server" {
  return props.sortMode ?? (props.totalRowCount !== undefined ? "server" : "client");
}

export function resolveFilterMode(props: ModeProps): "client" | "server" {
  return props.filterMode ?? (props.totalRowCount !== undefined ? "server" : "client");
}
