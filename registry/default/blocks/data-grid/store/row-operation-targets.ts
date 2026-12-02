import { getSelectedViewRows } from "../selection";
import { keepsCheckedRows, onlyHiddenRowsChecked } from "./hidden-checked-rows";
import type { DataGridStoreState, RowActionSkipReason } from "./types";
import { dataIndexOf } from "./view-rows";

type TargetSource = Pick<DataGridStoreState, "checkedRowsLifetime" | "selection" | "hiddenCheckedRowIds" | "allMatching"> &
  Partial<Pick<DataGridStoreState, "treeChecks" | "viewIndex" | "data" | "getRowId">>;

export type RowOperationTargets =
  | {
      /** View rows; under `checkSubtree` only the shown part of the checked rows, so pass `rowIds` to `deleteRows` or `duplicateRows`. */
      rows: number[];
      /** The ids the action takes: under `checkSubtree` every checked row in tree order, collapsed rows included; else the ids of `rows`. */
      rowIds: readonly string[];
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
  const rowIds = s.data && s.viewIndex && s.getRowId ? rows.flatMap((row) => {
    const dataRow = dataIndexOf(s.viewIndex!, row);
    return dataRow === undefined || s.data![dataRow] === undefined ? [] : [s.getRowId!(s.data![dataRow], dataRow)];
  }) : [];
  return { rows, rowIds };
}
