import { serverSpecOf, type ServerSpec } from "../server-spec";
import type { FilterNode } from "../filter-spec";
import type { DataGridStoreState } from "./types";
import { viewRowOfDataIndex } from "./row-index";
import { matchingRowTotal } from "./matching-total";
import { dataIndexAt, dataIndexOf, rowAtViewRow } from "./view-rows";
import { forEachMember } from "../selection/compact-selection";
import { treeChecksOf } from "./checked-rows";

/** The selection as a value a bulk action sends to a server. */
export type DataGridSelectedRows =
  | {
      mode: "ids";
      /** Row ids of the checked loaded rows and the remembered ones. Unloaded rows have no id and are left out. */
      ids: readonly string[];
      excludedIds: readonly [];
      count: number;
    }
  | {
      mode: "allMatching";
      ids: readonly [];
      /** Every row of the result is selected except these: the remembered exclusions and the unchecked loaded rows. */
      excludedIds: readonly string[];
      /** `totalRowCount` minus the exclusions; `null` when the size of the result is unknown, or with `selectableFilter`. */
      count: number | null;
      /** The sort, filters, and search text the grid held when the value was read. */
      spec: ServerSpec;
      /** The grid's `selectableFilter`, present only when set: the selection is the rows that match `spec` and it, minus `excludedIds`. */
      selectableFilter?: FilterNode | undefined;
    }
  | {
      mode: "tree";
      /** The state of a row with no decided ancestor-or-self. */
      all: boolean;
      /** Rows checked with their subtree: each row below inherits the check up to the next decided row. */
      checkedIds: readonly string[];
      /** Rows unchecked with their subtree: each row below inherits the uncheck up to the next decided row. */
      uncheckedIds: readonly string[];
      /** Rows checked on their own: the row is selected, and its subtree acts as unchecked. */
      exactIds: readonly string[];
      /** Rows whose own state is checked but which show mixed: they are not selected. */
      mixedIds: readonly string[];
      /** The selected rows; `null` unless every subtree that inherits a check is loaded. */
      count: number | null;
      /** The spec every inheriting decision was made under: a row that inherits its check is selected only while `spec` keeps it. */
      spec: ServerSpec;
    };

type RowsSelection = { selection: Pick<DataGridStoreState["selection"], "rows"> };

type Source = Partial<Pick<DataGridStoreState, "checkSubtree" | "treeChecks" | "selectableFilter">> & RowsSelection & Pick<DataGridStoreState, "hiddenCheckedRowIds" | "allMatching" | "data" | "viewIndex" | "getRowId" | "totalRowCount" | "sortState" | "filterState" | "filterJoin" | "searchText" | "groupLayout"> & Partial<Pick<DataGridStoreState, "groupMode" | "serverHeld">>;

type CountSource = RowsSelection & Pick<DataGridStoreState, "hiddenCheckedRowIds" | "data" | "viewIndex" | "totalRowCount" | "groupLayout"> & Partial<Pick<DataGridStoreState, "groupMode" | "serverHeld" | "selectableFilter">>;

const excludedOutsideViewCache = new WeakMap<ReadonlySet<string>, { data: readonly unknown[]; viewIndex: readonly number[]; count: number }>();

function excludedOutsideView(s: CountSource, resolveRowIds: () => ReadonlyMap<string, number>): number {
  const excluded = s.hiddenCheckedRowIds;
  if (excluded.size === 0) return 0;
  const cached = excludedOutsideViewCache.get(excluded);
  if (cached && cached.data === s.data && cached.viewIndex === s.viewIndex) return cached.count;
  const dataRowById = resolveRowIds();
  let count = 0;
  for (const id of excluded) {
    const dataRow = dataRowById.get(id);
    if (dataRow === undefined || viewRowOfDataIndex(s.viewIndex, dataRow) < 0) count++;
  }
  excludedOutsideViewCache.set(excluded, { data: s.data, viewIndex: s.viewIndex, count });
  return count;
}

/**
 * The `count` of {@link readSelectedRows} in "all matching" mode without listing the ids: `totalRowCount`
 * minus the unchecked loaded view rows and the exclusions outside the view. Linear in the unchecked view rows and the exclusions; the row-id map is built on a cache miss.
 */
export function allMatchingCheckedCount(s: CountSource, resolveRowIds: () => ReadonlyMap<string, number>): number | null {
  const total = matchingRowTotal(s);
  // The server rule decides how many rows of the result count.
  if (typeof total !== "number" || s.selectableFilter) return null;
  const viewLength = s.viewIndex.length;
  let unchecked = 0;
  const countGap = (start: number, end: number): void => {
    for (let viewRow = start; viewRow < end; viewRow++) if (rowAtViewRow(s, viewRow) !== undefined) unchecked++;
  };
  let cursor = 0;
  for (const [start, end] of s.selection.rows.runs()) {
    countGap(cursor, Math.min(start, viewLength));
    cursor = Math.max(cursor, end);
  }
  countGap(cursor, viewLength);
  return Math.max(0, total - unchecked - excludedOutsideView(s, resolveRowIds));
}

type CheckedState = Pick<DataGridStoreState, "selection" | "hiddenCheckedRowIds" | "allMatching" | "data" | "viewIndex" | "totalRowCount" | "groupLayout"> & Partial<Pick<DataGridStoreState, "groupMode">>;

/** The checked total: the data rows of the rows channel plus the hidden checked rows, or the "all matching" count (`null` for a result of unknown size). */
export function checkedTotal(s: CheckedState, resolveRowIds: () => ReadonlyMap<string, number>): number | null {
  if (s.allMatching) return allMatchingCheckedCount(s, resolveRowIds);
  let rows = s.selection.rows.length;
  if (s.groupLayout !== null) {
    forEachMember(s.selection.rows.runs(), (viewRow) => {
      if (dataIndexOf(s.viewIndex, viewRow) === undefined) rows -= 1;
    });
  }
  return rows + s.hiddenCheckedRowIds.size;
}

/** Reads the checked rows as ids, or as "all matching except these ids". */
export function readSelectedRows(s: Source): DataGridSelectedRows {
  const tree = treeChecksOf(s)?.selectedRows({ ...s, treeChecks: s.treeChecks ?? null });
  if (tree) return tree;
  const { rows } = s.selection;
  if (!s.allMatching) {
    const ids: string[] = [];
    for (const [start, end] of rows.runs()) {
      for (let viewRow = start; viewRow < end; viewRow++) {
        const dataRow = dataIndexAt(s, viewRow);
        const record = dataRow === undefined ? undefined : s.data[dataRow];
        if (dataRow !== undefined && record !== undefined) ids.push(s.getRowId(record, dataRow));
      }
    }
    for (const id of s.hiddenCheckedRowIds) ids.push(id);
    return { mode: "ids", ids, excludedIds: [], count: ids.length };
  }
  const excluded = new Set(s.hiddenCheckedRowIds);
  // Walk the checked runs and the gaps between them; the unchecked rows are the gaps.
  const uncheckedGap = (start: number, end: number): void => {
    for (let viewRow = start; viewRow < end; viewRow++) {
      const dataRow = dataIndexAt(s, viewRow);
      if (dataRow === undefined) continue;
      const record = s.data[dataRow];
      if (record !== undefined) excluded.add(s.getRowId(record, dataRow));
    }
  };
  let cursor = 0;
  for (const [start, end] of rows.runs()) {
    uncheckedGap(cursor, Math.min(start, s.viewIndex.length));
    for (let viewRow = start; viewRow < Math.min(end, s.viewIndex.length); viewRow++) {
      const dataRow = dataIndexAt(s, viewRow);
      if (dataRow === undefined) continue;
      const record = s.data[dataRow];
      if (record !== undefined && excluded.size > 0) excluded.delete(s.getRowId(record, dataRow));
    }
    cursor = Math.max(cursor, end);
  }
  uncheckedGap(cursor, s.viewIndex.length);
  const total = matchingRowTotal(s);
  return {
    mode: "allMatching",
    ids: [],
    excludedIds: [...excluded],
    count: typeof total === "number" && !s.selectableFilter ? Math.max(0, total - excluded.size) : null,
    spec: serverSpecOf(s),
    ...(s.selectableFilter ? { selectableFilter: s.selectableFilter } : null),
  };
}

/** True when every field {@link readSelectedRows} reads is the same in `a` and `b`; a value write that changes a row id bumps `rowIdentityVersion`, so `data` counts through it. */
export function sameSelectedRowsInputs(a: DataGridStoreState, b: DataGridStoreState): boolean {
  return (
    a.selection.rows === b.selection.rows &&
    a.hiddenCheckedRowIds === b.hiddenCheckedRowIds &&
    a.allMatching === b.allMatching &&
    a.viewIndex === b.viewIndex &&
    a.getRowId === b.getRowId &&
    a.totalRowCount === b.totalRowCount &&
    a.sortState === b.sortState &&
    a.filterState === b.filterState &&
    a.filterJoin === b.filterJoin &&
    a.searchText === b.searchText &&
    a.searchOptions === b.searchOptions &&
    a.rowIdentityVersion === b.rowIdentityVersion &&
    a.serverHeld === b.serverHeld &&
    a.treeChecks === b.treeChecks &&
    a.groupLayout === b.groupLayout &&
    a.groupMode === b.groupMode &&
    a.checkSubtree === b.checkSubtree &&
    a.selectableFilter === b.selectableFilter
  );
}
