import type { StoreApi } from "zustand/vanilla";
import { viewIndex as toViewIndex, type GridSelection } from "../types";
import { CompactSelection } from "../selection/compact-selection";
import { applyRowRange, isRowRangeLive, type RowRangeGesture } from "../selection/row-range-gesture";
import { removeRowFromSelection } from "../selection";
import { clampIndex } from "./compute";
import { NO_HIDDEN_CHECKED_ROWS, NO_REMEMBERED_ROWS } from "./hidden-checked-rows";
import { treeChecksOf, type CheckRule } from "./checked-rows";
import type { CheckPatch } from "./tree-checks";
import { isDataRowSelectable, isViewRowSelectable, withoutLoadedUnselectable, withoutNewUnselectable } from "./selectable-rows";
import { warnViewIndexIds, type DataWriteContext } from "./data-write-core";
import { viewRowOfDataIndex, type RowIndexCache } from "./row-index";
import { nextAnnouncement } from "./announcements";
import { matchingRowTotal } from "./matching-total";
import { checkedTotal } from "./selected-rows";
import type { DataGridActions, DataGridInternalActions, DataGridStoreState } from "./types";
import { dataIndexAt } from "./view-rows";
import { SERVER_HELD } from "./write-refusal";
// file-local declaration, so the literal below typechecks in consumers without @types/node
declare const process: { env: { NODE_ENV?: string | undefined } };

type CheckNext = Pick<DataGridStoreState, "selection"> & Partial<Pick<DataGridStoreState, "hiddenCheckedRowIds" | "allMatching">>;

/** The announcement for a selection change, or nothing when the checked total stays equal or is unknown. */
export function checkedChange(s: DataGridStoreState, next: CheckNext, resolveRowIds: () => ReadonlyMap<string, number>): Pick<DataGridStoreState, "liveAnnouncement"> | Record<string, never> {
  const after = checkedTotal({ ...s, ...next }, resolveRowIds);
  if (after === null || after === checkedTotal(s, resolveRowIds)) return {};
  return { liveAnnouncement: nextAnnouncement(s.liveAnnouncement, "rowsChecked", after) };
}

export function viewHoldsUnloadedRows(s: Pick<DataGridStoreState, "data"> & { viewIndex: readonly number[] }): boolean {
  return s.viewIndex.some((dataIndex) => dataIndex >= 0 && s.data[dataIndex] === undefined);
}

type Announce = (s: DataGridStoreState, next: CheckNext) => Partial<DataGridStoreState>;

/** The check rule that holds only the data row `dataIndex`; `undefined` when the row has not loaded. */
function oneRowRule(s: DataGridStoreState, checks: NonNullable<ReturnType<typeof treeChecksOf>>, dataIndex: number | undefined): CheckPatch {
  const row = dataIndex === undefined ? undefined : s.data[dataIndex];
  return row === undefined || dataIndex === undefined ? undefined : checks.fromIds(s, new Set([s.getRowId(row, dataIndex)]));
}

/**
 * The write that leaves only the view row `index` checked, for a grid that checks one row. It also ends the
 * remembered checks and "all matching", so a filter-hidden check cannot come back. `undefined` writes nothing.
 */
export function onlyRowChecked(s: DataGridStoreState, index: number, selection: GridSelection, announceChecked: Announce): (Partial<DataGridStoreState> & Pick<DataGridStoreState, "selection">) | undefined {
  const checks = treeChecksOf(s);
  if (checks) {
    const patch = oneRowRule(s, checks, dataIndexAt(s, index));
    return patch ? { ...patch, selection: { ...selection, rows: patch.selection.rows }, ...checks.announce(s, patch.treeChecks) } : undefined;
  }
  const only = CompactSelection.fromSingleSelection(index);
  const next: CheckNext = { selection: { ...selection, rows: only.equals(CompactSelection.adopt(selection.rows)) ? selection.rows : only }, hiddenCheckedRowIds: NO_HIDDEN_CHECKED_ROWS, allMatching: false };
  return { ...next, ...announceChecked(s, next) };
}

type Deps = {
  set: StoreApi<DataGridStoreState>["setState"];
  get: StoreApi<DataGridStoreState>["getState"];
  dataWrite: DataWriteContext;
  rowIndexCache: RowIndexCache;
  warnOnce: (key: string, message: string) => void;
  announceChecked: Announce;
  rowGestureAt: (s: DataGridStoreState, selection: GridSelection, anchor: number, base: CompactSelection, checked: boolean) => RowRangeGesture;
  restartRowGesture: (s: DataGridStoreState, target: number) => RowRangeGesture;
};

/** Keeps the row channel derived from the check rule of a tree through every store write. */
export const keepTreeChecks = (s: DataGridStoreState, patch: Partial<DataGridStoreState>): Partial<DataGridStoreState> =>
  (s.treeChecks && !("treeChecks" in patch) && treeChecksOf(s)?.keep(s, patch)) || patch;

type CheckActions = Pick<DataGridInternalActions, "_checkRowRangeAt"> & Pick<DataGridActions, "setRowChecked" | "setRowCheckedAt" | "setAllRowsChecked" | "selectAllMatching">;

/** The actions that check and uncheck rows through the row markers, the header box, and "select all matching". */
export function createCheckActions({ set, get, dataWrite, rowIndexCache, warnOnce, announceChecked, rowGestureAt, restartRowGesture }: Deps): CheckActions {
  // The rule a live range gesture started from: each step applies the range to it again.
  const gestureBase = new WeakMap<RowRangeGesture, CheckRule | null>();
  /** Writes a check rule patch with its announcement; a patch past the cap (the slot warned) changes nothing. */
  const applyTree = (s: DataGridStoreState, patch: CheckPatch, extra: Partial<DataGridStoreState> = {}): boolean => {
    if (patch === undefined) return false;
    if (patch === null) return true;
    const checks = treeChecksOf(s);
    if (!checks) return false;
    set({ ...patch, ...checks.announce(s, patch.treeChecks), ...extra });
    return true;
  };
  /** The check rule patch for one row: a single-row grid checks only that row. */
  const clickPatch = (s: DataGridStoreState, checks: ReturnType<typeof treeChecksOf>, dataIndex: number, checked: boolean): CheckPatch => {
    if (!checks) return undefined;
    return checked && !s.enableMultiRowSelection ? oneRowRule(s, checks, dataIndex) : checks.click(s, dataIndex, checked);
  };
  return {
    _checkRowRangeAt(target, opts = {}) {
      const s = get();
      const { selection, viewIndex, enableRowSelection, enableRangeSelection } = s;
      if (!enableRowSelection || s.pivot || viewIndex.length === 0) return;
      const clamped = clampIndex(target, viewIndex.length - 1);
      // Without range selection or with a single checked row, a Shift click only selects the row it hits.
      if (!enableRangeSelection || !s.enableMultiRowSelection) {
        get().actions.selectRowAt(clamped);
        return;
      }
      const prior = s.rowRangeGesture;
      const live = isRowRangeLive(prior, selection, viewIndex);
      let gesture = live ? prior : restartRowGesture(s, clamped);
      const channel = selection.rows instanceof CompactSelection ? selection.rows : null;
      if (live && opts.commit && channel) gesture = { ...gesture, base: channel };
      const checks = treeChecksOf(s);
      if (checks) {
        // A live gesture without a stored base reads the current rule, as range() does without one.
        const stored = gestureBase.get(gesture);
        const base = live && !opts.commit && stored !== undefined ? stored : checks.base(s);
        const patch = checks.range(s, gesture.anchor, clamped, gesture.checked, base);
        const next = { ...gesture, rows: patch?.selection.rows ?? selection.rows, current: null, edge: clamped };
        gestureBase.set(next, base);
        if (!applyTree(s, patch, { rowRangeGesture: next })) set({ rowRangeGesture: next });
        return;
      }
      const computed = withoutNewUnselectable(s, applyRowRange(gesture, clamped), gesture.base);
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
      if (dataRowIndex !== undefined && checked && !isDataRowSelectable(s, dataRowIndex)) return;
      // A single-row check replaces the rule, so a range gesture of the old rule ends with it.
      const gestureEnd = checked && !s.enableMultiRowSelection ? { rowRangeGesture: null } : {};
      if (dataRowIndex !== undefined && s.enableRowSelection && applyTree(s, clickPatch(s, treeChecksOf(s), dataRowIndex, checked), gestureEnd)) return;
      const viewRow = dataRowIndex === undefined ? -1 : viewRowOfDataIndex(s.viewIndex, dataRowIndex);
      if (viewRow >= 0) get().actions.setRowCheckedAt(toViewIndex(viewRow), checked);
    },
    setRowCheckedAt(index, checked) {
      const s = get();
      const { selection, enableRowSelection, enableMultiRange } = s;
      if (!enableRowSelection || (checked && s.pivot) || !(index >= 0 && index < s.viewIndex.length)) return;
      const base = CompactSelection.adopt(selection.rows);
      if (checked && !isViewRowSelectable(s, index)) return;
      if (checked && !s.enableMultiRowSelection) {
        const only = onlyRowChecked(s, index, selection, announceChecked);
        if (only) set({ ...only, rowRangeGesture: rowGestureAt(s, only.selection, index, base, true) });
        return;
      }
      const row = dataIndexAt(s, index) ?? -1;
      const checks = treeChecksOf(s);
      const patch = row >= 0 && checks ? checks.click(s, row, checked) : undefined;
      if (patch && checks) {
        const gesture = rowGestureAt(s, patch.selection, index, base, checked);
        gestureBase.set(gesture, checks.base(s));
        applyTree(s, patch, { rowRangeGesture: gesture });
        return;
      }
      if (patch === null) return;
      const next = checked ? { ...selection, rows: base.add(index) } : removeRowFromSelection(selection, index, { multiRange: enableMultiRange });
      set({ selection: next, ...announceChecked(s, { selection: next }), rowRangeGesture: rowGestureAt(s, next, index, base, checked) });
    },
    setAllRowsChecked(checked) {
      const s = get();
      const { selection, viewIndex, enableRowSelection } = s;
      if (!enableRowSelection || (checked && (s.pivot || !s.enableMultiRowSelection))) return;
      const checks = treeChecksOf(s);
      if (checks) {
        if (!checked) return void applyTree(s, { selection: { ...selection, rows: CompactSelection.empty() }, ...NO_REMEMBERED_ROWS }, { rowRangeGesture: null });
        return void applyTree(s, checks.headerCheck(s), { rowRangeGesture: null });
      }
      if (checked && s.checkedRowsLifetime === "across-filters" && s.totalRowCount !== undefined && viewHoldsUnloadedRows(s) && (!s.isRowSelectable || s.selectableFilter)) {
        get().actions.selectAllMatching();
        return;
      }
      const rows = checked ? withoutNewUnselectable(s, CompactSelection.fromSingleSelection([0, viewIndex.length]), selection.rows) : CompactSelection.empty();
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
      if (!s.enableRowSelection || !s.enableMultiRowSelection) return { ok: false, reason: "disabled" };
      // The held rows belong to the previous spec: a check of the current one waits for its count.
      if (s.serverHeld) return { ok: false, reason: SERVER_HELD };
      const total = matchingRowTotal(s);
      const checks = treeChecksOf(s);
      if (checks) {
        const answer = checks.allMatching(s, total);
        if (typeof answer === "object" && answer !== null && "ok" in answer) return answer;
        const patch = answer === "header" ? checks.headerCheck(s) : answer;
        applyTree(s, patch, { rowRangeGesture: null });
        return patch === null ? { ok: false, reason: "too-many-checks" } : { ok: true };
      }
      if (total === undefined) {
        if (s.sortMode === "server" || s.filterMode === "server" || viewHoldsUnloadedRows(s)) return { ok: false, reason: "needs-total-row-count" };
        get().actions.setAllRowsChecked(true);
        return { ok: true };
      }
      if (s.checkedRowsLifetime !== "across-filters") return { ok: false, reason: "needs-across-filters" };
      // Without a server rule, the all-matching range over unloaded rows cannot skip the unselectable ones.
      if (s.isRowSelectable && !s.selectableFilter) return { ok: false, reason: "disabled" };
      const next = { ...s.selection, rows: withoutLoadedUnselectable(s, CompactSelection.fromSingleSelection([0, s.viewIndex.length])) };
      set({
        selection: next,
        liveAnnouncement:
          typeof total === "number" && !s.selectableFilter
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
