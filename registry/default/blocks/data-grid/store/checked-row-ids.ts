import { useEffect, useLayoutEffect, useRef } from "react";
import type { StoreApi } from "zustand/vanilla";
import { warnDev } from "../is-dev";
import { CompactSelection } from "../selection/compact-selection";
import { treeChecksOf } from "./checked-rows";
import { hiddenCheckedRowsActive, MAX_HIDDEN_CHECKED_ROWS, NO_HIDDEN_CHECKED_ROWS } from "./hidden-checked-rows";
import { viewRowOfDataIndex, type RowIndexCache } from "./row-index";
import { readSelectedRows } from "./selected-rows";
import type { DataGridStoreState } from "./types";
import { callIsolated } from "./write-ack";
// file-local declaration, so the literal below typechecks in consumers without @types/node
declare const process: { env: { NODE_ENV?: string | undefined } };

/** The checked rows by id, hidden checks included; `null` while "all matching" is on, where the grid holds no list of ids. */
export function checkedRowIdsOf(s: DataGridStoreState): readonly string[] | null {
  if (s.treeChecks) return [...s.treeChecks.checkedIds, ...s.treeChecks.remembered];
  const read = readSelectedRows(s);
  return read.mode === "ids" ? read.ids : null;
}

function sameIds(a: readonly string[], b: readonly string[]): boolean {
  const setA = new Set(a);
  const setB = new Set(b);
  return setA.size === setB.size && [...setB].every((id) => setA.has(id));
}

/** The store patch that checks exactly `ids`: shown rows in the row channel, the others remembered while `checkedRowsLifetime="across-filters"` keeps hidden checks. */
export function checkedRowIdsPatch(s: DataGridStoreState, ids: readonly string[], rowIndexCache: RowIndexCache, warn: (key: string, message: string) => void): Partial<DataGridStoreState> | null {
  const current = checkedRowIdsOf(s);
  if (!s.enableRowSelection || (current && sameIds(current, ids))) return null;
  const tree = treeChecksOf(s)?.fromIds(s, new Set(ids));
  if (tree !== undefined) return tree;
  const dataRowById = rowIndexCache.resolve(s.data, s.getRowId);
  let rows = CompactSelection.empty();
  const hidden: string[] = [];
  for (const id of new Set(ids)) {
    const dataRowIndex = dataRowById.get(id);
    const viewRow = dataRowIndex === undefined ? -1 : viewRowOfDataIndex(s.viewIndex, dataRowIndex);
    if (viewRow >= 0) rows = rows.add(viewRow);
    else hidden.push(id);
  }
  const keep = hiddenCheckedRowsActive(s);
  if (!keep && hidden.length > 0 && process.env.NODE_ENV !== "production") {
    warn("checked ids hidden", `checkedRowIds names ${hidden.length} row(s) that are not in the view, and the grid drops them. Set checkedRowsLifetime="across-filters" to keep checks on hidden rows.`);
  }
  return {
    selection: { ...s.selection, rows },
    hiddenCheckedRowIds: keep && hidden.length > 0 ? new Set(hidden.slice(0, MAX_HIDDEN_CHECKED_ROWS)) : NO_HIDDEN_CHECKED_ROWS,
    allMatching: false,
  };
}

/** Calls `onCheckedRowIdsChange` when the user or code changes the set of checked ids, and applies a controlled `checkedRowIds` without calling it. */
export function useCheckedRowIds(store: StoreApi<DataGridStoreState>, checkedRowIds: readonly string[] | undefined, selectionControlled: boolean, owned: boolean): void {
  const warnedBoth = useRef(false);
  const applyingProp = useRef(false);
  useEffect(() => {
    if (!owned || checkedRowIds === undefined) return;
    if (selectionControlled && !warnedBoth.current && process.env.NODE_ENV !== "production") {
      warnedBoth.current = true;
      warnDev("checkedRowIds and selection both set the checked rows, so the one that changed last wins. Pass the checked rows in one of them.");
    }
    applyingProp.current = true;
    try {
      store.getState().actions.setCheckedRowIds(checkedRowIds);
    } finally {
      applyingProp.current = false;
    }
  }, [store, checkedRowIds, selectionControlled, owned]);
  useLayoutEffect(() => {
    if (!owned) return;
    let last = checkedRowIdsOf(store.getState());
    return store.subscribe((s, prev) => {
      if (s.selection.rows === prev.selection.rows && s.hiddenCheckedRowIds === prev.hiddenCheckedRowIds && s.treeChecks === prev.treeChecks && s.allMatching === prev.allMatching) return;
      const ids = checkedRowIdsOf(s);
      if (ids === null || (last !== null && sameIds(ids, last))) return;
      last = ids;
      const onChange = applyingProp.current ? undefined : s.onCheckedRowIdsChange;
      if (onChange) callIsolated("onCheckedRowIdsChange threw:", () => onChange([...ids]));
    });
  }, [store, owned]);
}
