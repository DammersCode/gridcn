"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from "react";
import type { StoreApi } from "zustand/vanilla";
import type { ViewCoord } from "../types";
import type { DataGridStoreState, SelectionPointer } from "../store/types";
import { isMacPlatform } from "../keyboard";
import type { Keymap } from "../types";
import { safeSetPointerCapture } from "./safe-set-pointer-capture";
import { EXPAND_TOGGLE_SELECTOR, fromInteractiveContent } from "./event-ownership";
import { useDataGridActions, useDataGridRawStore } from "../store";
import { GRID_ATTR, gridAttrSelector } from "../data-attributes";
import { isCellEditorEvent, isForeignEvent, markPortaledPointerDown } from "./portaled-events";
import { isBlankColumn } from "../store/blank-columns";
import { isSpareRow, lastCursorRow, layoutGeometryOf } from "../store/spare-row-view";
import { getInternalActions } from "../store/internal-actions";
import { dispatchGridAction, hasActivateCell } from "./dispatch-grid-action";
import { pointerToCell, scrollCellIntoView, type InteractionLayout, type ScrollCellOptions } from "./pointer-geometry";
import { useGridKeyDown } from "./use-grid-keydown";
import { useTouchPress } from "./use-touch-press";
import { useClickOutsideClear } from "./use-click-outside-clear";
import { swallowNextClick, type DragSession, type DragStart } from "./drag-session";
import { useDragSession } from "./use-drag-session";

export { dispatchGridAction, jumpToDataBoundary, type JumpDirection } from "./dispatch-grid-action";
export { pointerToCoord, type InteractionLayout } from "./pointer-geometry";

/** Options for {@link useGridInteraction}. */
export type UseGridInteractionOptions = {
  scrollRef: RefObject<HTMLElement | null>;
  layout: InteractionLayout;
  keymap: Keymap;
};

const TOUCH_CHECKBOX_SLOP_PX = 4;

function pointerHitsCheckboxBox(event: ReactPointerEvent<HTMLElement>): boolean {
  const box = event.currentTarget.querySelector(gridAttrSelector("checkboxBox"))?.getBoundingClientRect();
  if (box === undefined) return false;
  const slop = event.pointerType === "touch" ? TOUCH_CHECKBOX_SLOP_PX : 0;
  return event.clientX >= box.left - slop && event.clientX <= box.right + slop && event.clientY >= box.top - slop && event.clientY <= box.bottom + slop;
}

/** Handlers + drag state wiring for keyboard nav, mouse selection, and editing lifecycle. */
export type GridInteractionHandlers = {
  onKeyDown: (event: ReactKeyboardEvent<HTMLElement>) => void;
  /** Attach to each rendered cell's pointerdown. */
  onCellPointerDown: (coord: ViewCoord, event: ReactPointerEvent<HTMLElement>) => void;
  /** Attach to each rendered cell's click — resolves the deferred active-cell click action. */
  onCellClick: (coord: ViewCoord, event: ReactMouseEvent<HTMLElement>) => void;
  /** Attach to each rendered cell's dblclick. */
  onCellDoubleClick: (coord: ViewCoord, event: ReactMouseEvent<HTMLElement>) => void;
  /** Attach to the blank area after the last row: a press or a tap selects the blank cell under the pointer, and a double click edits it. */
  onBlankPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
  onBlankMouseDown: (event: ReactMouseEvent<HTMLElement>) => void;
  onBlankDoubleClick: (event: ReactMouseEvent<HTMLElement>) => void;
  /**
   * Attach to a header cell's pointerdown: resolves the plain/shift/ctrl click-select gesture
   * immediately and starts a column-range drag so a
   * press+drag across headers selects the contiguous range. Entirely a no-op —
   * including no drag/capture — when `enableColumnSelection` is false.
   */
  onHeaderPointerDown: (columnIndex: number, event: ReactPointerEvent<HTMLElement>) => void;
  /**
   * Attach to a group header cell's pointerdown: selects the visible columns `[start, end)` in the
   * column channel (shift extends, ctrl/cmd adds). No drag. No-op when `enableColumnSelection` is false.
   */
  onGroupHeaderPointerDown: (start: number, end: number, event: ReactPointerEvent<HTMLElement>) => void;
  /**
   * Attach to a marker cell's pointerdown: same plain/shift/ctrl resolution + drag-start as
   * {@link onHeaderPointerDown}, on the rows channel.
   * No-op when `enableRowSelection` is false.
   */
   onMarkerPointerDown: (viewRowIndex: number, event: ReactPointerEvent<HTMLElement>) => void;
  /**
   * Attach to the marker's checkbox pointerdown ('checkbox'/'both' modes). Arms the same row-range
   * drag as {@link onMarkerPointerDown} (anchor + auto-scroll), but never touches the rows channel
   * itself on pointerdown — a stationary press still resolves as the checkbox's own native `click`
   * (Base UI's `onCheckedChange`, an additive membership toggle), while a press that moves extends
   * the row range exactly like a drag started elsewhere on the marker. This is what lets checkbox
   * markers drag-select at all: the checkbox lets the pointerdown propagate.
   */
  onMarkerCheckboxPointerDown: (viewRowIndex: number, event: ReactPointerEvent<HTMLElement>) => void;
  /** Attach to the root's pointerdown to clear selection on click-outside-cells. */
  onRootPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
  /** Flags a press that reaches the root from portaled content. */
  onRootPointerDownCapture: (event: ReactPointerEvent<HTMLElement>) => void;
  /**
   * Ends an in-progress header column-select drag (mode "column") without affecting a cell/row
   * drag. Column reorder (use-column-reorder.ts) calls this the moment it arms, so the two
   * gestures started from the same header press never both apply once a reorder commits — see
   * that hook's JSDoc for the full disambiguation rule.
   */
   cancelColumnSelectDrag: () => void;
  /** Scrolls `coord` into view past the pinned bands; registered as the store's `scrollToCellImpl`. */
  scrollCellIntoView: (coord: ViewCoord, options?: ScrollCellOptions) => void;
};

/** What the press handlers of one grid share: the drag session and the hook callbacks they start gestures with. */
type PressEnv = {
  session: DragSession;
  isMacRef: RefObject<boolean>;
  pressedCoordRef: RefObject<ViewCoord | null>;
  beginDrag: (start: DragStart) => void;
  beginTouchPress: ReturnType<typeof useTouchPress>;
  markSelectionPointer: (pointer: SelectionPointer) => void;
  scrollActiveCellIntoView: (coord: ViewCoord, options?: ScrollCellOptions) => void;
};

type RevealEnv = {
  scrollRef: RefObject<HTMLElement | null>;
  layoutRef: RefObject<InteractionLayout>;
  pendingScrollRef: RefObject<{ coord: ViewCoord; options?: ScrollCellOptions | undefined } | null>;
  storeApi: StoreApi<DataGridStoreState>;
};

const isMultiKeyOf = (env: PressEnv, event: { metaKey: boolean; ctrlKey: boolean }): boolean => (env.isMacRef.current ? event.metaKey : event.ctrlKey);

const isActiveCell = (state: DataGridStoreState, coord: ViewCoord): boolean =>
  state.activeCell !== null && state.activeCell.col === coord.col && state.activeCell.row === coord.row && !state.editing;

const pointerKind = (pointerType: string): SelectionPointer => (pointerType === "touch" ? "touch" : pointerType === "pen" ? "pen" : "mouse");

function revealCell(env: RevealEnv, coord: ViewCoord, options?: ScrollCellOptions): void {
  const { scrollRef, layoutRef, pendingScrollRef, storeApi } = env;
  const scrollElement = scrollRef.current;
  if (!scrollElement) return;
  pendingScrollRef.current = null;
  // A reveal or page change in this tick has a new geometry, but the old content height would clamp the scroll: wait for its commit.
  if (!options?.withDetail && layoutGeometryOf(storeApi.getState()) !== layoutRef.current.rowGeometry) {
    pendingScrollRef.current = { coord, options };
    return;
  }
  // A detail that opened in this commit is in the store geometry before the layout ref catches up.
  scrollCellIntoView(scrollElement, coord, options?.withDetail ? { ...layoutRef.current, rowGeometry: layoutGeometryOf(storeApi.getState()) } : layoutRef.current, options);
}

function contextMenuOnLongPress(env: PressEnv, event: ReactPointerEvent<HTMLElement>): () => void {
  const target = event.target instanceof Element ? event.target : null;
  const { clientX, clientY } = event;
  return () => {
    env.markSelectionPointer("touch");
    if (target?.isConnected) target.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, clientX, clientY }));
  };
}

function editCellAt(env: PressEnv, coord: ViewCoord): void {
  const { storeApi, actions, pendingActiveClickRef, resolvedByClickRef } = env.session;
  const state = storeApi.getState();
  if (state.readOnly) return;
  pendingActiveClickRef.current = null;
  actions.selectCellAt(coord);
  // this gesture's first click can have resolved the action via onCellClick already.
  const alreadyResolved = resolvedByClickRef.current?.col === coord.col && resolvedByClickRef.current?.row === coord.row;
  resolvedByClickRef.current = null;
  if (alreadyResolved) return;
  // checkbox has no edit mode; direct-toggle instead of entering edit mode.
  if (hasActivateCell(state, coord)) getInternalActions(storeApi)._activateCellAt(coord);
  else actions.startEditingAt(coord);
}

function cellTouchPress(env: PressEnv, coord: ViewCoord, event: ReactPointerEvent<HTMLElement>): void {
  const { storeApi, actions, resolvedByClickRef } = env.session;
  const ownsClick = fromInteractiveContent(event);
  const hitsCheckbox = pointerHitsCheckboxBox(event);
  env.beginTouchPress(event, {
    tapKey: `${coord.row}:${coord.col}`,
    onTap: (doubleTap) => {
      env.markSelectionPointer("touch");
      if (ownsClick) {
        actions.selectCellAt(coord);
        return;
      }
      if (doubleTap && !hitsCheckbox) {
        editCellAt(env, coord);
        resolvedByClickRef.current = coord;
        return;
      }
      actions.selectCellAt(coord);
      const state = storeApi.getState();
      if (hitsCheckbox && !state.readOnly && hasActivateCell(state, coord)) getInternalActions(storeApi)._activateCellAt(coord);
    },
    onLongPress: contextMenuOnLongPress(env, event),
  });
}

function blankTouchPress(env: PressEnv, coord: ViewCoord, event: ReactPointerEvent<HTMLElement>): void {
  env.beginTouchPress(event, {
    tapKey: `${coord.row}:${coord.col}`,
    onTap: (doubleTap) => {
      env.markSelectionPointer("touch");
      if (!doubleTap) return env.session.actions.selectCellAt(coord);
      editCellAt(env, coord);
      env.session.resolvedByClickRef.current = coord;
    },
  });
}

function selectByPress(env: PressEnv, coord: ViewCoord, event: ReactPointerEvent<HTMLElement>): void {
  const { actions } = env.session;
  if (event.shiftKey) actions.extendToAt(coord);
  else if (isMultiKeyOf(env, event)) actions.pushRangeAt(coord);
  else actions.selectCellAt(coord);
}

function mousePressCell(env: PressEnv, coord: ViewCoord, event: ReactPointerEvent<HTMLElement>): void {
  const { storeApi, pendingActiveClickRef, linkPressRef } = env.session;
  env.markSelectionPointer(event.pointerType === "pen" ? "pen" : "mouse");
  // A capture would retarget the click to the cell, so a control in the cell only selects it.
  const ownsClick = fromInteractiveContent(event);
  const state = storeApi.getState();
  const actionColumn = state.visibleColumns[coord.col]?.selectable === false;
  if (!ownsClick && !actionColumn) getInternalActions(storeApi)._setSelectionPress(true);
  const isMultiKey = isMultiKeyOf(env, event);
  linkPressRef.current = !ownsClick && isMultiKey && event.target instanceof Element && event.target.closest("a") ? coord : null;
  // Excel activation model: a click NEVER starts editing — it only
  // selects; dblclick/Enter/F2/typing edit. Only checkbox cells resolve a stationary
  // click into a direct toggle (a control, not an editor).
  const plainPress = !event.shiftKey && !isMultiKey;
  const wasActive = plainPress && isActiveCell(state, coord);
  selectByPress(env, coord, event);
  if (ownsClick) {
    pendingActiveClickRef.current = null;
    return;
  }
  if ((wasActive || (plainPress && !state.editing && pointerHitsCheckboxBox(event))) && !state.readOnly && hasActivateCell(state, coord)) {
    // Resolved on the cell's native `click` — pointerdown can't yet tell a click from a drag.
    pendingActiveClickRef.current = coord;
  }
  if (actionColumn) return;
  safeSetPointerCapture(event.currentTarget, event.pointerId);
  env.beginDrag({ mode: "range", pointerId: event.pointerId, captureElement: event.currentTarget });
}

function cellPointerDown(env: PressEnv, coord: ViewCoord, event: ReactPointerEvent<HTMLElement>): void {
  if (event.button !== 0) return;
  // React bubbles portaled events through the React tree, so a press in a cell's popup editor reaches this handler; the editor owns it.
  if (isCellEditorEvent(event)) return;
  // The toggle's own click opens or closes the row; the press only arms the long press.
  if (event.pointerType === "touch" && event.target instanceof Element && event.target.closest(EXPAND_TOGGLE_SELECTOR)) {
    env.beginTouchPress(event, { tapKey: "toggle", onTap: () => {}, onLongPress: contextMenuOnLongPress(env, event) });
    return;
  }
  env.pressedCoordRef.current = coord;
  if (event.pointerType === "touch") cellTouchPress(env, coord, event);
  else mousePressCell(env, coord, event);
}

function cellClick(env: PressEnv, coord: ViewCoord, event: ReactMouseEvent<HTMLElement>): void {
  const { storeApi, actions, scrollRef, linkPressRef, pendingActiveClickRef, resolvedByClickRef } = env.session;
  const pressed = env.pressedCoordRef.current;
  env.pressedCoordRef.current = null;
  if ((!pressed || pressed.col !== coord.col || pressed.row !== coord.row) && !storeApi.getState().editing && !isCellEditorEvent(event)) actions.selectCellAt(coord);
  const linkPress = linkPressRef.current;
  linkPressRef.current = null;
  const pending = pendingActiveClickRef.current;
  pendingActiveClickRef.current = null;
  if (linkPress && isMultiKeyOf(env, event) && event.detail < 2 && !storeApi.getState().editing) {
    dispatchGridAction({ action: "openLink", actions, storeApi, scrollRef, scrollCellIntoView: env.scrollActiveCellIntoView, preventDefault: () => event.preventDefault() });
    return;
  }
  // detail >= 2 is a dblclick's second click — onCellDoubleClick resolves that case instead.
  if (!pending || pending.col !== coord.col || pending.row !== coord.row || event.detail >= 2) return;
  // Excel model: only checkbox cells act on a stationary click; text/number/etc. never edit here.
  if (!hasActivateCell(storeApi.getState(), coord)) return;
  getInternalActions(storeApi)._activateCellAt(coord);
  resolvedByClickRef.current = coord;
}

/** The blank cell under the pointer; null for an event of an editor or of its popup, which bubbles through the React tree. */
function blankCellAt(env: PressEnv, layout: InteractionLayout, event: ReactMouseEvent<HTMLElement>): ViewCoord | null {
  const { storeApi, scrollRef } = env.session;
  if (!scrollRef.current || isCellEditorEvent(event) || !(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return null;
  if (event.target instanceof Element && event.target.closest("[data-grid-blank-marker]")) return null;
  const state = storeApi.getState();
  const coord = pointerToCell(event.clientX, event.clientY, scrollRef.current, layout, lastCursorRow(state) + 1);
  return coord !== null && (isSpareRow(state, coord.row) || (isBlankColumn(state, coord.col) && coord.row < state.viewIndex.length)) ? coord : null;
}

function headerPointerDown(env: PressEnv, columnIndex: number, event: ReactPointerEvent<HTMLElement>): void {
  if (event.button !== 0) return;
  const { storeApi, actions } = env.session;
  const state = storeApi.getState();
  const selects = state.enableColumnSelection && state.headerClickBehavior === "select";
  if (event.pointerType === "touch") {
    // iOS fires no native contextmenu, so the long press opens the header menu in every click behavior.
    env.beginTouchPress(event, {
      tapKey: `h:${columnIndex}`,
      onTap: () => {
        if (!selects) return;
        env.markSelectionPointer("touch");
        actions.selectColumnAt(columnIndex);
      },
      onLongPress: contextMenuOnLongPress(env, event),
    });
    return;
  }
  if (!selects) return;
  getInternalActions(storeApi)._setSelectionPress(true);
  if (event.shiftKey) actions.selectColumnAt(columnIndex, { extendFromLast: true });
  else if (isMultiKeyOf(env, event)) actions.selectColumnAt(columnIndex, { additive: true });
  else actions.selectColumnAt(columnIndex);
  safeSetPointerCapture(event.currentTarget, event.pointerId);
  env.beginDrag({ mode: "column", pointerId: event.pointerId, captureElement: event.currentTarget });
}

function groupHeaderPointerDown(env: PressEnv, span: { start: number; end: number }, event: ReactPointerEvent<HTMLElement>): void {
  if (event.button !== 0) return;
  const { storeApi, actions } = env.session;
  const state = storeApi.getState();
  if (!state.enableColumnSelection) return;
  const { start } = span;
  const last = span.end - 1;
  if (event.pointerType === "touch") {
    env.beginTouchPress(event, {
      tapKey: `g:${start}:${span.end}`,
      onTap: () => {
        env.markSelectionPointer("touch");
        actions.selectColumnAt(start);
        if (last > start) actions.selectColumnAt(last, { extendFromLast: true });
      },
    });
    return;
  }
  const anchor = state.lastHighlightedCol;
  if (event.shiftKey && anchor !== null) {
    actions.selectColumnAt(anchor < start ? last : start, { extendFromLast: true });
    return;
  }
  if (isMultiKeyOf(env, event)) actions.selectColumnAt(start, { additive: true });
  else actions.selectColumnAt(start);
  if (last > start) actions.selectColumnAt(last, { extendFromLast: true });
}

function markerPointerDown(env: PressEnv, viewRowIndex: number, event: ReactPointerEvent<HTMLElement>): void {
  if (event.button !== 0) return;
  const { storeApi, actions } = env.session;
  if (!storeApi.getState().enableRowSelection) return;
  if (event.pointerType === "touch") {
    env.beginTouchPress(event, {
      tapKey: `m:${viewRowIndex}`,
      onTap: () => {
        env.markSelectionPointer("touch");
        actions.selectRowAt(viewRowIndex);
      },
    });
    return;
  }
  getInternalActions(storeApi)._setSelectionPress(true);
  const isMultiKey = isMultiKeyOf(env, event);
  // only a plain press swallows the click that follows a drag; a modified press keeps its own click handling
  const anchor = isMultiKey || event.shiftKey ? undefined : viewRowIndex;
  if (event.shiftKey) getInternalActions(storeApi)._checkRowRangeAt(viewRowIndex, { commit: isMultiKey });
  else if (isMultiKey) actions.selectRowAt(viewRowIndex, { additive: true });
  else actions.selectRowAt(viewRowIndex);
  safeSetPointerCapture(event.currentTarget, event.pointerId);
  env.beginDrag({ mode: "row", pointerId: event.pointerId, captureElement: event.currentTarget, anchor, pendingOffAnchor: anchor !== undefined });
}

function markerCheckboxPointerDown(env: PressEnv, viewRowIndex: number, event: ReactPointerEvent<HTMLElement>): void {
  if (event.button !== 0) return;
  const { storeApi, dragRef } = env.session;
  if (!storeApi.getState().enableRowSelection || event.pointerType === "touch") return;
  if (event.shiftKey) {
    markerPointerDown(env, viewRowIndex, event);
    // the checkbox would toggle on the click after the press and undo the range step
    if (dragRef.current) dragRef.current.swallowClick = true;
    return;
  }
  // arms the range gesture without writing `selection.rows` — a stationary press+release
  // still resolves purely via the checkbox's own click->toggle. lastPointerRef stays unseeded,
  // so the first drag frame is a no-op; only a real pointermove extends from this anchor.
  getInternalActions(storeApi)._setSelectionPress(true);
  const before = storeApi.getState().rowRangeGesture;
  getInternalActions(storeApi)._armRowDragAnchor(viewRowIndex);
  const armed = storeApi.getState().rowRangeGesture;
  safeSetPointerCapture(event.currentTarget, event.pointerId);
  env.beginDrag({ mode: "row", pointerId: event.pointerId, captureElement: event.currentTarget, anchor: viewRowIndex, pendingOffAnchor: true });
  if (dragRef.current) dragRef.current.armed = { before, armed };
}

function selectionHandleDrag(env: PressEnv, corner: "start" | "end", event: ReactPointerEvent<HTMLElement>): void {
  const { storeApi, actions, scrollRef } = env.session;
  const range = storeApi.getState().selection.current?.range;
  const scrollElement = scrollRef.current;
  if (event.button !== 0 || !range || !scrollElement) return;
  const opposite = corner === "end" ? { col: range.x, row: range.y } : { col: range.x + range.width - 1, row: range.y + range.height - 1 };
  env.markSelectionPointer(pointerKind(event.pointerType));
  getInternalActions(storeApi)._setSelectionPress(true);
  actions.selectCellAt(opposite);
  safeSetPointerCapture(scrollElement, event.pointerId);
  env.beginDrag({ mode: "range", pointerId: event.pointerId, captureElement: scrollElement });
}

function rootPointerDown(env: PressEnv, event: ReactPointerEvent<HTMLElement>): void {
  const handle = event.target instanceof Element ? event.target.closest<HTMLElement>(gridAttrSelector("selectionHandle")) : null;
  if (handle && !isForeignEvent(event)) {
    selectionHandleDrag(env, handle.getAttribute(GRID_ATTR.selectionHandle) === "start" ? "start" : "end", event);
    return;
  }
  // only fires when the pointerdown wasn't already handled (and stopped) by a cell/header
  if (event.target !== event.currentTarget) return;
  // a press inside a portaled popover editor (select/date) is not a click-away, even if it
  // somehow bubbles here — data-grid-cell-editor is the marker both editors' content carries.
  if (event.target instanceof Element && event.target.closest(gridAttrSelector("cellEditor"))) return;
  env.session.actions.clearCellSelection();
}

/**
 * Builds every pointer/keyboard handler the grid root and cells wire up, plus the imperative
 * scroll-into-view/drag-autoscroll machinery. One instance per `<DataGridRoot>` mount.
 */
export function useGridInteraction(options: UseGridInteractionOptions): GridInteractionHandlers {
  const { scrollRef, layout, keymap } = options;
  const actions = useDataGridActions();
  const storeApi = useDataGridRawStore();
  // Event-time values only: both refs are written in a layout effect (render-time ref writes
  // bail the React Compiler) and read exclusively inside the handlers below.
  const isMacRef = useRef(false);
  const layoutRef = useRef(layout);
  const pendingScrollRef = useRef<{ coord: ViewCoord; options?: ScrollCellOptions | undefined } | null>(null);
  useLayoutEffect(() => {
    isMacRef.current = isMacPlatform();
    layoutRef.current = layout;
    const pending = pendingScrollRef.current;
    if (!pending || layout.rowGeometry !== layoutGeometryOf(storeApi.getState())) return;
    pendingScrollRef.current = null;
    if (scrollRef.current) scrollCellIntoView(scrollRef.current, pending.coord, layout, pending.options);
  }, [layout, scrollRef, storeApi]);
  const pendingActionFrameRef = useRef<number | null>(null);
  const { session, beginDrag, endDrag, stopAutoScrollLoop } = useDragSession({ scrollRef, layoutRef, storeApi, actions });
  useEffect(
    () => () => {
      if (pendingActionFrameRef.current !== null) cancelAnimationFrame(pendingActionFrameRef.current);
    },
    [],
  );
  const scrollActiveCellIntoView = useCallback((coord: ViewCoord, scrollOptions?: ScrollCellOptions) => revealCell({ scrollRef, layoutRef, pendingScrollRef, storeApi }, coord, scrollOptions), [scrollRef, storeApi]);
  const markSelectionPointer = useCallback(
    (pointer: SelectionPointer) => {
      if (storeApi.getState().selectionPointer !== pointer) storeApi.setState({ selectionPointer: pointer });
    },
    [storeApi],
  );
  const onKeyDown = useGridKeyDown({ scrollRef, keymap, isMacRef, layoutRef, pendingActionFrameRef, markSelectionPointer, scrollActiveCellIntoView });
  const pressedCoordRef = useRef<ViewCoord | null>(null);
  const beginTouchPress = useTouchPress(swallowNextClick);
  const env: PressEnv = useMemo(
    () => ({ session, isMacRef, pressedCoordRef, beginDrag, beginTouchPress, markSelectionPointer, scrollActiveCellIntoView }),
    [session, beginDrag, beginTouchPress, markSelectionPointer, scrollActiveCellIntoView],
  );
  const onCellPointerDown = useCallback((coord: ViewCoord, event: ReactPointerEvent<HTMLElement>) => cellPointerDown(env, coord, event), [env]);
  const onCellClick = useCallback((coord: ViewCoord, event: ReactMouseEvent<HTMLElement>) => cellClick(env, coord, event), [env]);
  const onCellDoubleClick = useCallback((coord: ViewCoord, event: ReactMouseEvent<HTMLElement>) => {
    if (!isCellEditorEvent(event)) editCellAt(env, coord);
  }, [env]);
  const blankPressRef = useRef<ViewCoord | null>(null);
  const onBlankPointerDown = useCallback((event: ReactPointerEvent<HTMLElement>) => {
    const coord = event.button === 0 ? blankCellAt(env, layoutRef.current, event) : null;
    // a touch can start a scroll, so it acts on the release; the mouse selects before the blur of an open editor adds rows under the pointer
    const touched = event.pointerType === "touch";
    blankPressRef.current = touched ? null : coord;
    if (coord && touched) blankTouchPress(env, coord, event);
    else if (coord) {
      // the commit of an open editor can remove the pressed line; Safari then sends no mousedown and drops the focus
      const onRelease = () => {
        if (blankPressRef.current !== coord) return;
        blankPressRef.current = null;
        storeApi.getState().focusImpl?.();
      };
      event.currentTarget.ownerDocument.addEventListener("mouseup", onRelease, { once: true });
      actions.selectCellAt(coord);
    }
  }, [env, actions, storeApi]);
  const onBlankMouseDown = useCallback((event: ReactMouseEvent<HTMLElement>) => {
    const pressed = blankPressRef.current;
    blankPressRef.current = null;
    if (!pressed) return;
    // the default action moves the focus to the grid root, or leaves it in a text field outside
    event.preventDefault();
    const { editing, blankEdit, focusImpl } = storeApi.getState();
    const edited = (editing ?? blankEdit)?.coord;
    if (edited?.row !== pressed.row || edited.col !== pressed.col) focusImpl?.();
  }, [storeApi]);
  const onBlankDoubleClick = useCallback((event: ReactMouseEvent<HTMLElement>) => {
    const coord = blankCellAt(env, layoutRef.current, event);
    if (coord) editCellAt(env, coord);
  }, [env]);
  const onHeaderPointerDown = useCallback((columnIndex: number, event: ReactPointerEvent<HTMLElement>) => headerPointerDown(env, columnIndex, event), [env]);
  const onGroupHeaderPointerDown = useCallback((start: number, end: number, event: ReactPointerEvent<HTMLElement>) => groupHeaderPointerDown(env, { start, end }, event), [env]);
  const onMarkerPointerDown = useCallback((viewRowIndex: number, event: ReactPointerEvent<HTMLElement>) => markerPointerDown(env, viewRowIndex, event), [env]);
  const onMarkerCheckboxPointerDown = useCallback((viewRowIndex: number, event: ReactPointerEvent<HTMLElement>) => markerCheckboxPointerDown(env, viewRowIndex, event), [env]);
  const onRootPointerDown = useCallback((event: ReactPointerEvent<HTMLElement>) => rootPointerDown(env, event), [env]);
  const cancelColumnSelectDrag = useCallback(() => {
    if (session.dragRef.current?.mode === "column") endDrag();
  }, [session, endDrag]);
  useEffect(() => stopAutoScrollLoop, [stopAutoScrollLoop]);
  useClickOutsideClear(scrollRef);
  return useMemo(
    () => ({ onKeyDown, onCellPointerDown, onCellClick, onCellDoubleClick, onBlankPointerDown, onBlankMouseDown, onBlankDoubleClick, onHeaderPointerDown, onGroupHeaderPointerDown, onMarkerPointerDown, onMarkerCheckboxPointerDown, onRootPointerDown, onRootPointerDownCapture: markPortaledPointerDown, cancelColumnSelectDrag, scrollCellIntoView: scrollActiveCellIntoView }),
    [onKeyDown, onCellPointerDown, onCellClick, onCellDoubleClick, onBlankPointerDown, onBlankMouseDown, onBlankDoubleClick, onHeaderPointerDown, onGroupHeaderPointerDown, onMarkerPointerDown, onMarkerCheckboxPointerDown, onRootPointerDown, cancelColumnSelectDrag, scrollActiveCellIntoView],
  );
}
