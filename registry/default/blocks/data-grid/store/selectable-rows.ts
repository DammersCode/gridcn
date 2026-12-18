import { CompactSelection, compactSelectionFromRuns } from "../selection/compact-selection";
import { subtractRuns } from "../selection/subtract-runs";
import type { CompactSelectionLike } from "../types";
import type { DataGridStoreState } from "./types";
import { callOnce } from "./write-ack";
import { dataIndexAt } from "./view-rows";

type Source = Pick<DataGridStoreState, "data" | "getRowId" | "viewIndex" | "isRowSelectable"> & { dataWrite?: object | undefined };

/** Whether the data row accepts a check; an unloaded row does not, since the predicate cannot read it, and a predicate that throws rejects the row. */
export function isDataRowSelectable(s: Pick<Source, "data" | "getRowId" | "isRowSelectable"> & { dataWrite?: object | undefined }, dataIndex: number): boolean {
  const test = s.isRowSelectable;
  if (!test) return true;
  const row = s.data[dataIndex];
  return row !== undefined && callOnce(s.dataWrite, "isRowSelectable", () => test(row, s.getRowId(row, dataIndex)), () => false);
}

/** Whether the view row accepts a check; a group row always does. */
export function isViewRowSelectable(s: Source, viewRow: number): boolean {
  const dataIndex = dataIndexAt(s, viewRow);
  return dataIndex === undefined || isDataRowSelectable(s, dataIndex);
}

type LastAnswer = { rows: CompactSelectionLike; holdsAll: boolean };
type Entry = { data: readonly unknown[]; test: Source["isRowSelectable"]; getRowId: Source["getRowId"]; rows: CompactSelection; lastAnswer: LastAnswer | null };

const cache = new WeakMap<readonly number[], Entry>();

/** The cache entry of the view, rebuilt in one pass per view, data, or predicate change. */
function entryOf(s: Source): Entry {
  const hit = cache.get(s.viewIndex);
  if (hit && hit.data === s.data && hit.test === s.isRowSelectable && hit.getRowId === s.getRowId) return hit;
  const blocked: number[] = [];
  for (let viewRow = 0; viewRow < s.viewIndex.length; viewRow++) if (!isViewRowSelectable(s, viewRow)) blocked.push(viewRow);
  const entry: Entry = { data: s.data, test: s.isRowSelectable, getRowId: s.getRowId, rows: CompactSelection.fromArray(blocked), lastAnswer: null };
  cache.set(s.viewIndex, entry);
  return entry;
}

/** The view rows that do not accept a check. */
export function unselectableViewRows(s: Source): CompactSelection {
  return s.isRowSelectable ? entryOf(s).rows : CompactSelection.empty();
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

/** `rows` without the loaded view rows that refuse a check; unloaded rows stay, as the server rule decides them. */
export function withoutLoadedUnselectable(s: Source, rows: CompactSelection): CompactSelection {
  if (!s.isRowSelectable) return rows;
  const refused: number[] = [];
  for (let viewRow = 0; viewRow < s.viewIndex.length; viewRow++) {
    const dataIndex = dataIndexAt(s, viewRow);
    if (dataIndex !== undefined && s.data[dataIndex] !== undefined && !isDataRowSelectable(s, dataIndex)) refused.push(viewRow);
  }
  return refused.length === 0 ? rows : compactSelectionFromRuns(subtractRuns(rows.runs(), CompactSelection.fromArray(refused).runs()));
}

/** Whether every selectable view row is in `rows`, with at least one selectable row; the view keeps the last answer while `rows` stays the same object. */
export function holdsAllSelectable(s: Source, rows: CompactSelectionLike): boolean {
  const entry = entryOf(s);
  if (entry.lastAnswer?.rows === rows) return entry.lastAnswer.holdsAll;
  const gaps = subtractRuns([[0, s.viewIndex.length]], entry.rows.runs());
  const holdsAll = gaps.length > 0 && subtractRuns(gaps, rows.runs()).length === 0;
  entry.lastAnswer = { rows, holdsAll };
  return holdsAll;
}
