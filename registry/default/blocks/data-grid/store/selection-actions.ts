import type { GridSelection, ViewCoord } from "../types";
import { CompactSelection } from "../selection/compact-selection";
import { getCellValue } from "../columns/column-helpers";
import { at, findLastIndex } from "../lib/typed";
import {
  emptySelection,
  extendTo,
  extendSelection,
  isSelectionEmpty,
  pushRange,
  selectAllProgression,
  selectColumn as selectColumnPure,
  selectRow as selectRowPure,
} from "../selection";
import { selectCellOf } from "./compute";
import { resolveRefOrWarn } from "./data-write";
import { checkedRowIdsPatch } from "./checked-row-ids";
import { onlyRowChecked } from "./check-actions";
import { treeChecksOf } from "./checked-rows";
import { isColumnSelectable, stepRangeEdge } from "./group-positions";
import { NO_REMEMBERED_ROWS, keepsCheckedRows } from "./hidden-checked-rows";
import { isPivotColumn, pivotCellAt } from "./pivot-view";
import { rowGestureAt } from "./row-gestures";
import { isViewRowSelectable, withoutNewUnselectable } from "./selectable-rows";
import { resolveSelectionState } from "./selection-state";
import type { StoreKit } from "./store-kit";
import type { DataGridActions, DataGridStoreState } from "./types";
import { dataIndexAt } from "./view-rows";

/** Whether the cursor and ranges may land on `coord`: a press on an action column changes nothing. */
const reachable = (s: DataGridStoreState, coord: ViewCoord): boolean => {
  const column = s.visibleColumns[coord.col];
  return column === undefined || isColumnSelectable(column);
};

type CursorActions = Pick<DataGridActions, "setActiveCell" | "setActiveCellAt" | "selectCell" | "selectCellAt" | "extendTo" | "extendToAt" | "extendSelection" | "pushRange" | "pushRangeAt">;

/** The actions that move the cursor and grow or stack the cell ranges. */
export function createCursorActions({ set, get, dataWrite }: StoreKit): CursorActions {
  return {
    setActiveCell(ref) {
      if (ref === null) {
        set({ activeCell: null });
        return;
      }
      const coord = resolveRefOrWarn(dataWrite, get(), ref);
      if (coord && reachable(get(), coord)) set({ activeCell: coord });
    },
    setActiveCellAt(coord) {
      if (coord === null || reachable(get(), coord)) set({ activeCell: coord });
    },
    selectCell(ref) {
      const coord = resolveRefOrWarn(dataWrite, get(), ref);
      if (coord && reachable(get(), coord)) set({ activeCell: coord, selection: selectCellOf(get(), coord) });
    },
    selectCellAt(coord) {
      const s = get();
      if (reachable(s, coord)) set({ activeCell: coord, selection: selectCellOf(s, coord) });
    },
    extendTo(ref) {
      const coord = resolveRefOrWarn(dataWrite, get(), ref);
      if (coord) get().actions.extendToAt(coord);
    },
    extendToAt(coord) {
      if (!reachable(get(), coord)) return;
      set((s) => {
        // enableRangeSelection: false collapses any drag/shift-extend gesture to single-cell active only.
        if (!s.enableRangeSelection) return { selection: selectCellOf(s, coord), activeCell: coord };
        const selection = s.selection.current ? extendTo(s.selection, coord) : selectCellOf(s, coord);
        // extendTo falls back to a fresh anchor at `coord` when there was no prior selection.
        const activeCell = s.selection.current ? s.activeCell : coord;
        return { selection, activeCell };
      });
    },
    extendSelection(direction, opts) {
      // Bounded by the view row count, so growth stays inside the filtered display order.
      const s = get();
      if (!s.enableRangeSelection) return;
      set({
        selection: extendSelection(s.selection, direction, {
          toEdge: opts?.toEdge,
          rowCount: s.viewIndex.length,
          colCount: s.visibleColumns.length,
          stepCol: (col, dx, row) => stepRangeEdge(s, row, col, dx),
        }),
      });
    },
    pushRange(ref) {
      const coord = resolveRefOrWarn(dataWrite, get(), ref);
      if (coord) get().actions.pushRangeAt(coord);
    },
    pushRangeAt(coord) {
      if (!reachable(get(), coord)) return;
      set((s) => {
        // enableMultiRange: false makes ctrl-click behave as a plain click (no stack push).
        if (!s.enableMultiRange) return { selection: selectCellOf(s, coord), activeCell: coord };
        // pushRange moves the anchor to `coord`; keep activeCell in sync with it.
        return { selection: pushRange(s.selection, coord), activeCell: coord };
      });
    },
  };
}

type RowClickOptions = NonNullable<Parameters<DataGridActions["selectRowAt"]>[1]>;

/** The row channel after a row click, the same object when nothing changed. */
function clickedRows(selection: GridSelection, next: GridSelection): GridSelection {
  const unchanged = next.rows.equals(selection.rows);
  const rows = unchanged ? selection.rows : next.rows;
  return unchanged && next.columns.equals(selection.columns) && next.current === selection.current ? selection : { ...next, rows };
}

/** Without multi-range or range selection, ctrl-click and shift-click toggle only this row. */
function rowClickModes(s: DataGridStoreState, opts: RowClickOptions) {
  return {
    additive: opts.additive && s.enableMultiRange,
    extendFromLast: opts.extendFromLast && s.enableRangeSelection,
    from: opts.from ?? s.lastHighlightedRow ?? undefined,
  };
}

/** A row click on a grid that checks one row: a Ctrl, Cmd or Shift click also checks only the clicked row. */
function selectOnlyRowAt({ set, get, announceChecked }: StoreKit, index: number): void {
  const s = get();
  if (!isViewRowSelectable(s, index)) return;
  const only = onlyRowChecked(s, index, clickedRows(s.selection, selectRowPure(s.selection, index)), announceChecked);
  if (only) set({ ...only, lastHighlightedRow: index, rowRangeGesture: rowGestureAt(s, only.selection, index, CompactSelection.empty(), true) });
}

function selectRowAtImpl(kit: StoreKit, index: number, opts: RowClickOptions): void {
  const { set, get, announceChecked } = kit;
  const s = get();
  const { selection } = s;
  if (!s.enableRowSelection || s.pivot) return;
  if (!s.enableMultiRowSelection) return selectOnlyRowAt(kit, index);
  const { additive, extendFromLast, from } = rowClickModes(s, opts);
  if (!extendFromLast && !isViewRowSelectable(s, index) && !(additive && selection.rows.hasIndex(index))) return;
  const picked = selectRowPure(selection, index, { additive, extendFromLast, from });
  const next = extendFromLast ? { ...picked, rows: withoutNewUnselectable(s, picked.rows, selection.rows) } : picked;
  const written = clickedRows(selection, next);
  // A plain number click checks only this row, so it cannot leave every unloaded row selected.
  const ended = s.allMatching && !additive && !extendFromLast ? NO_REMEMBERED_ROWS : {};
  const checks = treeChecksOf(s);
  const tree = checks?.rowClick(s, index, additive, extendFromLast ? from : undefined);
  if (tree === null) return;
  set({
    ...tree,
    selection: tree ? { ...written, rows: tree.selection.rows } : written,
    ...(tree && checks ? checks.announce(s, tree.treeChecks) : announceChecked(s, { selection: written, ...ended })),
    ...ended,
    lastHighlightedRow: index,
    rowRangeGesture: extendFromLast ? null : rowGestureAt(s, written, index, additive ? CompactSelection.adopt(selection.rows) : CompactSelection.empty(), additive ? next.rows.hasIndex(index) : true),
  });
}

/** Whether the cell at `coord` holds no value: a missing row or column, an empty pivot cell, or an empty value of its cell type. */
function isEmptyCellAt(s: DataGridStoreState, coord: ViewCoord): boolean {
  const column = s.visibleColumns[coord.col];
  if (!column) return true;
  if (isPivotColumn(column)) return pivotCellAt(s, coord.row, column) === null;
  const dataRowIndex = dataIndexAt(s, coord.row);
  const row = dataRowIndex === undefined ? undefined : s.data[dataRowIndex];
  if (row === undefined) return true;
  const cellType = s.cellTypes[column.type ?? "text"];
  if (!cellType) return true;
  return cellType.isEmpty(getCellValue<unknown, typeof column>(row, column));
}

/** `result` with its range cut to the columns `[first, last]`: select all never reaches an action column at an edge. */
function withinColumns<R extends { selection: GridSelection }>(result: R, first: number, last: number): R {
  const current = result.selection.current;
  if (current === null) return result;
  const x = Math.max(current.range.x, first);
  const right = Math.min(current.range.x + current.range.width - 1, last);
  if (x === current.range.x && right === current.range.x + current.range.width - 1) return result;
  return { ...result, selection: { ...result.selection, current: { ...current, range: { ...current.range, x, width: Math.max(1, right - x + 1) } } } };
}

function selectAllImpl({ set, get, announceChecked }: StoreKit): void {
  const s = get();
  if (!s.enableRangeSelection || s.viewIndex.length === 0 || s.visibleColumns.length === 0) return;
  // a blank cell has no data region around it, so the first press takes every real cell
  const active = s.activeCell && s.activeCell.row < s.viewIndex.length && s.activeCell.col < s.visibleColumns.length ? s.activeCell : { col: 0, row: 0 };
  // The stage carries over only while the last selectAll's selection and activeCell are still in the store.
  const last = s.selectAllStage;
  const priorStage = last && last.selection === s.selection && last.activeCell === s.activeCell ? last.stage : null;
  const firstCol = s.visibleColumns.findIndex(isColumnSelectable);
  if (firstCol === -1) return;
  const lastCol = findLastIndex(s.visibleColumns, isColumnSelectable);
  // an action column counts as empty, so the data region stops at it
  const isEmptyAt = (coord: ViewCoord) => !isColumnSelectable(at(s.visibleColumns, coord.col)) || isEmptyCellAt(s, coord);
  const result = withinColumns(selectAllProgression(s.selection, s.viewIndex.length, s.visibleColumns.length, active, isEmptyAt, priorStage), firstCol, lastCol);
  set({
    selection: result.selection,
    ...announceChecked(s, { selection: result.selection, ...NO_REMEMBERED_ROWS }),
    ...(s.hiddenCheckedRowIds.size > 0 || s.allMatching || s.treeChecks ? NO_REMEMBERED_ROWS : {}),
    selectAllStage: { stage: result.stage, selection: result.selection, activeCell: active },
  });
}

const holdsNoSelection = (s: DataGridStoreState): boolean => isSelectionEmpty(s.selection) && s.hiddenCheckedRowIds.size === 0 && !s.allMatching && !s.treeChecks;

function setSelectionImpl({ set, get, rowIndexCache, warnedControlledSelection }: StoreKit, next: Parameters<DataGridActions["setSelection"]>[0]): void {
  const s = get();
  if (next === null) {
    if (holdsNoSelection(s)) return;
    set({ selection: emptySelection(), ...NO_REMEMBERED_ROWS, rowRangeGesture: null });
    return;
  }
  const resolved = resolveSelectionState(s, rowIndexCache, next, warnedControlledSelection);
  const cursor = resolved.activeCell !== undefined ? { activeCell: resolved.activeCell } : {};
  const tree = treeChecksOf(s)?.fromIds({ ...s, selection: resolved.grid }, new Set(next.rowIds ?? []));
  if (tree !== undefined) {
    if (tree) set({ ...tree, ...cursor });
    return;
  }
  if (resolved.grid === s.selection) return;
  set({ selection: resolved.grid, ...(isSelectionEmpty(resolved.grid) ? NO_REMEMBERED_ROWS : {}), ...cursor });
}

type SelectionActions = Pick<DataGridActions, "selectRowAt" | "selectColumnAt" | "selectAll" | "clearSelection" | "clearCellSelection" | "setCheckedRowIds" | "setSelection">;

/** The actions that select rows, columns, and every cell, and that set or clear the whole selection. */
export function createSelectionActions(kit: StoreKit): SelectionActions {
  const { set, get } = kit;
  return {
    selectRowAt: (index, opts = {}) => selectRowAtImpl(kit, index, opts),
    selectColumnAt(index, opts = {}) {
      const s = get();
      const { lastHighlightedCol, selection } = s;
      const column = s.visibleColumns[index];
      if (!s.enableColumnSelection || (column !== undefined && !isColumnSelectable(column))) return;
      const additive = opts.additive && s.enableMultiRange;
      const extendFromLast = opts.extendFromLast && s.enableRangeSelection;
      const picked = selectColumnPure(selection, index, { additive, extendFromLast, from: lastHighlightedCol ?? undefined });
      const next = keepsCheckedRows(s) ? { ...picked, rows: selection.rows } : picked;
      if (next.columns.equals(selection.columns) && next.rows.equals(selection.rows) && next.current === selection.current && lastHighlightedCol === index) return;
      set({ selection: next, lastHighlightedCol: index });
    },
    selectAll: () => selectAllImpl(kit),
    clearSelection() {
      if (holdsNoSelection(get())) return;
      set({ selection: emptySelection(), ...NO_REMEMBERED_ROWS, rowRangeGesture: null });
    },
    clearCellSelection() {
      const { selection } = get();
      if (!selection.current && selection.columns.length === 0) return;
      set({ selection: { ...emptySelection(), rows: selection.rows } });
    },
    setCheckedRowIds(ids) {
      const patch = checkedRowIdsPatch(get(), ids, kit.rowIndexCache, kit.warnStoreOnce);
      if (patch) set(patch);
    },
    setSelection: (next) => setSelectionImpl(kit, next),
  };
}
