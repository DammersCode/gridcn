import { CompactSelection, compactSelectionFromRuns } from "../selection/compact-selection";
import { subtractRuns } from "../selection/subtract-runs";
import type { CompactSelectionLike } from "../types";
import type { DataGridStoreState } from "./types";
import { dataIndexAt } from "./view-rows";

type Source = Pick<DataGridStoreState, "data" | "getRowId" | "viewIndex" | "isRowSelectable">;

/** Whether the data row may be checked; an unloaded row counts as selectable because the predicate cannot read it. */
export function isDataRowSelectable(s: Pick<Source, "data" | "getRowId" | "isRowSelectable">, dataIndex: number): boolean {
  const row = s.data[dataIndex];
  return !s.isRowSelectable || row === undefined || s.isRowSelectable(row, s.getRowId(row, dataIndex));
}

/** Whether the view row may be checked; a group row always may. */
export function isViewRowSelectable(s: Source, viewRow: number): boolean {
  const dataIndex = dataIndexAt(s, viewRow);
  return dataIndex === undefined || isDataRowSelectable(s, dataIndex);
}

const cache = new WeakMap<readonly number[], { data: readonly unknown[]; test: Source["isRowSelectable"]; getRowId: Source["getRowId"]; rows: CompactSelection }>();

/** The view rows that may not be checked; one pass per view, data, or predicate change. */
export function unselectableViewRows(s: Source): CompactSelection {
  if (!s.isRowSelectable) return CompactSelection.empty();
  const hit = cache.get(s.viewIndex);
  if (hit && hit.data === s.data && hit.test === s.isRowSelectable && hit.getRowId === s.getRowId) return hit.rows;
  const blocked: number[] = [];
  for (let viewRow = 0; viewRow < s.viewIndex.length; viewRow++) if (!isViewRowSelectable(s, viewRow)) blocked.push(viewRow);
  const rows = CompactSelection.fromArray(blocked);
  cache.set(s.viewIndex, { data: s.data, test: s.isRowSelectable, getRowId: s.getRowId, rows });
  return rows;
}

/** `rows` without the unselectable rows that `prev` did not already hold: a host's own checks stay, a user action adds none. */
export function withoutNewUnselectable(s: Source, rows: CompactSelectionLike, prev: CompactSelectionLike): CompactSelection {
  const own = CompactSelection.adopt(rows);
  const blocked = unselectableViewRows(s);
  if (blocked.length === 0) return own;
  const added = subtractRuns(blocked.runs(), prev.runs());
  const kept = compactSelectionFromRuns(subtractRuns(rows.runs(), added));
  return kept.equals(own) ? own : kept;
}

/** Whether every selectable view row is in `rows`, with at least one selectable row. */
export function holdsAllSelectable(s: Source, rows: CompactSelectionLike): boolean {
  const gaps = subtractRuns([[0, s.viewIndex.length]], unselectableViewRows(s).runs());
  return gaps.length > 0 && subtractRuns(gaps, rows.runs()).length === 0;
}
