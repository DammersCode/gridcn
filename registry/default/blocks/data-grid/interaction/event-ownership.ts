import type { KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent } from "react";
import type { Keymap, ViewCoord } from "../types";
import { GRID_ATTR, gridAttrSelector } from "../data-attributes";
import { closestComposed, closestGridRoot } from "./closest-grid-root";
import { treeColumnIndex, visibleColumnIndex } from "../columns/visible-column-index";
import { groupRowExpandable } from "../store/group-positions";
import { writableEditTarget } from "../store/commit";
import type { DataGridStoreState } from "../store/types";
import { groupIndexAt } from "../store/view-rows";
import { viewShapeOf } from "../store/view-shape";

export const GROUP_ROW_ACTIONS: ReadonlySet<keyof Keymap> = new Set(["toggleGroupRow", "expandGroupRow", "collapseGroupRow"]);

/** Whether Enter has a cell action at `coord`: an edit, or the `activate` of the cell type. */
export function cellTakesEnter(s: DataGridStoreState, coord: ViewCoord): boolean {
  return writableEditTarget(s, coord) !== null;
}

/**
 * Whether a row action of {@link GROUP_ROW_ACTIONS} applies at the active cell: all three on a group row that opens. In the
 * tree column of a tree, ArrowRight and ArrowLeft always, and `toggleGroupRow` only on a parent whose cell has no Enter
 * action, so that Enter and Space still edit an editable data row.
 */
export function offersHierarchyAction(s: DataGridStoreState, action: keyof Keymap): boolean {
  const active = s.activeCell;
  if (!active) return false;
  const groupIndex = groupIndexAt(s.viewIndex, active.row);
  const node = groupIndex === undefined ? undefined : s.groupLayout?.rows[groupIndex];
  if (node) return groupRowExpandable(s, node);
  const shape = s.groupLayout === null && active.col === treeColumnIndex(s) ? viewShapeOf(s) : null;
  if (!shape) return false;
  return action !== "toggleGroupRow" || (shape.expandable(s, active.row) && !cellTakesEnter(s, active));
}

/** Whether Enter and Space open the detail row: the active cell is the detail toggle cell and has no Enter action of its own. */
export function offersDetailOnActivate(s: DataGridStoreState): boolean {
  const active = s.activeCell;
  return !!s.renderDetail && !!active && active.col === visibleColumnIndex(s.visibleColumns, s.detailToggleColumn) && !cellTakesEnter(s, active);
}

const STATUS_LAYER_SELECTOR = `${gridAttrSelector("errorState")}, ${gridAttrSelector("emptyState")}, ${gridAttrSelector("loadingState")}`;

/**
 * Whether the grid at `root` owns an event: its target sits in this grid, outside a nested grid, outside this
 * grid's own `data-grid-detail` element, and outside its error, empty and loading states. A target outside `root`
 * (portaled content, a detached node) is never owned.
 */
export function isOwnEvent(event: { target: EventTarget | null }, root: Element | null): boolean {
  const target = event.target instanceof Node ? event.target : null;
  if (root === null || target === null) return false;
  const status = closestComposed(target, STATUS_LAYER_SELECTOR);
  if (status !== null && closestGridRoot(status) === root) return false;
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

// The url link stays a cell press; a widget role counts only when focusable, so display-only roles keep the grid's press.
const INTERACTIVE_CONTENT =
  'button, a:not([data-grid-cell-link]), input, select, textarea, [role="button"], [contenteditable]:not([contenteditable="false"]), [data-grid-control], ' +
  ':is([role="link"], [role="checkbox"], [role="switch"], [role="radio"], [role="combobox"], [role="slider"], [role="tab"], [role="menuitem"])[tabindex]:not([data-grid-marker-checkbox])';

/** Whether an event starts on interactive content inside a cell or header cell, which owns its own gestures. */
export function fromInteractiveContent(event: { target: EventTarget | null; currentTarget: EventTarget }): boolean {
  const target = event.target instanceof Element ? event.target.closest(INTERACTIVE_CONTENT) : null;
  return target !== null && target !== event.currentTarget && event.currentTarget instanceof Node && event.currentTarget.contains(target);
}

/**
 * The grid root's mousedown: a primary press on a cell's own content focuses the cell without the browser default.
 * WebKit otherwise starts Shift+Tab from the pressed text inside the cell, which lands on the cell again.
 */
export function focusPressedCell(event: ReactMouseEvent<HTMLElement>): void {
  if (event.button !== 0 || !isOwnEvent(event, event.currentTarget)) return;
  const target = event.target instanceof Element ? event.target : null;
  const cell = target?.closest<HTMLElement>('[role="gridcell"][tabindex]');
  if (!target || !cell || cell.hasAttribute("data-editing") || target.closest("[tabindex]") !== cell || fromInteractiveContent({ target, currentTarget: cell })) return;
  event.preventDefault();
  cell.focus({ preventScroll: true });
}

export const EXPAND_TOGGLE_SELECTOR = "[data-grid-group-toggle], [data-grid-tree-toggle], [data-grid-detail-toggle]";

/** The key targets of `cell` in DOM order: its controls and each `tabindex` element in a `data-grid-control`, without toggles, disabled controls, or a nested cell's or grid's controls; a hidden entry still refuses the focus. */
export function cellControls(cell: Element): HTMLElement[] {
  const grid = closestGridRoot(cell);
  return Array.from(cell.querySelectorAll<HTMLElement>(`${INTERACTIVE_CONTENT}, [data-grid-control] [tabindex]`)).filter(
    (control) => !control.matches(`${EXPAND_TOGGLE_SELECTOR}, :disabled`) && control.closest('[role="gridcell"]') === cell && closestGridRoot(control) === grid,
  );
}

const isActivationKey = (event: ReactKeyboardEvent<HTMLElement>) =>
  (event.key === "Enter" || event.key === " ") && !event.ctrlKey && !event.metaKey && !event.altKey;

// The marker header checkbox keeps the grid's keys.
function isHostedControl(target: Element): boolean {
  const control = target.closest(INTERACTIVE_CONTENT);
  const host = target.closest('[role="gridcell"], [role="columnheader"]:not([data-grid-marker-header])');
  return control !== null && host !== null && control !== host && host.contains(control);
}

/** A key from an editor (inline, or a portaled popup) belongs to that edit even after its own handler ended it; a focused header trigger or control in a cell keeps only Enter and Space for its click. */
export function isFromEditorInput(event: ReactKeyboardEvent<HTMLElement>): boolean {
  const target = event.target instanceof Element ? event.target : null;
  return (
    target !== null &&
    target !== event.currentTarget &&
    (/^(INPUT|SELECT|TEXTAREA)$/.test(target.tagName) ||
      (target instanceof HTMLElement && target.isContentEditable) ||
      target.closest(gridAttrSelector("cellEditor")) !== null ||
      (isActivationKey(event) &&
        (isHostedControl(target) || target.closest(`${gridAttrSelector("headerMenuTrigger")}, ${gridAttrSelector("headerFilterTrigger")}, ${EXPAND_TOGGLE_SELECTOR}`) !== null)) ||
      !event.currentTarget.contains(target))
  );
}
