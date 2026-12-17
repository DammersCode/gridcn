import type { ViewCoord } from "../types";
import { getCellValue } from "../columns/column-helpers";
import { resolveEditTarget, writableEditTarget } from "./commit";
import { editEndOf, editCellOf, emitAfterWrites, emitFromListener, resolveRefOrWarn, type DataWriteActions } from "./data-write";
import type { StoreKit } from "./store-kit";
import type { DataGridActions, DataGridInternalActions, DataGridStoreState } from "./types";
import { startSpareEdit } from "./spare-row";
import { isSpareRow } from "./spare-row-view";

type EditActions = Pick<DataGridActions, "startEditing" | "startEditingAt" | "cancelEditing">;

/** The actions that open and cancel the cell editor. */
export function createEditActions(kit: StoreKit): EditActions {
  const { set, get, dataWrite, gates, edits } = kit;
  return {
    startEditing(ref, initialText) {
      const coord = resolveRefOrWarn(dataWrite, get(), ref);
      if (coord) get().actions.startEditingAt(coord, initialText);
    },
    startEditingAt(coord, initialText) {
      const s = get();
      if (isSpareRow(s, coord.row)) return startSpareEdit(kit, coord, initialText);
      const target = writableEditTarget(s, coord);
      if (!target || target.cellType.activate) return;
      const ref = { rowId: s.getRowId(target.row, target.dataRowIndex), columnId: target.column.id };
      edits.ask(s, { coord, ref, activation: false }, (now, at) => edits.openEditor(now, at, ref, initialText));
    },
    cancelEditing() {
      const s = get();
      if (edits.slot.run) gates.abortRun(edits.slot.run, "cancelled");
      if (!s.editing) {
        set({ editingError: null, spareDraft: null });
        return;
      }
      const editing = s.editing;
      edits.endSession(editing, () => set({ editing: null, editingError: null, spareDraft: null }));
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
  const { onEditStart, onEditEnd, onEditRejected } = now;
  if (!onEditStart && !onEditEnd && !onEditRejected) return;
  const cell = { rowId: now.getRowId(fresh.row, fresh.dataRowIndex), columnId: fresh.column.id, viewRowIndex: at.row, viewColumnIndex: at.col };
  const report = (result: boolean | null) => {
    if (result === true) emitAfterWrites(dataWrite, ["onEditStart", () => onEditStart?.(cell)], ["onEditEnd", () => onEditEnd?.({ ...cell, result: "commit" })]);
    else if (result === false) emitAfterWrites(dataWrite, ["onEditRejected", () => onEditRejected?.(cell)]);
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
      if (isSpareRow(s, coord.row)) {
        const activate = s.cellTypes[s.visibleColumns[coord.col]?.type ?? "text"]?.activate;
        if (activate) startSpareEdit(kit, coord, undefined, commitActivation(kit, writes, activate));
        return;
      }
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
      emitAfterWrites(dataWrite, ["onEditRejected", () => s.onEditRejected?.(editCellOf(editing))]);
    },
    _subscribeEditEnd() {
      const unsubscribe = api.subscribe((state, prev) => {
        const ended = prev.editing;
        const onEditEnd = state.onEditEnd;
        if (ended === null || state.editing !== null || edits.isSelfReported(ended) || !onEditEnd) return;
        emitFromListener("onEditEnd", () => onEditEnd(editEndOf(ended, "cancel")));
      });
      return () => {
        // an app that counts starts must see the end of an edit the unmount drops
        const s = get();
        if (s.editing && s.onEditStart) s.actions.cancelEditing();
        unsubscribe();
      };
    },
  };
}
