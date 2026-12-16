import type { GroupLayout } from "../group-types";
import type { DataGridStoreState } from "./types";
import { at as itemAt } from "../lib/typed";

const layoutsByView = new WeakMap<object, GroupLayout>();

/** Remembers the group rows that the entries below 0 of `view` name. */
export function registerGroupLayout(view: readonly number[], layout: GroupLayout): void {
  layoutsByView.set(view, layout);
}

/** The group rows of a grouped view; `null` for a view that holds none. */
export function groupLayoutOfView(view: ArrayLike<number>): GroupLayout | null {
  return layoutsByView.get(view) ?? null;
}

/** What a view row stands for across rebuilds: a data index, or the group id of a group row. `undefined` for a missing row. */
export function recordKeyAt(view: ArrayLike<number>, viewRow: number): number | string | undefined {
  const entry = view[viewRow];
  if (entry === undefined || entry >= 0) return entry;
  return groupLayoutOfView(view)?.rows[-entry - 1]?.id;
}

/** The view row that shows the group `groupId`, or -1. */
export function viewRowOfGroupId(view: readonly number[], groupId: string): number {
  const rows = groupLayoutOfView(view)?.rows;
  const at = rows ? rows.findIndex((row) => row.id === groupId) : -1;
  return at === -1 ? -1 : view.indexOf(-at - 1);
}

/** The store fields that map a view row to its data row. */
export type ViewRowsState = { readonly viewIndex: ArrayLike<number>; readonly data: readonly unknown[] };

/** What a view row shows: a data row, a group row (an entry below 0), or a hole (out of range or an unloaded row). */
export type ViewEntry =
  | { readonly kind: "data"; readonly dataIndex: number }
  | { readonly kind: "group"; readonly groupIndex: number }
  | { readonly kind: "hole"; readonly dataIndex?: number | undefined };

/** The data index at `viewRow` of `view`; `undefined` when the row is out of range or an entry below 0 names a group row. */
export function dataIndexOf(view: ArrayLike<number>, viewRow: number): number | undefined {
  const dataIndex = view[viewRow];
  return dataIndex !== undefined && dataIndex >= 0 ? dataIndex : undefined;
}

/** The data index shown at `viewRow`; `undefined` for a missing row or a group row. */
export function dataIndexAt(s: { readonly viewIndex: ArrayLike<number> }, viewRow: number): number | undefined {
  return dataIndexOf(s.viewIndex, viewRow);
}

/** The data row shown at `viewRow`; `undefined` for a missing row, an unloaded row, or a group row. */
export function rowAtViewRow(s: ViewRowsState, viewRow: number): unknown {
  const dataIndex = dataIndexOf(s.viewIndex, viewRow);
  return dataIndex === undefined ? undefined : s.data[dataIndex];
}

/** What the view shows at `viewRow`: a data row, a group row, or a hole. */
export function viewEntryAt(s: ViewRowsState, viewRow: number): ViewEntry {
  const entry = s.viewIndex[viewRow];
  if (entry === undefined) return { kind: "hole" };
  if (entry < 0) return { kind: "group", groupIndex: -entry - 1 };
  return s.data[entry] === undefined ? { kind: "hole", dataIndex: entry } : { kind: "data", dataIndex: entry };
}

/** Calls `fn` for every entry of `view` that names a data row, in view order. */
export function forEachDataIndex(view: ArrayLike<number>, fn: (dataIndex: number, viewRow: number) => void): void {
  for (let viewRow = 0; viewRow < view.length; viewRow++) {
    const dataIndex = itemAt(view, viewRow);
    if (dataIndex >= 0) fn(dataIndex, viewRow);
  }
}

/** The view row of each data index of `view`, -1 for a data index the view does not show. */
export function viewRowsByDataIndex(view: ArrayLike<number>): Int32Array {
  let size = 0;
  for (let viewRow = 0; viewRow < view.length; viewRow++) size = Math.max(size, (view[viewRow] ?? -1) + 1);
  // A typed array, not a Map: at 1M rows the Map build cost about 100 ms per row operation.
  const inverse = new Int32Array(size).fill(-1);
  for (let viewRow = 0; viewRow < view.length; viewRow++) {
    const dataIndex = view[viewRow] ?? -1;
    if (dataIndex >= 0) inverse[dataIndex] = viewRow;
  }
  return inverse;
}

/** Row id shown at `viewRow`: the group id for a group row, `undefined` for a missing row, and `holeId(dataIndex)` for an unloaded row. */
export function rowIdAtViewRow(
  s: ViewRowsState & { getRowId: DataGridStoreState["getRowId"] },
  viewRow: number,
  holeId?: (dataIndex: number) => string,
): string | undefined {
  const dataIndex = dataIndexOf(s.viewIndex, viewRow);
  if (dataIndex === undefined) return recordKeyAt(s.viewIndex, viewRow) as string | undefined; // the view index holds the key of this row
  const row = s.data[dataIndex];
  return row === undefined ? holeId?.(dataIndex) : s.getRowId(row, dataIndex);
}

type RowIdsEntry = { data: readonly unknown[]; getRowId: DataGridStoreState["getRowId"]; viewRows: readonly number[]; ids: (string | undefined)[] };
// keyed on the view index, so a new window over the same view reuses the ids it already read
const rowIdsCache = new WeakMap<ArrayLike<number>, RowIdsEntry>();

/** {@link rowIdAtViewRow} of each of `viewRows`; the ids of the last window are kept while the view, the data and `getRowId` stay, so pass one `holeId` per grid. */
export function rowIdsAtViewRows(s: ViewRowsState & { getRowId: DataGridStoreState["getRowId"] }, viewRows: readonly number[], holeId: (dataIndex: number) => string): (string | undefined)[] {
  const kept = rowIdsCache.get(s.viewIndex);
  const current = kept && kept.data === s.data && kept.getRowId === s.getRowId ? kept : null;
  if (current?.viewRows === viewRows) return current.ids;
  const known = new Map<number, string | undefined>();
  current?.viewRows.forEach((viewRow, i) => known.set(viewRow, current.ids[i]));
  const ids = viewRows.map((viewRow) => (known.has(viewRow) ? known.get(viewRow) : rowIdAtViewRow(s, viewRow, holeId)));
  rowIdsCache.set(s.viewIndex, { data: s.data, getRowId: s.getRowId, viewRows, ids });
  return ids;
}

/** The index into `groupLayout.rows` of the group row at `viewRow`; `undefined` for a data row or a missing row. */
export function groupIndexAt(view: ArrayLike<number>, viewRow: number): number | undefined {
  const entry = view[viewRow];
  return entry !== undefined && entry < 0 ? -entry - 1 : undefined;
}
