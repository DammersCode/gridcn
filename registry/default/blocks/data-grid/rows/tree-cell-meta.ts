import { useShallow } from "zustand/react/shallow";
import { treeColumnIndex } from "../interaction/event-ownership";
import { useDataGridStore } from "../store/provider";
import type { DataGridStoreState } from "../store/types";
import { fullViewOf } from "../store/compute";
import { serverTreeStatusAt, treeParentsHeldOpen } from "../store/server-tree-view";
import { viewShapeOf } from "../store/view-shape";

/** What the tree column cell of one view row shows. */
export type TreeCellMeta = {
  /** The visible column index of the tree column. */
  col: number;
  level: number;
  /** `null` on a row without children. */
  expanded: boolean | null;
  /** True while a filter or a server search holds the parent open, so a toggle would show no change. */
  held: boolean;
  /** The child list of a server tree parent while it loads or after it failed. */
  status?: "loading" | "failed";
};

/** The tree cell meta of `viewRow`; `null` outside a tree view. */
export function treeCellMetaAt(s: DataGridStoreState, viewRow: number): TreeCellMeta | null {
  if (s.groupLayout !== null) return null;
  const shape = viewShapeOf(s);
  if (!shape) return null;
  const expandable = shape.expandable(s, viewRow);
  const status = serverTreeStatusAt(fullViewOf(s.viewIndex), viewRow);
  return {
    col: treeColumnIndex(s),
    level: shape.position(s, viewRow)?.level ?? 1,
    expanded: expandable ? shape.expanded(s, viewRow) : null,
    held: expandable && treeParentsHeldOpen(s),
    ...(status ? { status } : null),
  };
}

/** The tree cell meta of a view row; one subscription per row that re-renders only when this row's meta changes. */
export function useDataGridTreeCellMeta(viewRow: number): TreeCellMeta | null {
  return useDataGridStore(useShallow((s) => treeCellMetaAt(s, viewRow)));
}
