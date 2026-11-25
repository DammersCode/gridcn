import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import type { GridAction, ViewCoord } from "../types";
import { GRID_ATTR, gridAttrSelector } from "../data-attributes";
import { closestComposed, closestGridRoot } from "./closest-grid-root";
import { treeColumnIndex, visibleColumnIndex } from "../columns/visible-column-index";
import { groupRowExpandable } from "../store/group-positions";
import { resolveEditTarget } from "../store/commit";
import { isColumnReadOnly } from "../store/compute";
import type { DataGridStoreState } from "../store/types";
import { groupIndexAt } from "../store/view-rows";
import { viewShapeOf } from "../store/view-shape";

export const GROUP_ROW_ACTIONS: ReadonlySet<GridAction> = new Set(["toggleGroupRow", "expandGroupRow", "collapseGroupRow"]);

/** Whether Enter has a cell action at `coord`: an edit, or the `activate` of the cell type. */
function cellTakesEnter(s: DataGridStoreState, coord: ViewCoord): boolean {
  if (s.readOnly) return false;
  const target = resolveEditTarget(s, coord);
  return target !== null && !isColumnReadOnly(target.column, target.row);
}

/**
 * Whether a row action of {@link GROUP_ROW_ACTIONS} applies at the active cell: all three on a group row that opens. In the
 * tree column of a tree, ArrowRight and ArrowLeft always, and `toggleGroupRow` only on a parent whose cell has no Enter
 * action and for a `key` other than Space, so that Enter and Space still edit an editable data row.
 */
export function offersHierarchyAction(s: DataGridStoreState, action: GridAction, key?: string): boolean {
  const active = s.activeCell;
  if (!active) return false;
  const groupIndex = groupIndexAt(s.viewIndex, active.row);
  const node = groupIndex === undefined ? undefined : s.groupLayout?.rows[groupIndex];
  if (node) return groupRowExpandable(s, node);
  const shape = s.groupLayout === null && active.col === treeColumnIndex(s) ? viewShapeOf(s) : null;
  if (!shape) return false;
  return action !== "toggleGroupRow" || (key !== " " && shape.expandable(s, active.row) && !cellTakesEnter(s, active));
}

/** Whether Enter opens the detail row: the active cell is the detail toggle cell and has no Enter action of its own. */
export function offersDetailOnEnter(s: DataGridStoreState): boolean {
  const active = s.activeCell;
  return !!s.renderDetail && !!active && active.col === visibleColumnIndex(s.visibleColumns, s.detailToggleColumn) && !cellTakesEnter(s, active);
}

/**
 * Whether the grid at `root` owns an event: its target sits in this grid, outside a nested grid and outside this
 * grid's own `data-grid-detail` element. A target outside `root` (portaled content, a detached node) is never owned.
 */
export function isOwnEvent(event: { target: EventTarget | null }, root: Element | null): boolean {
  const target = event.target instanceof Node ? event.target : null;
  if (root === null || target === null) return false;
  const instanceId = root.getAttribute(GRID_ATTR.instance);
  if (instanceId !== null) {
    const selector = gridAttrSelector("detail", instanceId);
    // instance ids repeat across separate React roots, so the detail must also sit directly in this root
    for (let detail = closestComposed(target, selector); detail !== null; detail = closestComposed(detail.parentNode, selector)) {
      if (closestGridRoot(detail) === root) return false;
    }
  }
  return closestGridRoot(target) === root;
}

// The url cell's link stays a cell press: a plain click selects, Ctrl+click opens it. The grid's own checkboxes keep the grid's press.
const INTERACTIVE_CONTENT =
  'button, a:not([data-grid-cell-link]), input, select, textarea, [contenteditable]:not([contenteditable="false"]), [data-grid-control], ' +
  '[role="button"], [role="link"], [role="checkbox"]:not([data-grid-checkbox], [data-grid-marker-checkbox]), [role="switch"], [role="radio"], [role="combobox"], [role="slider"], [role="tab"], [role="menuitem"]';

/** Whether an event starts on interactive content inside a cell or header cell, which owns its own gestures. */
export function fromInteractiveContent(event: { target: EventTarget | null; currentTarget: EventTarget }): boolean {
  const target = event.target instanceof Element ? event.target.closest(INTERACTIVE_CONTENT) : null;
  return target !== null && target !== event.currentTarget && (event.currentTarget as Element).contains(target);
}

const isActivationKey = (event: ReactKeyboardEvent<HTMLElement>) =>
  (event.key === "Enter" || event.key === " ") && !event.ctrlKey && !event.metaKey && !event.altKey;

const isCellControl = (target: HTMLElement) => target.matches(INTERACTIVE_CONTENT) && target.parentElement?.closest('[role="gridcell"]') != null;

/** A key from an editor (inline, or a portaled popup) belongs to that edit even after its own handler ended it; a focused header trigger or control in a cell keeps only Enter and Space for its click. */
export function isFromEditorInput(event: ReactKeyboardEvent<HTMLElement>): boolean {
  const target = event.target as HTMLElement | null;
  return (
    target !== null &&
    target !== event.currentTarget &&
    (/^(INPUT|SELECT|TEXTAREA)$/.test(target.tagName) ||
      target.isContentEditable ||
      target.closest(gridAttrSelector("cellEditor")) !== null ||
      (isActivationKey(event) &&
        (isCellControl(target) || target.closest(`${gridAttrSelector("headerMenuTrigger")}, ${gridAttrSelector("headerFilterTrigger")}, [data-grid-group-toggle], [data-grid-tree-toggle], [data-grid-detail-toggle]`) !== null)) ||
      !event.currentTarget.contains(target))
  );
}
