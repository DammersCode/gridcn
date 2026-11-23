import { useShallow } from "zustand/react/shallow";
import { treeColumnIndex } from "../interaction/event-ownership";
import { useDataGridStore } from "../store/provider";
import type { DataGridStoreState } from "../store/types";
import { viewShapeOf } from "../store/view-shape";

/** What the tree column cell of one view row shows. */
export type TreeCellMeta = {
  /** The visible column index of the tree column. */
  col: number;
  level: number;
  /** `null` on a row without children. */
  expanded: boolean | null;
  /** True while a filter holds the parent open, so a toggle would show no change. */
  held: boolean;
};

/** The tree cell meta of `viewRow`; `null` outside a tree view. */
export function treeCellMetaAt(s: DataGridStoreState, viewRow: number): TreeCellMeta | null {
  if (s.groupLayout !== null) return null;
  const shape = viewShapeOf(s);
  if (!shape) return null;
  const expandable = shape.expandable(s, viewRow);
  return {
    col: treeColumnIndex(s),
    level: shape.position(s, viewRow)?.level ?? 1,
    expanded: expandable ? shape.expanded(s, viewRow) : null,
    held: expandable && s.filterState.length > 0,
  };
}

/** The tree cell meta of a view row; one subscription per row that re-renders only when this row's meta changes. */
export function useDataGridTreeCellMeta(viewRow: number): TreeCellMeta | null {
  return useDataGridStore(useShallow((s) => treeCellMetaAt(s, viewRow)));
}
