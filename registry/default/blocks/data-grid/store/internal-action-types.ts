import type { DataChange, GridEditCancelReason, SelectionState, ViewCoord } from "../types";
import type { ValidateResult } from "../validation/validate-cell";
import type { RowHeightsInternalActions } from "./row-heights";
import type { GateTracker } from "./gate-signal";
import type { ColumnActionRecord } from "./sync-props-types";
import type { ColumnReplayResult } from "./column-actions";
import type { ApplyCellUpdatesOptions } from "./action-types";
import type {
  AutosizeMeasureContext,
  CellErrorEntry,
  DataGridStoreState,
  InternalSyncProps,
  RowActionName,
  RowActionSkipReason,
} from "./types";

/** @internal The `_`-prefixed store actions that the core and add-on wiring call; `useDataGridActions` never returns them. */
export type DataGridInternalActions = RowHeightsInternalActions & {
  /** @internal Asks `onBeforeEditStart` for an `activate` cell (a checkbox), then commits `activate(value, options)`; a validator rejection reaches `onValidationError` with source `"edit"`, then `onEditRejected`; a write reports `onEditEnd` with `commit`. */
  _activateCellAt(coord: ViewCoord): void;
  /** @internal Calls `columnActions.insert` for a column at the `side` of `anchorColumnId`, or after the last column when it is `null`. */
  _insertColumn(anchorColumnId: string | null, side: "left" | "right"): void;
  /** @internal Asks the app for columns after the last visible one; resolves with the ids that show, fewer when the app refuses. `countOf` runs once no other insert does. */
  _growColumns(countOf: () => number): Promise<string[]>;
  /** @internal Closes the inline rename and calls `columnActions.rename` unless `title` is empty or unchanged after a trim. */
  _renameColumn(columnId: string, title: string): void;
  /** @internal Asks `onBeforeDeleteColumns`, then calls `columnActions.remove`. */
  _removeColumns(columnIds: readonly string[]): void;
  /** @internal Opens the inline rename of a column header, or closes it with `null`; no-op without `columnActions.rename`. */
  _setRenamingColumn(columnId: string | null): void;
  /** @internal Undoes or redoes a column record through its callbacks; `onInserted` gets the id a redone insert added. */
  _replayColumnAction(record: ColumnActionRecord, direction: "undo" | "redo", onInserted?: (recordedId: string, columnId: string) => void): Promise<ColumnReplayResult>;
  /** @internal Arms a row range gesture at `index` without writing the rows channel, so a checkbox press can turn into a range drag while a stationary click keeps its own toggle. No-op when `enableRowSelection` is false. */
  _armRowDragAnchor(index: number): void;
  /**
   * @internal {@link DataGridActions.commitEditing} plus `verdict`: the async validation layer's awaited
   * schema answer for `value`, so the commit applies it instead of running the schema again.
   */
  _commitCellEdit(value: unknown, movement?: { dx: number; dy: number }, verdict?: ValidateResult): void;
  /** @internal Ends an edit whose editor never received a value: moves like a commit and reports `commit`, but validates and writes nothing. */
  _closeCellEdit(movement?: { dx: number; dy: number }): void;
  /** @internal {@link DataGridActions.commitChange} plus `flags`, which merge into `cellErrors` in the same write; flags of rows the change did not leave in the data drop. `fillsBlankRows` marks inserts that make the first blank rows real. */
  _commitChange(change: DataChange<unknown>, flags?: readonly CellErrorEntry[], fillsBlankRows?: boolean): void;
  /** @internal {@link DataGridActions.applyCellUpdates}; `keepCursor` leaves the cursor where the user has it. */
  _applyCellUpdates(updates: { viewRowIndex: number; columnId: string; value: unknown }[], options: ApplyCellUpdatesOptions, keepCursor?: boolean): void;
  /**
   * @internal Sets `editingError` and bumps `editingRejectionCount` (the editors' commit-guard re-arm
   * nonce) without touching `editing`/`data`. An async `validate` resolves after `commitEditing` would
   * have run, so the editor-commit layer calls this instead. No-op if editing has since ended; the
   * caller's generation counter guards the race.
   */
  _setEditingError(message: string): void;
  /** @internal `cancelEditing` with the `reason` its `onEditEnd` reports. */
  _cancelEditing(reason: GridEditCancelReason): void;
  /** @internal Records the open editor's draft, which a `row-gone` cancel reports; it writes no store state. */
  _noteEditDraft(value: unknown): void;
  /**
   * @internal Clears every `rowIds` x `columnIds` cell still in view, as one `delete` batch. Cut
   * captures the ids at copy time, so a view change during the clipboard write never shifts the
   * cleared cells. Not part of the public hook surface.
   */
  _deleteCellsById(rowIds: readonly string[], columnIds: readonly string[]): void;
  /** @internal A press on the spare row: adds one row after the last row through `createRow` (source `"spare"`), the cursor on its first editable cell. */
  _addSpareRow(): void;
  /** @internal Queues the text of the blank column editor and closes it; an empty text writes nothing. */
  _commitBlankEdit(text: string, movement?: { dx: number; dy: number }): void;
  _cancelBlankEdit(): void;
  /** @internal Queues `more` and writes every waiting text, oldest first. */
  _landBlankWrites(more?: readonly Omit<DataGridStoreState["blankWrites"][number], "id">[]): void;
  /** @internal {@link _fitBlankRows} for the columns of `spareColumn="grow"`. */
  _fitBlankColumns(offset: number, allowed: { grow: boolean; shrink: boolean }): void;
  /** @internal Fits the blank rows of `spareRow="grow"` to the lowest visible one, counted from the last row. */
  _fitBlankRows(offset: number, allowed: { grow: boolean; shrink: boolean }): void;
  /** @internal Reports a refused key or menu row action through `onRowActionSkipped`. */
  _skipRowAction(action: RowActionName, reason: RowActionSkipReason): void;
  /** @internal Lets `announceResults` speak; view changes made before the provider's mount effects stay quiet. */
  _armResultsAnnouncement(): void;
  /** @internal Whether a spec change resets the page; the provider holds it off during its mount effects. */
  _armPageReset(armed: boolean): void;
  /** @internal Escape: `clearSelection` that announces the dropped checked rows. */
  _cancelSelection(): void;
  /** @internal keyboard nav helper: moves/extends the active cell by a view-index delta, clamped to view bounds. */
  _moveActiveCell(d: { dx: number; dy: number }, opts?: { extend?: boolean | undefined; retain?: boolean | undefined }): void;
  /** @internal syncs live consumer props and recomputes derived state; not part of the public hook surface. */
  _syncProps(props: InternalSyncProps): void;
  /**
   * @internal Syncs the config slice (every sync prop that feeds no derived state: `readOnly`,
   * `keymap`, the `enable*` flags, `rowMarkers`, `headerClickBehavior`, `labels`, `plugins`,
   * `commands`, `autosizeOnMount`, and every `on*`/`process*`/`validateRow`/
   * `createRow`/`duplicateRow` callback) into the store, run from the provider's layout effect so
   * a `readOnly` flip is live before the browser paints or dispatches the next event. A changed
   * `plugins` list or `keymap` re-resolves and re-merges (the keymap then runs the dev-only binding
   * validation); a `readOnly` flip on cancels an open edit session. Not part of the public hook
   * surface.
   */
  _syncConfig(props: InternalSyncProps): void;
  /**
   * @internal Claims the current `plugins` list for this store from a mount effect (a plugin
   * instance attaches to one live grid; a plugin another grid holds is dropped and dev-warned) and
   * re-claims when the list changes. Not part of the public hook surface.
   */
  _syncPluginClaims(): void;
  /** @internal Frees this store's plugin claims on unmount. Not part of the public hook surface. */
  _releasePluginClaims(): void;
  /** Marks the grid mounted again after a dev double-mount cleanup. */
  _armWrites(): void;
  /** Marks the grid unmounted: a late save acknowledgement does nothing. */
  _disposeWrites(): void;
  /** @internal The grid's async-gate tracker: pending state and abort for every consumer hook that can return a promise. */
  _gates(): GateTracker;
  /**
   * @internal The provider subscribes after its `onActiveCellChange` wiring: fires `onEditEnd`
   * `cancel` when a session ends outside commit/cancel (remap, stale-anchor discard, direct store
   * write). Returns the unsubscribe. Not part of the public hook surface.
   */
  _subscribeEditEnd(): () => void;
  /**
   * @internal The provider subscribes after its `onActiveCellChange` wiring: fires
   * `onSelectionChange` with the derived {@link SelectionState} when `state.selection`'s identity
   * changes and the derived value differs structurally from the last emitted/applied value.
   * Returns the unsubscribe. Not part of the public hook surface.
   */
  _subscribeSelection(): () => void;
  /** Marks a pointer press that drives the selection: `onSelectionChange` reports `"drag"` until `false` ends it with one `"end"`. */
  _setSelectionPress(pressed: boolean): void;
  /** @internal Derives the current selection's public {@link SelectionState} on demand (`api.getSelection()`). Not part of the public hook surface. */
  _deriveSelection(): SelectionState;
  /** @internal `DataGridRoot` registers/clears its scroll-into-view on mount/unmount; not part of the public hook surface. */
  _registerScrollToCell(impl: ((coord: ViewCoord) => void) | null): void;
  /** @internal `DataGridRoot` registers/clears its DOM focus on mount/unmount; not part of the public hook surface. */
  _registerFocus(impl: (() => void) | null): void;
  /** @internal `DataGridRoot` registers/clears its keymap-action runner on mount/unmount; `api.runShortcut` calls it. Not part of the public hook surface. */
  _registerRunShortcut(impl: DataGridStoreState["runShortcutImpl"]): void;
  /** @internal `DataGridSearch` registers its input focus on mount; the returned function clears it only while `impl` is still the registered one. Not part of the public hook surface. */
  _registerFocusSearch(impl: () => void): () => void;
  /** @internal `DataGridRoot` registers/clears its autosize measure context (fonts, mounted row window, header-menu flag) on mount/unmount; `autosizeColumns` reads it lazily. Not part of the public hook surface. */
  _registerMeasureFonts(impl: (() => AutosizeMeasureContext | null) | null): void;
  /**
   * @internal The Shift press and drag of the row markers: checks (or unchecks) the span from the gesture's anchor to `target`, replacing the previous span of the same gesture.
   * Without a live gesture the anchor is the former anchor row, else the active row, else `target`.
   * `commit` keeps the rows checked so far as the base of the new span. No-op when `enableRowSelection` is false.
   */
  _checkRowRangeAt(target: number, opts?: { commit?: boolean | undefined }): void;
  /** @internal Sets held generated widths in one write, clamped as `setColumnWidth` clamps; `resetOthers` drops the rest. Returns the widths of columns not held. */
  _setPivotWidths(widths: Readonly<Record<string, number>>, options?: { resetOthers?: boolean | undefined }): Map<string, number>;
  /**
   * @internal Drops the flash keys whose row left `keptViewRows` (the body's rendered window),
   * so a cell that scrolls out and back in never replays its one-shot pulse. Not part of the
   * public hook surface.
   */
  _pruneFlashingCells(keptViewRows: readonly number[]): void;
};
