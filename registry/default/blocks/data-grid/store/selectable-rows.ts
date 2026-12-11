import { CompactSelection, compactSelectionFromRuns } from "../selection/compact-selection";
import { subtractRuns } from "../selection/subtract-runs";
import type { CompactSelectionLike } from "../types";
import type { DataGridStoreState } from "./types";
import { callOnce } from "./write-ack";
import { dataIndexAt } from "./view-rows";

type Source = Pick<DataGridStoreState, "data" | "getRowId" | "viewIndex" | "isRowSelectable"> & { dataWrite?: object | undefined };

/** Whether the data row may be checked; an unloaded row may not, since the predicate cannot read it, and a predicate that throws rejects the row. */
export function isDataRowSelectable(s: Pick<Source, "data" | "getRowId" | "isRowSelectable"> & { dataWrite?: object | undefined }, dataIndex: number): boolean {
  const test = s.isRowSelectable;
  if (!test) return true;
  const row = s.data[dataIndex];
  return row !== undefined && callOnce(s.dataWrite, "isRowSelectable", () => test(row, s.getRowId(row, dataIndex)), () => false);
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

let lastHeld: { rows: CompactSelectionLike; blocked: CompactSelection; length: number; held: boolean } | null = null;

/** Whether every selectable view row is in `rows`, with at least one selectable row; the last answer is reused while the inputs stay the same objects. */
export function holdsAllSelectable(s: Source, rows: CompactSelectionLike): boolean {
  const blocked = unselectableViewRows(s);
  if (lastHeld?.rows === rows && lastHeld.blocked === blocked && lastHeld.length === s.viewIndex.length) return lastHeld.held;
  const gaps = subtractRuns([[0, s.viewIndex.length]], blocked.runs());
  const held = gaps.length > 0 && subtractRuns(gaps, rows.runs()).length === 0;
  lastHeld = { rows, blocked, length: s.viewIndex.length, held };
  return held;
}
