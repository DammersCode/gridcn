import type { StoreApi } from "zustand/vanilla";
import { viewIndex as toViewIndex, type GridSelection } from "../types";
import { CompactSelection } from "../selection/compact-selection";
import { applyRowRange, isRowRangeLive, type RowRangeGesture } from "../selection/row-range-gesture";
import { removeRowFromSelection } from "../selection";
import { clampIndex } from "./compute";
import { hiddenCheckedRowsActive, MAX_HIDDEN_CHECKED_ROWS, NO_HIDDEN_CHECKED_ROWS, NO_REMEMBERED_ROWS } from "./hidden-checked-rows";
import { treeChecksOf, type TreeChecks } from "./checked-rows";
import type { CheckPatch } from "./tree-checks";
import { warnViewIndexIds, type DataWriteContext } from "./data-write";
import { viewRowOfDataIndex, type RowIndexCache } from "./row-index";
import { nextAnnouncement } from "./announcements";
import { matchingRowTotal } from "./matching-total";
import { checkedTotal } from "./selected-rows";
import type { DataGridActions, DataGridStoreState } from "./types";
import { dataIndexAt } from "./view-rows";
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

const checkTotal = (checks: TreeChecks | null) => (checks ? (checks.count ?? checks.checked.length) : 0);

/** Keeps the row channel derived from the check rule: a write that moves the rows carries the rule, and one that only empties the row channel resets it. */
export function keepTreeChecks(s: DataGridStoreState, patch: Partial<DataGridStoreState>): Partial<DataGridStoreState> {
  if (!s.treeChecks || "treeChecks" in patch) return patch;
  const next = { ...s, ...patch };
  const carried = next.data !== s.data || next.viewIndex !== s.viewIndex ? treeChecksOf(next)?.carry(s, next) : undefined;
  if (carried) return { ...patch, treeChecks: carried.treeChecks, selection: { ...next.selection, rows: carried.selection.rows } };
  return patch.selection && patch.selection.rows !== s.selection.rows && patch.selection.rows.length === 0 ? { ...patch, treeChecks: null } : patch;
}

/** The check rule of a `checkSubtree` tree after a row number click: a plain click checks only `index` with its subtree, Ctrl toggles it, Shift checks the range from `from`. */
export function treeRowClick(s: DataGridStoreState, index: number, additive: boolean | undefined, from: number | undefined): CheckPatch {
  const checks = treeChecksOf(s);
  const row = dataIndexAt(s, index);
  if (!checks || row === undefined) return undefined;
  if (from !== undefined) return checks.range(s, from, index, true, null);
  return checks.click(s, row, additive ? !s.selection.rows.hasIndex(index) : true, !additive);
}

type CheckActions = Pick<DataGridActions, "checkRowRange" | "setRowChecked" | "setRowCheckedAt" | "setAllRowsChecked" | "selectAllMatching">;

/** The actions that check and uncheck rows through the row markers, the header box, and "select all matching". */
export function createCheckActions({ set, get, dataWrite, rowIndexCache, warnOnce, announceChecked, rowGestureAt, restartRowGesture }: Deps): CheckActions {
  // The rule a live range gesture started from: each step applies the range to it again.
  const gestureBase = new WeakMap<RowRangeGesture, TreeChecks | null>();
  /** Writes a check rule patch with its announcement; a patch past the cap changes nothing and warns. */
  const applyTree = (s: DataGridStoreState, patch: CheckPatch, extra: Partial<DataGridStoreState> = {}): boolean => {
    if (patch === undefined) return false;
    if (patch === null) {
      if (process.env.NODE_ENV !== "production") warnOnce("check cap", `a check would pass ${MAX_HIDDEN_CHECKED_ROWS} check decisions, so the grid ignores it`);
      return true;
    }
    const after = checkTotal(patch.treeChecks);
    const announcement = after === checkTotal(s.treeChecks) ? {} : { liveAnnouncement: nextAnnouncement(s.liveAnnouncement, "rowsChecked", after, patch.treeChecks?.count === null) };
    set({ ...patch, ...announcement, ...extra });
    return true;
  };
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
      if (treeChecksOf(s)) {
        const base = live && !opts.commit ? (gestureBase.get(gesture) ?? s.treeChecks) : s.treeChecks;
        const patch = treeChecksOf(s)!.range(s, gesture.anchor, clamped, gesture.checked, base);
        const next = { ...gesture, rows: patch?.selection.rows ?? selection.rows, current: null, edge: clamped };
        gestureBase.set(next, base);
        if (!applyTree(s, patch, { rowRangeGesture: next })) set({ rowRangeGesture: next });
        return;
      }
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
      if (dataRowIndex !== undefined && s.enableRowSelection && applyTree(s, treeChecksOf(s)?.click(s, dataRowIndex, checked))) return;
      const viewRow = dataRowIndex === undefined ? -1 : viewRowOfDataIndex(s.viewIndex, dataRowIndex);
      if (viewRow >= 0) get().actions.setRowCheckedAt(toViewIndex(viewRow), checked);
    },
    setRowCheckedAt(index, checked) {
      const s = get();
      const { selection, enableRowSelection, enableMultiRange } = s;
      if (!enableRowSelection || (checked && s.pivot) || !(index >= 0 && index < s.viewIndex.length)) return;
      const base = CompactSelection.adopt(selection.rows);
      const row = dataIndexAt(s, index) ?? -1;
      const patch = row >= 0 ? treeChecksOf(s)?.click(s, row, checked) : undefined;
      if (patch) {
        const gesture = rowGestureAt(s, patch.selection, index, base, checked);
        gestureBase.set(gesture, s.treeChecks);
        applyTree(s, patch, { rowRangeGesture: gesture });
        return;
      }
      if (patch === null) return void applyTree(s, null);
      const next = checked ? { ...selection, rows: base.add(index) } : removeRowFromSelection(selection, index, { multiRange: enableMultiRange });
      set({ selection: next, ...announceChecked(s, { selection: next }), rowRangeGesture: rowGestureAt(s, next, index, base, checked) });
    },
    setAllRowsChecked(checked) {
      const s = get();
      const { selection, viewIndex, enableRowSelection } = s;
      if (!enableRowSelection || (checked && s.pivot)) return;
      const checks = treeChecksOf(s);
      if (checks) {
        if (!checked) return void applyTree(s, { selection: { ...selection, rows: CompactSelection.empty() }, ...NO_REMEMBERED_ROWS }, { rowRangeGesture: null });
        // A server tree checks the whole result only while it holds unloaded rows; a client tree only without a filter and a page.
        const wholeResult = checks.isServer(s) ? viewHoldsUnloadedRows(s) : !checks.paged(s) && s.filterState.length === 0;
        return void applyTree(s, checks.checkKept(s, wholeResult), { rowRangeGesture: null });
      }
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
      const checks = treeChecksOf(s);
      if (checks) {
        const server = checks.isServer(s);
        const loaded = s.viewIndex.filter((row) => row >= 0 && s.data[row] !== undefined).length;
        const moreThanKept = server ? (typeof total === "number" ? total > loaded : viewHoldsUnloadedRows(s)) : checks.paged(s);
        if (!moreThanKept) {
          if (!server && (s.sortMode === "server" || s.filterMode === "server")) return { ok: false, reason: "needs-total-row-count" };
          get().actions.setAllRowsChecked(true);
          return { ok: true };
        }
        if (!hiddenCheckedRowsActive(s)) return { ok: false, reason: "needs-across-filters" };
        const patch = server || s.filterState.length === 0 ? checks.checkKept(s, true) : checks.checkKept(s, false, true);
        applyTree(s, patch, { rowRangeGesture: null });
        return patch === null ? { ok: false, reason: "too-many-checks" } : { ok: true };
      }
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
