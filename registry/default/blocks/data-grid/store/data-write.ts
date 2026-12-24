import { createVerdictHold } from "./verdict-hold";
import { UNPARSEABLE_MESSAGE } from "../cell-types/safe-from-text";
import { createWarnOnce } from "../is-dev";
import { createSaveTracker } from "./save-tracker";
import type { DataChange, GridBulkValidationError, ViewCoord } from "../types";
import { emitAfterWrites, reconcileNow, resolveRefOrWarn, skippedBy, type DataWriteContext, type DataWriteDeps, type GetState, type SetState, type WriteEnv } from "./data-write-core";
import { applyCellUpdatesImpl, deleteCellsById, deleteSelectionImpl } from "./bulk-writes";
import { updateCellsCore } from "./update-cells";
import { insertRowsImpl } from "./row-inserts";
import { deleteRowsImpl, deleteRowsAtImpl } from "./row-deletes";
import { duplicateRowsImpl, duplicateRowsAtImpl } from "./row-duplicates";
import { moveRowsAtImpl, moveRowsByImpl, moveRowsImpl } from "./row-moves";
import { commitCellEditImpl, commitValueAt } from "./cell-commits";
import { addSpareRow, commitSpareActivation } from "./spare-row";
import { isSpareRow } from "./spare-row-view";
import { commitChangeCore } from "./commit-change";
import { replaceRowIdsImpl } from "./row-id-swap";
import type { CellPatch, DataGridActions, DataGridInternalActions, DataGridStoreState } from "./types";
import type { ApplyCellUpdatesOptions, CellErrorEntry } from "./action-types";

type CellUpdates = { viewRowIndex: number; columnId: string; value: unknown }[];
/** Both forms of `applyCellUpdates` in one signature, for the wrappers that forward it. */
export type ApplyCellUpdatesAnyForm = (updates: CellUpdates, options: ApplyCellUpdatesOptions | DataChange<unknown>["source"], rejected?: readonly GridBulkValidationError[], warnings?: readonly CellErrorEntry[], appended?: readonly unknown[]) => void;
declare const process: { env: { NODE_ENV?: string | undefined } };
export {
  createDataWriteContext,
  editEndOf,
  editCellOf,
  emitAfterWrites,
  emitFromListener,
  resolveRefOrWarn,
  viewIndexOf,
  type DataWriteContext,
} from "./data-write-core";
export { resetDeferredRows } from "./deferred-rows";

/** Every data-writing action of the store, extracted as one cluster: the edit commits, the bulk writers, and the row operations; `_deleteCellsById` is the internal clipboard seam, split out by the store factory. */
export type DataWriteActions = Pick<
  DataGridActions,
  | "commitCellValue"
  | "commitCellValueAt"
  | "deleteSelection"
  | "updateCells"
  | "updateRows"
  | "editRows"
  | "reconcileView"
  | "insertRow"
  | "insertRows"
  | "insertRowsAt"
  | "deleteRows"
  | "deleteRowsAt"
  | "duplicateRows"
  | "duplicateRowsAt"
  | "reorderRows"
  | "moveRowsBy"
  | "moveRowsAt"
  | "moveRows"
  | "commitChange"
  | "clearSaveStatus"
  | "replaceRowId"
  | "replaceRowIds"
> & Pick<DataGridInternalActions, "_commitCellEdit" | "_closeCellEdit" | "_commitChange" | "_applyCellUpdates" | "_skipRowAction" | "_addSpareRow"> & {
  applyCellUpdates: ApplyCellUpdatesAnyForm;
  /** Clears every `rowIds` x `columnIds` cell still in view, as one `delete` batch (the cut-capture seam). */
  _deleteCellsById(rowIds: readonly string[], columnIds: readonly string[]): void;
  /** Commits an `activate` result like `commitCellValueAt`, and reports a validator rejection through `onValidationError`: `true` committed, `false` refused, `null` did nothing; a promise of it while an async schema answers. */
  _commitActivation: (coord: ViewCoord, value: unknown) => boolean | null | Promise<boolean | null>;
};

function emitBulkRejections(s: DataGridStoreState, ctx: DataWriteContext, source: DataChange<unknown>["source"], rejected: readonly GridBulkValidationError[]): void {
  if (rejected.length === 0) return;
  const onValidationError = s.onValidationError;
  if (!onValidationError || s.readOnly) return;
  const shown = rejected.map((cell) => (cell.message === UNPARSEABLE_MESSAGE ? { ...cell, message: s.labels.grid.editorTextRejected } : cell));
  emitAfterWrites(ctx, ["onValidationError", () => onValidationError({ source, rejected: shown })]);
}

export function createDataWriteActions(set: SetState, get: GetState, deps: DataWriteDeps): DataWriteActions {
  const { ctx } = deps;
  const saveTracker = createSaveTracker(set, get, ctx);
  const env: WriteEnv = {
    ...deps,
    set,
    get,
    warnGateOnce: createWarnOnce(),
    saveTracker,
    verdicts: createVerdictHold(ctx.gates, get),
    heldClear: { run: null, generation: 0 },
    createSlot: { run: null },
    deleteSlot: { run: null },
    duplicateSlot: { run: null },
    emitBulkRejections: (source, rejected) => emitBulkRejections(get(), ctx, source, rejected),
  };
  const warnDeprecated = (name: string, replacement: string, reason = "") => {
    if (process.env.NODE_ENV !== "production") env.warnGateOnce(`deprecated ${name}`, `\`${name}\` is deprecated: use \`${replacement}\`.${reason && ` ${reason}`}`);
  };
  const applyCellUpdates: ApplyCellUpdatesAnyForm = (updates, options, rejected, warnings, appended) => {
    if (typeof options === "object") return applyCellUpdatesImpl(env, updates, options);
    // a missing source still reaches the source checks of the write
    if (typeof options === "string") warnDeprecated("applyCellUpdates(updates, source, rejected, warnings, appended)", "applyCellUpdates(updates, { source, rejected, warnings, appended })");
    applyCellUpdatesImpl(env, updates, { source: options, rejected, warnings, appended });
  };
  return {
    _commitCellEdit: (value, movement, verdict) => commitCellEditImpl(env, value, movement, { verdict }),
    _closeCellEdit: (movement) => commitCellEditImpl(env, undefined, movement, { untouched: true }),
    commitCellValue(ref, value) {
      const coord = resolveRefOrWarn(ctx, get(), ref);
      if (coord) get().actions.commitCellValueAt(coord, value);
    },
    commitCellValueAt(coord, value) {
      void commitValueAt(env, coord, value, { reportRejection: false });
    },
    _commitActivation: (coord, value) => (get().spareDraft && isSpareRow(get(), coord.row) ? commitSpareActivation(env, coord, value) : commitValueAt(env, coord, value, { reportRejection: true })),
    deleteSelection: () => deleteSelectionImpl(env),
    _skipRowAction(action, reason) {
      skippedBy(env, action, reason);
    },
    _deleteCellsById: (rowIds, columnIds) => deleteCellsById(env, rowIds, columnIds),
    _addSpareRow: () => addSpareRow(env),
    applyCellUpdates,
    _applyCellUpdates: (updates, options, keepCursor) => applyCellUpdatesImpl(env, updates, options, keepCursor),
    updateCells: (patches, options) => updateCellsCore(env, patches, options),
    updateRows(updates, options) {
      if (updates.length === 0) return { applied: 0, skipped: [], pending: false };
      const patches: CellPatch[] = [];
      for (const update of updates) {
        for (const columnId of Object.keys(update.changes)) patches.push({ rowId: update.rowId, columnId, value: update.changes[columnId] });
      }
      return get().actions.updateCells(patches, options);
    },
    editRows(updates, options) {
      return get().actions.updateRows(updates, { ...options, source: "edit", reorder: "immediate" });
    },
    reconcileView() {
      const framePending = ctx.frame.cancel();
      if (!get().viewStale && !framePending) return;
      reconcileNow(env, true);
    },
    insertRow(viewRowIndex, position) {
      warnDeprecated("insertRow", "insertRowsAt(viewRowIndex, 1, position)");
      return insertRowsImpl(env, viewRowIndex, 1, position);
    },
    insertRows(viewRowIndex, count, position) {
      warnDeprecated("insertRows", "insertRowsAt");
      return insertRowsImpl(env, viewRowIndex, count, position);
    },
    insertRowsAt: (viewRowIndex, count = 1, position) => insertRowsImpl(env, viewRowIndex, count, position),
    deleteRowsAt: (viewRowIndexes) => deleteRowsAtImpl(env, viewRowIndexes),
    deleteRows: (rowIds, options) => deleteRowsImpl(env, rowIds, options),
    duplicateRows: (rowIds) => duplicateRowsImpl(env, rowIds),
    duplicateRowsAt: (viewRowIndexes) => duplicateRowsAtImpl(env, viewRowIndexes),
    reorderRows(rows, to) {
      warnDeprecated("reorderRows", "moveRowsAt", "It returns `{ ok, reason }`.");
      return moveRowsAtImpl(env, rows, to).ok;
    },
    moveRowsAt: (rows, to) => moveRowsAtImpl(env, rows, to),
    moveRowsBy: (rows, delta) => moveRowsByImpl(env, rows, delta),
    moveRows: (rowIds, target) => moveRowsImpl(env, rowIds, target),
    replaceRowId(oldId, row) {
      get().actions.replaceRowIds([{ oldId, row }]);
    },
    replaceRowIds: (swaps) => replaceRowIdsImpl(env, swaps),
    clearSaveStatus() {
      saveTracker.clearFailed();
    },
    commitChange(change) {
      commitChangeCore(env, change);
    },
    _commitChange: (change, flags, fillsBlankRows) => commitChangeCore(env, change, flags, fillsBlankRows),
  };
}
