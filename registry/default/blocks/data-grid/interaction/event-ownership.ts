import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import type { GridAction } from "../types";
import { GRID_ATTR, gridAttrSelector } from "../data-attributes";
import { closestComposed, closestGridRoot } from "./closest-grid-root";
import { groupRowExpandable } from "../store/group-positions";
import type { DataGridStoreState } from "../store/types";
import { groupIndexAt } from "../store/view-rows";
import { viewShapeOf } from "../store/view-shape";

export const GROUP_ROW_ACTIONS: ReadonlySet<GridAction> = new Set(["toggleGroupRow", "expandGroupRow", "collapseGroupRow"]);

/** The visible column that shows the indent and the toggle of a tree: `treeColumn` while it shows, else the first one. */
export function treeColumnIndex(s: Pick<DataGridStoreState, "treeColumn" | "visibleColumns">): number {
  return s.treeColumn === undefined ? 0 : Math.max(0, s.visibleColumns.findIndex((column) => column.id === s.treeColumn));
}

type HierarchyState = Pick<DataGridStoreState, "activeCell" | "viewIndex" | "groupLayout" | "pivot" | "groupBy" | "treeColumn" | "visibleColumns">;

/**
 * Whether a row action of {@link GROUP_ROW_ACTIONS} applies at the active cell: all three on a group row that opens, and in the
 * tree column of a tree only ArrowRight and ArrowLeft, so that Enter and Space still edit the data row.
 */
export function offersHierarchyAction(s: HierarchyState, action: GridAction): boolean {
  const active = s.activeCell;
  if (!active) return false;
  const groupIndex = groupIndexAt(s.viewIndex, active.row);
  const node = groupIndex === undefined ? undefined : s.groupLayout?.rows[groupIndex];
  if (node) return groupRowExpandable(s, node);
  return action !== "toggleGroupRow" && s.groupLayout === null && active.col === treeColumnIndex(s) && viewShapeOf(s) !== null;
}

/** Options of {@link isOwnEvent}. */
export type OwnEventOptions<TEvent> = {
  /** Lets a key event from inside the grid's own detail element reach the grid when it returns `true`. */
  allowedKeys?: (event: TEvent) => boolean;
};

/**
 * Whether the grid at `root` owns an event: its target sits in this grid, outside a nested grid and outside this
 * grid's own `data-grid-detail` element. A target outside `root` (portaled content, a detached node) is never owned.
 */
export function isOwnEvent<TEvent extends { target: EventTarget | null }>(event: TEvent, root: Element | null, options: OwnEventOptions<TEvent> = {}): boolean {
  const target = event.target instanceof Node ? event.target : null;
  if (root === null || target === null) return false;
  const instanceId = root.getAttribute(GRID_ATTR.instance);
  if (instanceId !== null) {
    const selector = gridAttrSelector("detail", instanceId);
    // instance ids repeat across separate React roots, so the detail must also sit directly in this root
    for (let detail = closestComposed(target, selector); detail !== null; detail = closestComposed(detail.parentNode, selector)) {
      if (closestGridRoot(detail) === root) return options.allowedKeys?.(event) === true;
    }
  }
  return closestGridRoot(target) === root;
}

const isActivationKey = (event: ReactKeyboardEvent<HTMLElement>) =>
  (event.key === "Enter" || event.key === " ") && !event.ctrlKey && !event.metaKey && !event.altKey;

/** A key from an editor (inline, or a portaled popup) belongs to that edit even after its own handler ended it; a focused header trigger keeps only Enter and Space for its click. */
export function isFromEditorInput(event: ReactKeyboardEvent<HTMLElement>): boolean {
  const target = event.target as HTMLElement | null;
  return (
    target !== null &&
    target !== event.currentTarget &&
    (/^(INPUT|SELECT|TEXTAREA)$/.test(target.tagName) ||
      target.isContentEditable ||
      target.closest(gridAttrSelector("cellEditor")) !== null ||
      (isActivationKey(event) && target.closest(`${gridAttrSelector("headerMenuTrigger")}, ${gridAttrSelector("headerFilterTrigger")}, [data-grid-group-toggle], [data-grid-tree-toggle], [data-grid-detail-toggle]`) !== null) ||
      !event.currentTarget.contains(target))
  );
}
