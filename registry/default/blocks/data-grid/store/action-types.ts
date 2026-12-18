import type { ColumnOrderResult } from "./column-order";
import type { ExpandedState, GroupActionResult, PivotSpec } from "../group-types";
import type { CellRef, ViewCoord, AutosizeOptions, ColumnLayout, ColumnPin, DataChange, ReadonlyRow, FilterJoinOperator, FilterNode, GridBulkValidationError, SelectionState, SearchOptions, SortSpec } from "../types";
import type { ExtendDirection, SelectLineOptions } from "../selection";
import type { CellPatch, RowPatch, UpdateCellsOptions, UpdateCellsVerdict } from "./update-cells-types";

/** The result of `actions.selectAllMatching()`. */
export type SelectAllMatchingResult = { ok: true } | { ok: false; reason: "disabled" | "needs-across-filters" | "needs-total-row-count" | "server-held" | "too-many-checks" };

/** Options of the `selectRowAt` and `selectColumnAt` actions. */
export type SelectLineActionOptions = SelectLineOptions;

/** One rowId+columnId target, addressed the same STABLE-ROW-ID way as {@link CellPatch} (no `value` — used only to name a cell for {@link DataGridActions.setCellErrors}/{@link DataGridActions.clearCellErrors}). */
export type CellErrorTarget = {
  /** The row's `getRowId()` value. An id not present in `data` is stored/cleared anyway (see `cellErrors`' doc) and simply never renders. */
  rowId: string;
  columnId: string;
};

/** One entry for {@link DataGridActions.setCellErrors}: the target cell plus its rejection message. */
export type CellErrorEntry = CellErrorTarget & { message: string };

/** Options of {@link DataGridActions.applyCellUpdates}. */
export type ApplyCellUpdatesOptions<TData = unknown> = {
  /** The `source` of the one `DataChange` the write emits. */
  source: DataChange<TData>["source"];
  /** Cells your own check refused; `onValidationError` reports them with the same `source` after the write settles. */
  rejected?: readonly GridBulkValidationError[] | undefined;
  /** Cells of `validationMode: "warn"` columns whose value failed validation but is in `updates`; they merge into `cellErrors` in the same store write. */
  warnings?: readonly CellErrorEntry[] | undefined;
  /** New rows that land after the last row in the same change; `updates` can address them by the view index they will have. */
  appended?: readonly TData[] | undefined;
};

/** Options for {@link DataGridActions.deleteRows}. */
export type DeleteRowsOptions = {
  /** `"row-operation"` (default) runs the delete gate and reaches `onSave`. `"stream"` is a push from the server. */
  source?: "row-operation" | "stream" | undefined;
};

/** Why a row action did nothing: the grid is read-only, a target row is unloaded, the factory prop is missing, `onBeforeDeleteRows` returned `false` (`"gate-declined"`), `onBeforeDeleteRows`, `createRow`, or `duplicateRow` threw or rejected (`"gate-threw"`), or no row matched. `"server-held"` marks a row action refused while the server hook holds the rows of the previous spec. `"group-row"` marks an insert or duplicate refused on a group row, and `"server-groups"` any row operation refused while the server lays out the groups. `"view-ordered"` marks a row move refused because an active sort (client or server), client filter, client `groupBy`, or tree (`getParentId`) owns the row order, and `"disabled"` a row move shortcut without a reorder `rowMarkers` mode. `"all-matching"` and `"hidden-rows-only"` mark a key or menu row action refused because the checked rows are not in the grid: every matching row is checked, or every checked row is outside the view. */
export type RowActionSkipReason = "readOnly" | "unloaded-rows" | "server-held" | "no-factory" | "gate-declined" | "gate-threw" | "nothing-to-do" | "view-ordered" | "group-row" | "server-groups" | "disabled" | "all-matching" | "hidden-rows-only";

/** What the row actions (`insertRowsAt`, `deleteRows`, `deleteRowsAt`, `duplicateRows`, `duplicateRowsAt`, `moveRows`, `moveRowsAt`, `moveRowsBy`) return: `ok` once the action ran or an async gate started, else the reason it did nothing. */
export type RowActionResult = { ok: true } | { ok: false; reason: RowActionSkipReason };

/** Where {@link DataGridActions.moveRows} drops the rows: directly before or directly after the row with this id. */
export type MoveRowsTarget = { beforeRowId: string } | { afterRowId: string };

/** Mutations for a single grid instance, nested under the stable `actions` key. `TData` types the rows the actions take; the store holds one object for every row type. */
export type DataGridActions<TData = unknown> = {
  /**
   * Moves ONLY the active cell to the cell named by the stable {@link CellRef}, leaving the selection
   * (range, row and column channels) untouched; `null` clears it. Fires NO `onSelectionChange` (contrast
   * `selectCell`, which sets a single-cell selection and fires it). After Escape/`clearSelection`,
   * `selection.current` is `null` while `activeCell` still exists — read the active cell from
   * `activeCell`, not from `selection.current.cell`.
   */
  setActiveCell(ref: CellRef | null): void;
  /** View-index variant of {@link DataGridActions.setActiveCell} for callers that hold a {@link ViewCoord}. */
  setActiveCellAt(coord: ViewCoord | null): void;
  /** Selects the cell named by the stable {@link CellRef} as a single-cell selection. */
  selectCell(ref: CellRef): void;
  /** View-index variant of {@link DataGridActions.selectCell} for callers that hold a {@link ViewCoord}. */
  selectCellAt(coord: ViewCoord): void;
  /** Extends the selection to the cell named by the stable {@link CellRef}. */
  extendTo(ref: CellRef): void;
  /** View-index variant of {@link DataGridActions.extendTo} for callers that hold a {@link ViewCoord}. */
  extendToAt(coord: ViewCoord): void;
  /** Grows the current range one cell in `direction`, or to the edge of the data with `toEdge`, as Shift+Arrow does. No-op when `enableRangeSelection` is false. */
  extendSelection(direction: ExtendDirection, opts?: { toEdge?: boolean | undefined }): void;
  /** Pushes a ctrl-click range to the cell named by the stable {@link CellRef}. */
  pushRange(ref: CellRef): void;
  /** View-index variant of {@link DataGridActions.pushRange} for callers that hold a {@link ViewCoord}. */
  pushRangeAt(coord: ViewCoord): void;
  /** Selects the row at a view row index in the row channel, as a click on its row marker does; `opts` adds to or extends the rows. No-op when `enableRowSelection` is false. */
  selectRowAt(index: number, opts?: SelectLineActionOptions): void;
  /** Selects the column at a view column index in the column channel, as Ctrl+Space does; `opts` adds to or extends the columns. No-op when `enableColumnSelection` is false. */
  selectColumnAt(index: number, opts?: SelectLineActionOptions): void;
  /** Selects the filled region around the active cell, and the whole grid on the next call, as Mod+A does. No-op when `enableRangeSelection` is false. */
  selectAll(): void;
  /** Sets one row's checked state absolutely — never a toggle — independent of the last-highlighted/range mechanics `selectRowAt` uses for click gestures. Checking adds the row to the rows channel; unchecking removes it from the rows channel and from every cell range that covers it. A `rowId` that is not in the view does nothing. Checking a row that `isRowSelectable` refuses does nothing, and with `enableMultiRowSelection` false the check replaces the checked row. No-op when `enableRowSelection` is false. */
  setRowChecked(rowId: string, checked: boolean): void;
  /** View-index variant of {@link DataGridActions.setRowChecked}; like every `At` action, it takes a view row number or a `ViewIndex`. */
  setRowCheckedAt(index: number, checked: boolean): void;
  /** Header marker select-all checkbox: sets every view row's membership in the rows channel at once (on a paged grid, the shown page's rows; on a client tree, also the rows under closed parents). On a grid with `totalRowCount` and `checkedRowsLifetime="across-filters"` whose view holds unloaded rows, checking calls `selectAllMatching` when the grid has no `isRowSelectable` or has a `selectableFilter`. Checking skips the rows that `isRowSelectable` refuses, and does nothing when `enableMultiRowSelection` is false. No-op when `enableRowSelection` is false. */
  setAllRowsChecked(checked: boolean): void;
  /**
   * Checks every row of the result: every page of a client-paged grid, or every row of a server result, loaded or not. Rows that load later show as checked; unchecking a row excludes it.
   * Returns `{ ok: false, reason }` and changes nothing in these cases:
   * - `"disabled"`: `enableRowSelection` or `enableMultiRowSelection` is false, or a pivot is on. With `isRowSelectable`, also a server tree, and a flat grid without `selectableFilter` whose result outruns the shown rows (another page, closed groups, or `totalRowCount`) under `checkedRowsLifetime="across-filters"`.
   * - `"needs-across-filters"`: the result outruns the shown rows and `checkedRowsLifetime` is not `"across-filters"`; on a flat grid with `isRowSelectable` it comes before `"disabled"`.
   * - `"needs-total-row-count"`: a server-sorted or server-filtered grid, or a view with unloaded rows, lacks `totalRowCount`. A result that spans another page or closed groups can answer `"needs-across-filters"` instead: without `totalRowCount`, such a grid turns `"across-filters"` into `"until-cleared"`.
   * - `"server-held"`: the server hook holds the rows of the previous spec.
   * - `"too-many-checks"`: a tree check needs more than 100,000 check decisions.
   *
   * A client grid that shows its whole result checks its rows. A client tree with `isRowSelectable` checks only its selectable rows, on every page under `"across-filters"`. With `selectableFilter`, the loaded rows that `isRowSelectable` refuses stay unchecked, and the server applies the filter to the rest. Read the outcome with `useDataGridSelectedRows`.
   */
  selectAllMatching(): SelectAllMatchingResult;
  /** Shows page `page` (1-based) of the view. Calls `onPageChange`; a controlled `page` changes when the parent passes the next one. */
  setPage(page: number): void;
  /** Shows `pageSize` rows per page and keeps the first row of the page on screen; `null` shows every row. Calls `onPageSizeChange` with the new size, or `null`; a controlled `pageSize` changes when the parent passes it. `null` calls `onPageChange(1)` when the page was not 1. */
  setPageSize(pageSize: number | null): void;
  /** Empties every selection channel: cells, rows, and columns, and forgets the remembered checked rows. */
  clearSelection(): void;
  /** Drops the `"failed"` marks of rows whose write was refused; rows still `"saving"` keep their mark. */
  clearSaveStatus(): void;
  /**
   * Swaps a row's id for the one the server assigned. `row` is the server's row; `getRowId(row)` is the new id.
   * One write: the row keeps its data position and view position, `onDataChange` fires once with `source: "id-swap"`
   * (`onSave` does not see it, history does not record it), and every state keyed by the old id follows: the open
   * edit, cell errors, remembered checked rows, flashes, save status, saves still in flight and undo entries.
   * No-op on a `readOnly` grid; a development warning for an unknown `oldId` or a new id another row holds. `validateRow` runs again for the swapped row; flashes of the row end.
   */
  replaceRowId(oldId: string, row: ReadonlyRow<TData>): void;
  /**
   * `replaceRowId` for many rows in one write: one `onDataChange` with one `"id-swap"` change, one pass over `data`. Use it
   * after a batch create. A swap that fails its checks is skipped with a development warning; the others apply.
   */
  replaceRowIds(swaps: readonly { oldId: string; row: ReadonlyRow<TData> }[]): void;
  /** Clears the cell range and the column channel and keeps the checked rows. */
  clearCellSelection(): void;
  /**
   * Applies a whole selection in stable {@link CellRef} terms, emitting like a gesture (`onSelectionChange`
   * fires when the result differs from the grid's current value): corner refs resolve through the
   * row-index cache plus the view inverse, a range with an unresolvable corner is dropped,
   * unresolvable `rowIds`/`columnIds` are dropped, and an unresolvable or outside anchor resets to
   * `range.start` (dev mode warns once per grid). A value with an `anchor` also moves the active
   * cell to the anchor; `null` clears the whole selection. A single cell stays `selectCell(ref)`.
   */
  setSelection(next: SelectionState | null): void;
  /** Checks exactly the rows `ids` names, hidden rows too while `checkedRowsLifetime="across-filters"` keeps them; other ids are dropped. No-op when `enableRowSelection` is false. */
  setCheckedRowIds(ids: readonly string[]): void;
  /** Live width write during a resize drag, clamped to the column's legal range; fires `onColumnResizing`, not `onColumnLayoutChange`. Unknown id: no-op. */
  previewColumnWidth(id: string, width: number): void;
  /** Ends a drag without a commit: restores the stored width from before the first preview (or none), fires `onColumnResizing` with `renderedWidth`. */
  cancelColumnResize(id: string, renderedWidth: number): void;
  /**
   * Sets the column's width AND fires `onColumnLayoutChange` once — the resize-drag-release/autosize
   * commit point. The width is clamped exactly as {@link previewColumnWidth} clamps, and the fired
   * snapshot carries the clamped value. Fires only when the width differs from the last committed
   * one; an unknown column id is a no-op.
   */
  setColumnWidth(id: string, width: number): void;
  /**
   * Sizes columns to their content over the whole view, not the mounted window: samples
   * `options.sampleRows` view rows (default 1000, clamped to [1, 10000]) evenly strided across
   * the view plus the mounted window's rows, measures each column's cell-type display text with
   * canvas `measureText`, and commits every changed width in ONE write with ONE
   * `onColumnLayoutChange`. Default targets: every visible column while column resizing is
   * enabled and `resizable !== false`; a named hidden, non-resizable, or unknown (dev-warned)
   * column is skipped. Unchanged widths commit nothing and fire no event. Returns the measured
   * widths; `{}` when the grid has no mounted root (nothing measured, nothing written).
   */
  autosizeColumns(options?: AutosizeOptions): Record<string, number>;
  /**
   * Drops a column's width override, restoring its def `width` (and re-joining `flex` distribution
   * — a manually resized flex column leaves it while an override is set). No-op without an
   * override. Fires `onColumnLayoutChange` once, with the override gone from `widths`.
   */
  resetColumnWidth(id: string): void;
  /**
   * Moves column `id` to sit immediately before/after `targetId`, within its own pin zone. `id` can be a column group id:
   * its columns move as one block. Fires `onColumnLayoutChange` once on an actual move. Returns `{ ok: true }` on a move,
   * else the reason: `"disabled"` (`enableColumnReorder` is false), `"unknown-column"`, `"not-reorderable"` (the column,
   * the target, or a group member has `reorderable: false`), `"pin-zone"` (the target is in another pin zone), or `"nothing-to-do"`.
   */
  setColumnOrder(id: string, targetId: string, position: "before" | "after"): ColumnOrderResult;
  /** The result {@link setColumnOrder} returns for the same arguments, without the move: drives a Move button's `disabled` state. */
  canSetColumnOrder(id: string, targetId: string, position: "before" | "after"): ColumnOrderResult;
  /** Pins/unpins a column (`null` = unpinned). No-op when the id is unknown, the column's `pinnable: false`, grid-wide `enableColumnPinning` is false, or the pin already matches. Fires `onColumnLayoutChange` once on a real change. */
  setColumnPin(id: string, pin: ColumnPin | null): void;
  /**
   * Shows/hides a column via the `hiddenColumns` set; works on a def-level `hidden: true` column
   * — `setColumnHidden(id, false)` re-shows it. A new `columns` array seeds the def's flag only for an id
   * the grid has not seen; a known id keeps its runtime visibility.
   * No-op when the id is unknown or the visibility already matches; otherwise fires
   * `onColumnLayoutChange` once.
   */
  setColumnHidden(id: string, hidden: boolean): void;
  /**
   * Scrolls to a column and opens the inline rename of its title. Call it inside `columnActions.insert` to name a new column at once: for a column that `columns` does not hold yet, it waits up
   * to 5 seconds, and a newer call replaces it. No-op without `columnActions.rename`, on a read-only grid, under a pivot, and for a hidden column.
   */
  startColumnRename(columnId: string): void;
  /**
   * Applies a partial column layout as ONE commit (the imperative twin of the `columnLayout`
   * prop): each given part (`widths`, `order`, `pins`, `hidden`) replaces that part, omitted
   * parts keep the current value. Normalized like `columnLayout` (unknown ids dropped, missing
   * order ids appended in def order, widths clamped, pins on `pinnable: false` columns ignored), and fires
   * `onColumnLayoutChange` once only when the layout actually changed.
   */
  setColumnLayout(parts: Partial<ColumnLayout>): void;
  /** Restores widths, order, pins, and hidden columns to the `columns` defs: the pre-resize, pre-reorder layout. Fires `onColumnLayoutChange` once, and only when the layout changed. */
  resetColumnLayout(): void;
  /** Steps the column to its next sort direction, or to no sort. `{ additive: true }` keeps the other sorts, as a Shift-click on the header does. */
  toggleSort(columnId: string, options?: { additive?: boolean | undefined }): void;
  /** Sets the sort spec, primary sort first; unknown columns drop. Fires `onSortStateChange`; a controlled grid only emits. An unchanged spec does nothing unless the view is stale. */
  setSortState(sorts: readonly SortSpec[]): void;
  /** @deprecated Use `setSortState`; this name warns once in development. */
  setSorts(sorts: readonly SortSpec[]): void;
  /** Sets the group columns; unknown, `groupable: false`, and repeated ids drop. */
  setGroupBy(next: readonly string[]): void;
  /** Adds the column as the innermost group level, or removes it. */
  toggleGroupBy(columnId: string): void;
  /** Sets the pivot column, or turns the pivot off with `{ columnIds: [] }`, the value `onPivotChange` reports. */
  setPivot(next: PivotSpec): void;
  /** @deprecated Turn the pivot off with `setPivot({ columnIds: [] })`. Warns once in development. */
  setPivot(next: undefined): void;
  /** Sets the open groups, or the open parents of a tree. */
  setExpanded(next: ExpandedState): void;
  /** Opens a closed group and closes an open one. `id` is a group id, or the row id of a tree parent. */
  toggleGroup(id: string): void;
  /** Opens every group, or every parent of a tree. */
  expandAll(): GroupActionResult;
  /** Closes every group, or every parent of a tree. */
  collapseAll(): GroupActionResult;
  /**
   * Opens every group row and tree parent up to `aria-level` `depth`, and closes the deeper ones. It sets `{ mode: "depth", depth, ids: [] }`,
   * so rows that load later follow it. Rows then show down to level `depth + 1`. `Infinity` acts as `expandAll()`. It emits `onExpandedChange`.
   * It does nothing, with a development warning, for a negative or fractional depth (`reason: "invalid"`), and for `Infinity` under
   * `groupMode="server"` (`reason: "server-groups"`).
   */
  expandToDepth(depth: number): GroupActionResult | { ok: false; reason: "invalid" };
  /** Opens every parent of the tree row `rowId`, so the row enters the view. A row that a filter hides stays out of the view, though its parents open. Does nothing for a row id not in `data`, on a server tree, and in a grid without a tree. */
  reveal(rowId: string): void;
  /** Sets the filter tree; unknown columns drop. Fires `onFilterStateChange`; a controlled grid only emits. An unchanged spec does nothing unless the view is stale. */
  setFilterState(filters: readonly FilterNode[]): void;
  /** @deprecated Use `setFilterState`; this name warns once in development. */
  setFilters(filters: readonly FilterNode[]): void;
  /** Sets how the top-level filters combine and emits `onFilterJoinChange`; a controlled grid only emits. */
  setFilterJoin(join: FilterJoinOperator): void;
  /** Sets quick-search text (and, when given, the search options) and recomputes `searchMatches`/`searchMatchSet`/`searchMatchesCapped` once. Under `searchMode="filter"` (default) it narrows `viewIndex` like a filter and moves an uncontrolled page to 1; under `"highlight"` (and under `filterMode="server"` or a pivot) it never touches `viewIndex`. Omitted `matchCase` and `wholeCell` keep their current value; `byWord` holds for this call only and is `true` when omitted. Text past 500 characters is cut. */
  setSearchText(text: string, options?: SearchOptions): void;
  /** @deprecated Use `setSearchText`; this name warns once in development. */
  setSearch(text: string, options?: SearchOptions): void;
  /** Enters edit mode at the cell named by the stable {@link CellRef}, cancelling an open session first and scrolling the cell into view; no-op when the grid or column is readOnly, or its type is unregistered or declares `activate`. */
  startEditing(ref: CellRef, initialText?: string): void;
  /** View-index variant of {@link DataGridActions.startEditing} for callers that hold a {@link ViewCoord}. */
  startEditingAt(coord: ViewCoord, initialText?: string): void;
  /** Discards the in-progress edit without emitting a change. */
  cancelEditing(): void;
  /**
   * Validates and commits the in-progress edit; rejects (keeps editing, sets editingError, fires `onEditRejected`) or emits
   * one DataChange and moves activeCell by `movement`. No-op in a read-only grid.
   */
  commitEditing(value: unknown, movement?: { dx: number; dy: number }): void;
  /** @deprecated Use `commitEditing`; the same arguments. Warns once in development. */
  commitCellEdit(value: unknown, movement?: { dx: number; dy: number }): void;
  /** Direct-write path for types with no edit mode (checkbox): validates and commits `value` at the cell named by the stable {@link CellRef} without requiring `startEditing` first, and never moves the active cell. No-op in a read-only grid. */
  commitCellValue(ref: CellRef, value: unknown): void;
  /** View-index variant of {@link DataGridActions.commitCellValue} for callers that hold a {@link ViewCoord}. */
  commitCellValueAt(coord: ViewCoord, value: unknown): void;
  /**
   * Merges `errors` into `cellErrors` per-key (an existing entry for a cell not named here
   * survives untouched). NOT a data change: no `DataChange`, no history entry, no `onDataChange`
   * echo — see `cellErrors`' doc comment. The typical caller is an `onDataChange` handler's
   * `.catch()` after a server 422, mapping its field errors to `{ rowId, columnId, message }[]`.
   */
  setCellErrors(errors: readonly CellErrorEntry[]): void;
  /** Clears `cellErrors` for `targets`, or every entry when `targets` is omitted. Same non-data-change contract as `setCellErrors`. */
  clearCellErrors(targets?: readonly CellErrorTarget[]): void;
  /**
   * Puts the given cells into a transient ~1.2 s fade pulse (the
   * "highlight-what-changed" effect the fill handle plays on the cells it just wrote; paste and
   * pushes do not flash, so app code calls this for them).
   * A cell already flashing gets its timer RESET, so overlapping gestures each get the full pulse.
   * `durationMs` sets how long the key stays (default 1400).
   * NOT a data change — no `DataChange`, no history, no selection movement.
   */
  flashCells(cells: readonly CellRef[], durationMs?: number): void;
  /** Clears every non-readOnly cell in the current selection to its type's clearValue(), as one batch DataChange. A selection over `maxWriteCells` cells changes nothing. */
  deleteSelection(): void;
  /**
   * The one generic multi-cell write path: applies `updates` (view-index coords via `viewRowIndex`) as
   * a single `source`-tagged DataChange batch. Dedupes multiple updates to the same row/column
   * (last write wins), skips readOnly cells and no-op writes, preserves identity of untouched rows,
   * suppresses an empty batch entirely, and moves the selection to cover the touched view rect.
   * See {@link ApplyCellUpdatesOptions} for `rejected`, `warnings`, and `appended`. `appended` needs a view that is the data
   * in order. With any of the three the grid does not run the column `validate`: pass `rejected` and `warnings` from your own check.
   */
  applyCellUpdates(updates: { viewRowIndex: number; columnId: string; value: unknown }[], options: ApplyCellUpdatesOptions<TData>): void;
  /** @deprecated Pass one options object: `applyCellUpdates(updates, { source, rejected, warnings, appended })`. Warns once in development. */
  applyCellUpdates(updates: { viewRowIndex: number; columnId: string; value: unknown }[], source: DataChange<TData>["source"], rejected?: readonly GridBulkValidationError[], warnings?: readonly CellErrorEntry[], appended?: readonly TData[]): void;
  /**
   * The streaming write path: applies row-id-based {@link CellPatch}es in ONE `set()` and skips the
   * `computeViewIndex`/`computeSearchMatches` rebuild that a `data` prop replacement forces. This is
   * what makes streaming under an active sort viable — a controlled `data` replacement costs ~56 ms
   * per tick at 100k rows with one sort column, against ~0.15 ms here.
   *
   * Unlike `applyCellUpdates` it never moves the selection, the active cell, or the editing session,
   * so a live feed cannot pull the grid out from under a user mid-edit. Emits one batched
   * `DataChange` with `options.source` (required) through `onDataChange`, in both controlled and uncontrolled
   * mode. See {@link UpdateCellsOptions} for the sort/filter interaction.
   */
  updateCells(patches: readonly CellPatch[], options: UpdateCellsOptions): UpdateCellsVerdict;
  /** {@link updateCells} keyed by whole row: each {@link RowPatch}'s `changes` expands to one patch per column id. */
  updateRows(updates: readonly RowPatch[], options: UpdateCellsOptions): UpdateCellsVerdict;
  /** {@link updateRows} as a user edit: `source: "edit"` and `reorder: "immediate"`. One undo entry, one `onSave`, and the `readOnly`, read-only column, and `validate` checks apply. `options` takes the rest of {@link UpdateCellsOptions}, such as `flash`. */
  editRows(updates: readonly RowPatch[], options?: Omit<UpdateCellsOptions, "source" | "reorder">): UpdateCellsVerdict;
  /** Rebuilds the view index that a deferred `updateCells` postponed, and clears `viewStale`. With `useDataGridServerRows` it asks for a reshape instead, and `viewStale` stays `true` until the answer delivers the stale rows again. No-op when the view is not stale. */
  reconcileView(): void;
  /** @deprecated Use `insertRowsAt(viewRowIndex, 1, position)`; the same result. Warns once in development. */
  insertRow(viewRowIndex: number, position: "above" | "below"): RowActionResult;
  /** @deprecated Use `insertRowsAt`; the same arguments and result. Warns once in development. */
  insertRows(viewRowIndex: number, count: number, position?: "above" | "below"): RowActionResult;
  /**
   * Inserts `count` rows (default 1) built by the `createRow` prop (called with `dataRowIndex + i`)
   * above/below (default below) `viewRowIndex` (view-index) as ONE `{source: 'row-operation'}` DataChange with one
   * row-id-based `insert` operation per row - a single undo entry. Does nothing and returns a skip reason:
   * `"readOnly"`, `"no-factory"` (no `createRow`, dev-warned), `"nothing-to-do"` (`count` is not a positive
   * integer), `"unloaded-rows"` (the target row is not loaded yet in scroll mode), `"server-held"` (the server hook holds the rows of the previous spec),
   * `"server-groups"` (the server lays out the groups), or `"group-row"` (`viewRowIndex` is a group row). A new insert aborts a
   * pending `createRow` promise (`onGateAborted` reason `"superseded"`); a throw or a rejected promise reports `"gate-threw"`.
   */
  insertRowsAt(viewRowIndex: number, count?: number, position?: "above" | "below"): RowActionResult;
  /** View-index variant of {@link DataGridActions.deleteRows}: deletes the rows at `viewRowIndexes` as one `{source: 'row-operation'}` DataChange with row-id-based `delete` operations. */
  deleteRowsAt(viewRowIndexes: readonly number[]): RowActionResult;
  /**
   * Deletes the rows with the given ids (the shape `getRowIds()` returns) as one `{source: 'row-operation'}` DataChange; ids that match no row are skipped.
   * With `{ source: "stream" }` the delete is a push: it skips `onBeforeDeleteRows` and `onSave`, takes at most 100,000 ids, and unchecks the rows. The other checked rows and the active cell follow their rows: a range collapses onto the active cell, and the active cell clears when its row is deleted.
   */
  deleteRows(rowIds: readonly string[], options?: DeleteRowsOptions): RowActionResult;
  /**
   * Duplicates the rows with the given ids, inserting each copy directly after its source row,
   * as one `{source: 'row-operation'}` DataChange with row-id-based `insert` operations. Ids that match no row are skipped.
   * Returns the same skip reasons as {@link DataGridActions.duplicateRowsAt}.
   */
  duplicateRows(rowIds: readonly string[]): RowActionResult;
  /**
   * View-index variant of {@link DataGridActions.duplicateRows}: duplicates the rows at `viewRowIndexes`, inserting each copy directly after its
   * source row, as one `{source: 'row-operation'}` DataChange with row-id-based `insert` operations. Returns
   * `"no-factory"` (dev-warned) when the `duplicateRow` prop is absent — required so
   * every duplicated row gets a distinct id, never colliding with its source's React key — and
   * `"readOnly"`, `"unloaded-rows"`, `"server-held"`, `"server-groups"`, `"group-row"` (every target is a group row), or `"nothing-to-do"` when it does nothing else. A new duplicate aborts a pending `duplicateRow` promise (`"superseded"`); a throw or a rejected promise reports `"gate-threw"`.
   */
  duplicateRowsAt(viewRowIndexes: readonly number[]): RowActionResult;
  /**
   * Moves the rows at view indices `rows` (a number or a list) as one block: they keep their
   * relative order and land contiguous, the first at view index `to` (final position — arrayMove
   * semantics for one row). Duplicate indices count once. One `{source: 'row-operation'}` DataChange with one
   * row-id-based `move` operation per moved row, each `from` the index before the batch and each `to` the
   * final index (one undo entry; apply the operations together, never one by one). No-ops (silent, dev-warned where the cause is a misconfiguration): readOnly, a hold of the server hook,
   * server groups, a tree, a client `groupBy`, an active sort (client or server) or client filter (the view order is owned by them, not the data),
   * unloaded rows of a scroll-mode grid (a reorder would shift the index bookkeeping of the unloaded blocks), and a drop
   * that leaves the rows where they already are, an empty list, and an out-of-range index or `to`.
   * On a paged grid the indices are page rows, and an index or `to` outside the shown page is out of range;
   * the `move` operations still carry `from` and `to` as indices of the whole data array.
   * Returns `{ ok: false, reason }` for any no-op and reports it to `onRowActionSkipped` as `moveRows`.
   */
  moveRowsAt(rows: number | readonly number[], to: number): RowActionResult;
  /**
   * Shifts every row at view indices `rows` by `delta` and keeps the gaps between them (the keyboard
   * move). Same change shape, guards, and result as {@link moveRowsAt}; the whole batch stays put
   * when any row would leave the grid, or the shown page on a paged grid.
   */
  moveRowsBy(rows: readonly number[], delta: number): RowActionResult;
  /**
   * Id-based variant of {@link moveRowsAt}: moves the rows with the given ids as one block directly before or after the
   * row `target` names. Ids that match no row, and on a paged grid rows outside the shown page, are skipped. Same change shape,
   * guards, and result as {@link moveRowsAt}; an unknown target row returns `"nothing-to-do"`.
   */
  moveRows(rowIds: readonly string[], target: MoveRowsTarget): RowActionResult;
  /** @deprecated Use `moveRowsAt`, which returns a {@link RowActionResult}. Returns `true` when rows moved. Warns once in development. */
  reorderRows(rows: number | readonly number[], to: number): boolean;
  /**
   * The single generic data-write action: applies a whole {@link DataChange} (a consumer-built operation
   * batch or a history-inverted one) in ONE write and emits `onDataChange` EXACTLY ONCE - one undo
   * entry in the history add-on - like a gesture. Operations resolve by row id through `applyChange`: an
   * operation whose row is gone is skipped silently, and a batch where no operation applies writes and emits
   * nothing. Row-moving operations (insert, delete, move) run the row-operation view bookkeeping - full view
   * rebuild, `rowIdentityVersion` bump, and the row channel and the active cell follow their
   * records. An update-only batch rebuilds the view only to re-order rows under an active sort, and the
   * active cell and the checked rows then follow their records. Cell errors clear for the written cells, and errors of
   * removed rows are pruned. No-op on a `readOnly` grid, except for a `source: "stream"` or `"rollback"` change. A `source: "history"` or `"rollback"` change is a
   * pass-through: the history stack ignores it, so an undo, redo, or rollback applied through this action
   * records no second entry. Column `validate` rejects nothing - that is `updateCells`' job; build import
   * rows validated (the io add-on does it) and undo/redo reverts to previously applied states.
   * `validateRow` runs for every inserted and updated row, except in a `source: "stream"` change.
   * Except in a `source: "stream"` change, inserted and updated cells of `validationMode: "warn"` columns that fail their sync `validate` land in `cellErrors`.
   */
  commitChange(change: DataChange<TData>): void;
  /** Reads every row height from `getRowHeight` and every detail height from `detailHeight` again; call it after a height changes without a new row object or a sampled row. */
  refreshRowHeights(): void;
  /** Sets the open detail rows. */
  setDetailExpanded(next: ExpandedState): void;
  /** Opens or closes the detail row of `rowId`. Does nothing under a pivot, and for a row id not in `data`, a group row, or a row whose `hasDetail` is false. */
  toggleDetail(rowId: string): void;
};
