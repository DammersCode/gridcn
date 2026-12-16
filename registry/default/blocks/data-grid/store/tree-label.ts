import { toSafeText } from "../cell-types/safe-text";
import { reportTextThrow } from "../cell-types/display-text";
import { getCellValue } from "../columns/column-helpers";
import { treeColumnIndex } from "../columns/visible-column-index";
import type { CellType } from "../types";
import type { AnyColumnDef, DataGridStoreState } from "./types";

/** The store fields that give the text of a tree row's label. */
export type TreeLabelState = Pick<DataGridStoreState, "visibleColumns" | "treeToggleColumn" | "cellTypes" | "labels">;

/** The display text of a tree column value; it names the row in its toggle, its menu item, and announcements. */
export function treeRowText(value: unknown, column: AnyColumnDef, cellType: CellType | undefined, empty: string): string {
  const format = cellType?.toDisplayText ?? cellType?.toText;
  let text: string;
  try {
    text = format ? toSafeText(format(value, column.options)) : toSafeText(value);
  } catch (error) {
    if (format) reportTextThrow(format, error);
    text = toSafeText(value);
  }
  return text || empty;
}

/** The name of `row` in its tree column; the empty-group label for a missing row or column. */
export function treeRowLabel(s: TreeLabelState, row: unknown): string {
  const column = s.visibleColumns[treeColumnIndex(s)];
  if (!column || row === undefined) return s.labels.grouping.empty;
  let value: unknown;
  try {
    value = getCellValue<unknown, typeof column>(row, column);
  } catch {
    // the cell of this value reports the throw
    return s.labels.grouping.empty;
  }
  return treeRowText(value, column, s.cellTypes[column.type ?? "text"], s.labels.grouping.empty);
}
