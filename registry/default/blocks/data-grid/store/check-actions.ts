import type { StoreApi } from "zustand/vanilla";
import { viewIndex as toViewIndex, type GridSelection } from "../types";
import { CompactSelection } from "../selection/compact-selection";
import { applyRowRange, isRowRangeLive, type RowRangeGesture } from "../selection/row-range-gesture";
import { removeRowFromSelection } from "../selection";
import { clampIndex } from "./compute";
import { NO_HIDDEN_CHECKED_ROWS } from "./hidden-checked-rows";
import { warnViewIndexIds, type DataWriteContext } from "./data-write";
import { viewRowOfDataIndex, type RowIndexCache } from "./row-index";
import { nextAnnouncement } from "./announcements";
import { matchingRowTotal } from "./matching-total";
import { checkedTotal } from "./selected-rows";
import type { DataGridActions, DataGridStoreState } from "./types";
// file-local declaration, so the literal below typechecks in consumers without @types/node
declare const process: { env: { NODE_ENV?: string | undefined } };

type CheckNext = Pick<DataGridStoreState, "selection"> & Partial<Pick<DataGridStoreState, "hiddenCheckedRowIds" | "allMatching">>;

/** The announcement for a selection change, or nothing when the checked total stays equal or is unknown. */
export function checkedChange(s: DataGridStoreState, next: CheckNext, resolveRowIds: () => ReadonlyMap<string, number>): Pick<DataGridStoreState, "liveAnnouncement"> | Record<string, never> {
  const after = checkedTotal({ ...s, ...next }, resolveRowIds);
  if (after === null || after === checkedTotal(s, resolveRowIds)) return {};
  return { liveAnnouncement: nextAnnouncement(s.liveAnnouncement, "rowsChecked", after) };
}

export function viewHoldsUnloadedRows(s: Pick<DataGridStoreState, "viewIndex" | "data">): boolean {
  return s.viewIndex.some((dataIndex) => dataIndex >= 0 && s.data[dataIndex] === undefined);
}

type Deps = {
  set: StoreApi<DataGridStoreState>["setState"];
  get: StoreApi<DataGridStoreState>["getState"];
  dataWrite: DataWriteContext;
  rowIndexCache: RowIndexCache;
  warnOnce: (key: string, message: string) => void;
  announceChecked: (s: DataGridStoreState, next: CheckNext) => Partial<DataGridStoreState>;
  rowGestureAt: (s: DataGridStoreState, selection: GridSelection, anchor: number, base: CompactSelection, checked: boolean) => RowRangeGesture;
  restartRowGesture: (s: DataGridStoreState, target: number) => RowRangeGesture;
};

type CheckActions = Pick<DataGridActions, "checkRowRange" | "setRowChecked" | "setRowCheckedAt" | "setAllRowsChecked" | "selectAllMatching">;

/** The actions that check and uncheck rows through the row markers, the header box, and "select all matching". */
export function createCheckActions({ set, get, dataWrite, rowIndexCache, warnOnce, announceChecked, rowGestureAt, restartRowGesture }: Deps): CheckActions {
  return {
    checkRowRange(target, opts = {}) {
      const s = get();
      const { selection, viewIndex, enableRowSelection, enableRangeSelection } = s;
      if (!enableRowSelection || s.pivot || viewIndex.length === 0) return;
      const clamped = clampIndex(target, viewIndex.length - 1);
      // Without range selection a Shift click only selects the row it hits.
      if (!enableRangeSelection) {
        get().actions.selectRow(clamped);
        return;
      }
      const live = isRowRangeLive(s.rowRangeGesture, selection, viewIndex);
      let gesture = live ? s.rowRangeGesture! : restartRowGesture(s, clamped);
      const channel = selection.rows instanceof CompactSelection ? selection.rows : null;
      if (live && opts.commit && channel) gesture = { ...gesture, base: channel };
      const computed = applyRowRange(gesture, clamped);
      const rows = channel && computed.equals(channel) ? selection.rows : computed;
      const rowRangeGesture = { ...gesture, rows, current: null, edge: clamped };
      if (rows === selection.rows && selection.current === null) {
        if (!live || opts.commit || gesture.edge !== clamped) set({ rowRangeGesture });
        return;
      }
      const nextSelection = { ...selection, current: null, rows };
      set({ selection: nextSelection, ...announceChecked(s, { selection: nextSelection }), rowRangeGesture });
    },
    setRowChecked(rowId, checked) {
      const s = get();
      warnViewIndexIds(dataWrite, [rowId], "setRowChecked");
      const dataRowIndex = rowIndexCache.resolveOne(s.data, s.getRowId, rowId);
      const viewRow = dataRowIndex === undefined ? -1 : viewRowOfDataIndex(s.viewIndex, dataRowIndex);
      if (viewRow >= 0) get().actions.setRowCheckedAt(toViewIndex(viewRow), checked);
    },
    setRowCheckedAt(index, checked) {
      const s = get();
      const { selection, enableRowSelection, enableMultiRange } = s;
      if (!enableRowSelection || (checked && s.pivot) || !(index >= 0 && index < s.viewIndex.length)) return;
      const base = CompactSelection.adopt(selection.rows);
      const next = checked ? { ...selection, rows: base.add(index) } : removeRowFromSelection(selection, index, { multiRange: enableMultiRange });
      set({ selection: next, ...announceChecked(s, { selection: next }), rowRangeGesture: rowGestureAt(s, next, index, base, checked) });
    },
    setAllRowsChecked(checked) {
      const s = get();
      const { selection, viewIndex, enableRowSelection } = s;
      if (!enableRowSelection || (checked && s.pivot)) return;
      if (checked && s.checkedRowsLifetime === "across-filters" && s.totalRowCount !== undefined && viewHoldsUnloadedRows(s)) {
        get().actions.selectAllMatching();
        return;
      }
      const rows = checked ? CompactSelection.fromSingleSelection([0, viewIndex.length]) : CompactSelection.empty();
      const next = { ...selection, rows };
      const forget = checked ? {} : { hiddenCheckedRowIds: NO_HIDDEN_CHECKED_ROWS, allMatching: false };
      set({ selection: next, ...announceChecked(s, { selection: next, ...forget }), rowRangeGesture: null, ...forget });
    },
    selectAllMatching() {
      const s = get();
      if (s.pivot) {
        if (process.env.NODE_ENV !== "production") warnOnce("pivot checks", "selectAllMatching() does nothing under pivot: pivot rows cannot be checked");
        return { ok: false, reason: "disabled" };
      }
      if (!s.enableRowSelection) return { ok: false, reason: "disabled" };
      // The held rows belong to the previous spec: a check of the current one waits for its count.
      if (s.serverHeld) return { ok: false, reason: "server-held" };
      const total = matchingRowTotal(s);
      if (total === undefined) {
        if (s.sortMode === "server" || s.filterMode === "server" || viewHoldsUnloadedRows(s)) return { ok: false, reason: "needs-total-row-count" };
        get().actions.setAllRowsChecked(true);
        return { ok: true };
      }
      if (s.checkedRowsLifetime !== "across-filters") return { ok: false, reason: "needs-across-filters" };
      const next = { ...s.selection, rows: CompactSelection.fromSingleSelection([0, s.viewIndex.length]) };
      set({
        selection: next,
        liveAnnouncement:
          typeof total === "number"
            ? nextAnnouncement(s.liveAnnouncement, "rowsChecked", total)
            : nextAnnouncement(s.liveAnnouncement, "rowsChecked", s.viewIndex.length, true),
        rowRangeGesture: null,
        hiddenCheckedRowIds: NO_HIDDEN_CHECKED_ROWS,
        allMatching: true,
      });
      return { ok: true };
    },
  };
}
