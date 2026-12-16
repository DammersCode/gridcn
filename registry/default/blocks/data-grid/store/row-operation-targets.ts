import { getSelectedViewRows } from "../selection";
import { keepsCheckedRows, onlyHiddenRowsChecked } from "./hidden-checked-rows";
import type { DataGridStoreState, ReadableStoreState, RowActionSkipReason } from "./types";
import { dataIndexOf } from "./view-rows";

/** The store fields that decide which rows a row operation acts on. */
export type TargetSource = Pick<DataGridStoreState, "checkedRowsLifetime" | "selection" | "hiddenCheckedRowIds" | "allMatching"> &
  Partial<Pick<ReadableStoreState, "treeChecks" | "viewIndex" | "data" | "getRowId">>;

/** The rows that a row operation acts on, as view rows or as row ids. */
export type RowOperationTargets =
  | {
      /** View rows; on a tree with a check rule only the shown part of the checked rows, so pass `rowIds` to `deleteRows` or `duplicateRows`. */
      rows: number[];
      /**
       * The ids the action takes: on a tree with a check rule every checked row in tree order, collapsed rows included; else the ids of the loaded
       * rows of `rows`. Present when the source passes `data`, `viewIndex`, and `getRowId`, or `treeChecks` that check a row; without it, act on `rows`.
       */
      rowIds?: readonly string[] | undefined;
      reason?: undefined;
    }
  | { rows: []; rowIds: readonly []; reason: Extract<RowActionSkipReason, "all-matching" | "hidden-rows-only"> };

/**
 * The rows a delete, duplicate, or move acts on: the checked rows, else every row the cell
 * ranges cover, else `fallbackRow`. No rows and a reason when the checked rows are not in the grid.
 */
export function rowOperationTargets(s: TargetSource, fallbackRow: number | null | undefined): RowOperationTargets {
  const checks = s.treeChecks;
  if (checks?.checked.length) return { rows: getSelectedViewRows(s.selection, { checkedRowsOnly: true }), rowIds: checks.checkedIds };
  if (checks ? checks.remembered.length > 0 && keepsCheckedRows(s) : onlyHiddenRowsChecked(s)) return { rows: [], rowIds: [], reason: s.allMatching ? "all-matching" : "hidden-rows-only" };
  const selected = getSelectedViewRows(s.selection, { checkedRowsOnly: keepsCheckedRows(s) });
  const rows = selected.length > 0 ? selected : fallbackRow == null ? [] : [fallbackRow];
  const { data, viewIndex, getRowId } = s;
  if (!data || !viewIndex || !getRowId) return { rows };
  const rowIds = rows.flatMap((row) => {
    const dataRow = dataIndexOf(viewIndex, row);
    return dataRow === undefined || data[dataRow] === undefined ? [] : [getRowId(data[dataRow], dataRow)];
  });
  return { rows, rowIds };
}
