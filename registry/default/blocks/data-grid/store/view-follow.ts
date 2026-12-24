import type { CompactSelectionLike } from "../types";
import { selectCell as selectCellPure } from "../selection";
import { warnDev } from "../is-dev";
import { clampCursor, rectsKeepColumns, rectsKeepRecords, remapColumnChannel, remapRowChannel } from "./compute";
import { MAX_HIDDEN_CHECKED_ROWS, carryCheckedRows, hiddenCheckedRowsActive, windowModeActive } from "./hidden-checked-rows";
import { followRange } from "./follow-range";
import { viewRowOfDataIndex, type RowIndexCache } from "./row-index";
import { dataIndexAt, dataIndexOf, recordKeyAt, viewRowOfGroupId } from "./view-rows";
import { viewRowOfSurvivingParent } from "./view-shape";
import { isBlankColumn } from "./blank-columns";
import { editsSpareDraft, followSpareRow } from "./spare-row-view";
import { isDataRowSelectable } from "./selectable-rows";
import type { AnyColumnDef, DataGridStoreState } from "./types";
import { treeChecksOf } from "./checked-rows";
// file-local declaration, so the literal below typechecks in consumers without @types/node
declare const process: { env: { NODE_ENV?: string | undefined } };

/** The row channel and the rebuilt view it moves into; `sameRecords` keeps data indices as identity. */
export type CarryRowsInput = {
  rows: CompactSelectionLike;
  viewIndex: readonly number[];
  data: readonly unknown[];
  getRowId: (row: unknown, index: number) => string;
  sameRecords: boolean;
  visibleOnly: () => CompactSelectionLike;
};

/** One store's view-follow helpers: they carry the open edit, the cursor, and the selection into a rebuilt view. */
export function createViewFollow(rowIndexCache: RowIndexCache, warnHiddenCheckedIgnored: (reason: string) => void) {
  let warnedHiddenCheckedCap = false;
  /**
   * Runs after every viewIndex/visibleColumns rebuild: re-anchor an open edit to the new view
   * position of its rowId/columnId (the draft survives the move), and move `activeCell` and the
   * selection with it when they sat on the edit cell (a multi-cell range collapses to that cell).
   * When the row or column left the view, cancel — the typed value is dropped, never written into
   * a hidden row. Keeps object identity when nothing moved.
   * `data` must be the array `viewIndex` indexes; a consumer swap passes the incoming array.
   */
  const remapEditing = (
    s: DataGridStoreState,
    viewIndex: readonly number[],
    visibleColumns: readonly AnyColumnDef[],
    data: readonly unknown[] = s.data,
    getRowId: (row: unknown, index: number) => string = s.getRowId,
  ): Partial<DataGridStoreState> => {
    const editing = s.editing;
    if (!editing) return {};
    const onDraft = editsSpareDraft(s, editing);
    const dataRowIndex = onDraft ? undefined : rowIndexCache.resolveOne(data, getRowId, editing.rowId);
    // a draft is no data row yet: it keeps its distance to the last row
    const viewRow = onDraft ? editing.coord.row + viewIndex.length - s.viewIndex.length : dataRowIndex === undefined ? -1 : viewRowOfDataIndex(viewIndex, dataRowIndex);
    const viewCol = visibleColumns.findIndex((column) => column.id === editing.columnId);
    const onEditCell =
      s.activeCell !== null && s.activeCell.row === editing.coord.row && s.activeCell.col === editing.coord.col;
    const anchor = s.selection.current?.cell;
    const anchoredOnEditCell = onEditCell && anchor !== undefined && anchor.row === editing.coord.row && anchor.col === editing.coord.col;
    if (viewRow === -1 || viewCol === -1) {
      return {
        editing: null,
        editingError: null,
        ...(onDraft ? { spareDraft: null } : {}),
        ...(onEditCell ? { activeCell: null } : {}),
        ...(anchoredOnEditCell ? { selection: { ...s.selection, current: null } } : {}),
      };
    }
    if (viewRow === editing.coord.row && viewCol === editing.coord.col) return {};
    const moved = { col: viewCol, row: viewRow };
    return {
      editing: { ...editing, coord: moved },
      ...(onEditCell ? { activeCell: moved } : {}),
      ...(anchoredOnEditCell ? { selection: { ...selectCellPure(moved), rows: s.selection.rows, columns: s.selection.columns } } : {}),
    };
  };
  /** The active cell's coord in a rebuilt view, anchored to ids so a rebuild never moves it onto another record; `undefined` makes the caller clamp. */
  const followActiveCell = (
    s: DataGridStoreState,
    viewIndex: readonly number[],
    visibleColumns: readonly AnyColumnDef[],
    data: readonly unknown[],
    toNextDataRow: ((prevDataRow: number) => number | undefined) | undefined,
    sameRecordAt: ((viewRow: number) => boolean) | undefined,
  ): DataGridStoreState["activeCell"] | undefined => {
    const active = s.activeCell;
    if (active === null) return null;
    const prevRecord = recordKeyAt(s.viewIndex, active.row);
    const columnId = s.visibleColumns[active.col]?.id;
    const inBlankColumn = isBlankColumn(s, active.col);
    if (prevRecord === undefined || (columnId === undefined && !inBlankColumn)) return undefined;
    let row = active.row;
    if (typeof prevRecord === "string") {
      row = viewRowOfGroupId(viewIndex, prevRecord);
      // A server group row whose block unloaded leaves a hole at its index, and the next load fills it with the same group.
      const at = dataIndexOf(viewIndex, active.row);
      if (row === -1 && at !== undefined && data[at] === undefined) row = active.row;
    } else if (sameRecordAt ? !sameRecordAt(active.row) : dataIndexOf(viewIndex, active.row) !== prevRecord) {
      const nextDataRow = toNextDataRow ? toNextDataRow(prevRecord) : prevRecord;
      row = nextDataRow === undefined ? -1 : viewRowOfDataIndex(viewIndex, nextDataRow);
    }
    if (row === -1) row = viewRowOfSurvivingParent(s.viewIndex, active.row, viewIndex);
    const col = inBlankColumn || visibleColumns[active.col]?.id === columnId ? active.col : visibleColumns.findIndex((column) => column.id === columnId);
    if (row === -1 || col === -1) return undefined;
    return row === active.row && col === active.col ? active : { row, col };
  };
  /** The row channel and the hidden set carried into a rebuilt view; `visibleOnly` computes the channel when the hidden set is off. */
  const carryRows = (s: DataGridStoreState, next: CarryRowsInput): { rows: CompactSelectionLike; hiddenCheckedRowIds: ReadonlySet<string>; allMatching: boolean; treeChecks?: DataGridStoreState["treeChecks"] | undefined } => {
    const { rows, viewIndex, data, getRowId, sameRecords, visibleOnly } = next;
    const tree = treeChecksOf({ checkSubtree: s.checkSubtree, viewIndex })?.carry(s, { data, viewIndex, getRowId });
    if (tree) {
      return { rows: tree.selection.rows, hiddenCheckedRowIds: s.hiddenCheckedRowIds, allMatching: s.allMatching, treeChecks: tree.treeChecks };
    }
    if (!hiddenCheckedRowsActive(s)) return { rows: visibleOnly(), hiddenCheckedRowIds: s.hiddenCheckedRowIds, allMatching: s.allMatching };
    const selectableSource = { data, getRowId, isRowSelectable: s.isRowSelectable, dataWrite: s.dataWrite };
    const carried = carryCheckedRows({
      rows,
      hidden: s.hiddenCheckedRowIds,
      prevData: s.data,
      prevViewIndex: s.viewIndex,
      prevGetRowId: s.getRowId,
      nextData: data,
      nextGetRowId: getRowId,
      nextViewIndex: viewIndex,
      resolveNextRowIds: () => rowIndexCache.resolve(data, getRowId),
      sameRecords,
      windowMode: windowModeActive(s),
      allMatching: s.allMatching,
      isSelectable: s.isRowSelectable && s.selectableFilter && ((dataIndex) => isDataRowSelectable(selectableSource, dataIndex)),
    });
    if (process.env.NODE_ENV !== "production" && carried.lazy) warnHiddenCheckedIgnored("while the grid holds unloaded rows (a lazy source)");
    if (carried.capped && !warnedHiddenCheckedCap) {
      warnedHiddenCheckedCap = true;
      if (process.env.NODE_ENV !== "production") warnDev(
        s.allMatching && !carried.allMatching
          ? `select all matching is cleared: more than ${MAX_HIDDEN_CHECKED_ROWS} rows were excluded`
          : `remembered checked rows are capped at ${MAX_HIDDEN_CHECKED_ROWS}; the rest are dropped`,
      );
    }
    return { rows: carried.lazy ? visibleOnly() : carried.rows, hiddenCheckedRowIds: carried.hidden, allMatching: carried.allMatching };
  };
  /**
   * The cursor, the open edit, and the selection carried into a rebuilt view. `sameRecords` keeps
   * data indices as identity (no `data` swap, or our own echo); otherwise records map by rowId, and
   * a duplicated rowId resolves to the first row with that id. The active cell follows its record and
   * column; a record whose group left moves to the nearest parent group that stays, and only an active cell
   * that finds neither clamps. The row channel follows its records, the
   * column channel its column ids. A range follows its rows while those left sit next to each other,
   * and an active cell whose row is gone moves to the nearest one. Otherwise, and when its columns change, the
   * range collapses onto the followed active cell; a clamp that moves the cursor collapses onto it, and a clamp
   * in place drops the range, so a row operation never reaches a record nobody selected.
   */
  const followView = (
    s: DataGridStoreState,
    viewIndex: readonly number[],
    visibleColumns: readonly AnyColumnDef[],
    data: readonly unknown[] = s.data,
    getRowId: (row: unknown, index: number) => string = s.getRowId,
    sameRecords = data === s.data,
  ): Partial<DataGridStoreState> => {
    const toNextDataRow = sameRecords
      ? undefined
      : (prevDataRow: number) => {
          const row = s.data[prevDataRow];
          // An unloaded row has no record yet; a page load fills the same index.
          if (row === undefined) return prevDataRow < data.length ? prevDataRow : undefined;
          return rowIndexCache.resolve(data, getRowId).get(s.getRowId(row, prevDataRow));
        };
    const current = s.selection.current;
    const sameRecordAt = toNextDataRow
      ? (viewRow: number) => {
          const prevDataRow = dataIndexAt(s, viewRow);
          const nextDataRow = dataIndexOf(viewIndex, viewRow);
          if (prevDataRow === undefined || nextDataRow === undefined) return false;
          const prevRow = s.data[prevDataRow];
          const nextRow = data[nextDataRow];
          return prevRow !== undefined && nextRow !== undefined && s.getRowId(prevRow, prevDataRow) === getRowId(nextRow, nextDataRow);
        }
      : undefined;
    const editRemap = remapEditing(s, viewIndex, visibleColumns, data, getRowId);
    const rects = current ? [current.range, ...current.rangeStack] : [];
    const columnsKept = rectsKeepColumns(rects, s.visibleColumns, visibleColumns);
    const recordsKept = rectsKeepRecords(rects, s.viewIndex, viewIndex, toNextDataRow, sameRecordAt);
    const moved = columnsKept && !recordsKept && !editRemap.selection ? followRange(s, { viewIndex, data, toNextDataRow }) : null;
    const followed = moved ? moved.activeCell : followActiveCell(s, viewIndex, visibleColumns, data, toNextDataRow, sameRecordAt);
    const clamped = followed === undefined ? clampCursor(s, viewIndex.length, visibleColumns.length) : undefined;
    const clampedSelection = clamped?.selection;
    let base: DataGridStoreState["selection"] = editRemap.selection ?? clampedSelection ?? s.selection;
    if (moved) {
      base = { ...base, current: moved.current };
    } else if (!editRemap.selection && !clampedSelection && current) {
      const rangeKept = recordsKept && columnsKept;
      const anchorOnCursor = s.activeCell !== null && current.cell.row === s.activeCell.row && current.cell.col === s.activeCell.col;
      if (!rangeKept) {
        base = followed ? { ...selectCellPure(followed), rows: base.rows, columns: base.columns } : { ...base, current: null };
      } else if (followed && followed !== s.activeCell && anchorOnCursor) {
        base = { ...base, current: { ...current, cell: followed } };
      }
    }
    const carried = carryRows(s, { rows: base.rows, viewIndex, data, getRowId, sameRecords, visibleOnly: () => remapRowChannel(base.rows, s.viewIndex, viewIndex, toNextDataRow) });
    const { rows, hiddenCheckedRowIds, allMatching, treeChecks } = carried;
    const columns = remapColumnChannel(base.columns, s.visibleColumns, visibleColumns);
    const selection = rows === base.rows && columns === base.columns ? base : { ...base, rows, columns };
    return followSpareRow(s, { viewIndex, visibleColumns }, {
      ...(clamped ?? { activeCell: followed ?? null }),
      ...editRemap,
      ...(selection === s.selection ? {} : { selection }),
      ...(hiddenCheckedRowIds === s.hiddenCheckedRowIds ? {} : { hiddenCheckedRowIds }),
      ...(allMatching === s.allMatching ? {} : { allMatching }),
      ...(treeChecks !== undefined ? { treeChecks } : s.checkSubtree ? { treeChecks: s.treeChecks } : s.treeChecks ? { treeChecks: null } : {}),
    });
  };
  return { remapEditing, carryRows, followView };
}
