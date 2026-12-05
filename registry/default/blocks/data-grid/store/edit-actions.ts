import type { ViewCoord } from "../types";
import { getCellValue } from "../columns/column-helpers";
import { resolveEditTarget, writableEditTarget } from "./commit";
import { editEndOf, emitAfterWrites, emitFromListener, resolveRefOrWarn, type DataWriteActions } from "./data-write";
import type { StoreKit } from "./store-kit";
import type { DataGridActions, DataGridInternalActions, DataGridStoreState } from "./types";

type EditActions = Pick<DataGridActions, "startEditing" | "startEditingAt" | "cancelEditing">;

/** The actions that open and cancel the cell editor. */
export function createEditActions({ set, get, dataWrite, gates, edits }: StoreKit): EditActions {
  return {
    startEditing(ref, initialText) {
      const coord = resolveRefOrWarn(dataWrite, get(), ref);
      if (coord) get().actions.startEditingAt(coord, initialText);
    },
    startEditingAt(coord, initialText) {
      const s = get();
      const target = writableEditTarget(s, coord);
      if (!target || target.cellType.activate) return;
      const ref = { rowId: s.getRowId(target.row, target.dataRowIndex), columnId: target.column.id };
      edits.ask(s, { coord, ref, activation: false }, (now, at) => edits.openEditor(now, at, ref, initialText));
    },
    cancelEditing() {
      const s = get();
      if (edits.slot.run) gates.abortRun(edits.slot.run, "cancelled");
      if (!s.editing) {
        set({ editingError: null });
        return;
      }
      const editing = s.editing;
      edits.endSession(editing, () => set({ editing: null, editingError: null }));
      emitAfterWrites(dataWrite, ["onEditEnd", () => s.onEditEnd?.(editEndOf(editing, "cancel"))]);
    },
  };
}

type Activate = NonNullable<NonNullable<ReturnType<typeof writableEditTarget>>["cellType"]["activate"]>;

/** Writes the value an activation cell type returns for the cell, then reports the edit end. */
const commitActivation = ({ dataWrite }: StoreKit, writes: () => DataWriteActions, activate: Activate) => (now: DataGridStoreState, at: ViewCoord): void => {
  const fresh = resolveEditTarget(now, at);
  if (!fresh) return;
  const value = getCellValue<unknown, typeof fresh.column>(fresh.row, fresh.column);
  const committed = writes()._commitActivation(at, activate(value, fresh.column.options));
  const onEditEnd = now.onEditEnd;
  if (!onEditEnd) return;
  const ended = { rowId: now.getRowId(fresh.row, fresh.dataRowIndex), columnId: fresh.column.id, viewRowIndex: at.row, viewColumnIndex: at.col };
  const report = (result: boolean | null) => {
    if (result !== null) emitAfterWrites(dataWrite, ["onEditEnd", () => onEditEnd({ ...ended, result: result ? "commit" : "rejected" })]);
  };
  if (committed instanceof Promise) void committed.then(report);
  else report(committed);
};

type EditInternals = Pick<DataGridInternalActions, "_activateCellAt" | "_setEditingError" | "_subscribeEditEnd">;

/** The editor seams: the activation cells, the rejected commit, and the edit-end subscription. */
export function createEditInternals(kit: StoreKit, writes: () => DataWriteActions): EditInternals {
  const { set, get, api, dataWrite, edits } = kit;
  return {
    _activateCellAt(coord) {
      const s = get();
      const target = writableEditTarget(s, coord);
      const activate = target?.cellType.activate;
      if (!target || !activate) return;
      const ref = { rowId: s.getRowId(target.row, target.dataRowIndex), columnId: target.column.id };
      edits.ask(s, { coord, ref, activation: true }, commitActivation(kit, writes, activate));
    },
    _setEditingError(message) {
      const s = get();
      if (!s.editing) return;
      const editing = s.editing;
      set({ editingError: message, editingRejectionCount: s.editingRejectionCount + 1 });
      emitAfterWrites(dataWrite, ["onEditEnd", () => s.onEditEnd?.(editEndOf(editing, "rejected"))]);
    },
    _subscribeEditEnd() {
      return api.subscribe((state, prev) => {
        const ended = prev.editing;
        const onEditEnd = state.onEditEnd;
        if (ended === null || state.editing !== null || edits.isSelfReported(ended) || !onEditEnd) return;
        emitFromListener("onEditEnd", () => onEditEnd(editEndOf(ended, "cancel")));
      });
    },
  };
}
