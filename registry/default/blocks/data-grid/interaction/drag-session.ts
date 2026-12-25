import type { RefObject } from "react";
import type { StoreApi } from "zustand/vanilla";
import type { ViewCoord } from "../types";
import type { DataGridStoreState } from "../store/types";
import type { DataGridActions } from "../store/action-types";
import type { RowRangeGesture } from "../selection/row-range-gesture";
import { AUTO_SCROLL_STEP, AUTO_SCROLL_ZONE, applyInlineScrollDelta, inlineAutoScrollStep } from "../virtualization/direction";
import { getElementStore, scrollContentBy } from "../virtualization/use-scroll-snapshot";
import { getInternalActions } from "../store/internal-actions";
import { hasBlankRows } from "../store/spare-row-view";
import { safeSetPointerCapture } from "./safe-set-pointer-capture";
import { hasActivateCell } from "./dispatch-grid-action";
import { pointerToCell, pointerToCoord, type InteractionLayout } from "./pointer-geometry";

export type DragMode = "range" | "row" | "column";

/**
 * The drag in progress. `anchor` is the press row of a marker or checkbox drag: with `pendingOffAnchor` the drag waits
 * until the pointer leaves it, and it decides whether the click after is swallowed.
 */
export type DragState = {
  pointerId: number;
  mode: DragMode;
  anchor?: number | undefined;
  pendingOffAnchor?: boolean | undefined;
  leftAnchor?: boolean | undefined;
  swallowClick?: boolean | undefined;
  armed?: { before: RowRangeGesture | null; armed: RowRangeGesture | null } | undefined;
};

export type DragStart = { mode: DragMode; pointerId: number; captureElement?: Element | undefined; anchor?: number | undefined; pendingOffAnchor?: boolean | undefined };

/** The refs the pointer gestures of one grid share; every handler reads them at event time only. */
export type DragSession = {
  scrollRef: RefObject<HTMLElement | null>;
  layoutRef: RefObject<InteractionLayout>;
  storeApi: StoreApi<DataGridStoreState>;
  actions: DataGridActions;
  dragRef: RefObject<DragState | null>;
  rafRef: RefObject<number | null>;
  lastPointerRef: RefObject<{ clientX: number; clientY: number } | null>;
  // Released explicitly at drag end: Chromium under Playwright can skip the implicit release, and the stale capture
  // swallows the next gesture's click, such as an option in a Select popup opened right after.
  captureElementRef: RefObject<Element | null>;
  // pointermove/pointerup listen on `document` only while a drag is active.
  documentListenersRef: RefObject<(() => void) | null>;
  dragFrameRef: RefObject<(() => void) | null>;
  // Active-cell click deferred to native `click` — pointerdown alone can't distinguish it from a drag.
  pendingActiveClickRef: RefObject<ViewCoord | null>;
  // Pointer capture retargets the click onto the cell, so the anchor is only known at pointerdown.
  linkPressRef: RefObject<ViewCoord | null>;
  // Coord a single click just resolved, so the following dblclick (same gesture) doesn't re-resolve it.
  resolvedByClickRef: RefObject<ViewCoord | null>;
};

type DragEnds = { runDragFrame: () => void; endDrag: () => void };

const sameCoord = (coord: ViewCoord | null, other: ViewCoord): boolean => coord?.col === other.col && coord.row === other.row;

/** Pointer capture retargets the click that follows a drag onto the pressed control; a range drag must not also toggle it. */
export function swallowNextClick(): void {
  const swallow = (event: MouseEvent) => {
    event.stopPropagation();
    event.preventDefault();
  };
  document.addEventListener("click", swallow, { capture: true, once: true });
  setTimeout(() => document.removeEventListener("click", swallow, true), 0);
}

export function stopAutoScroll(session: DragSession): void {
  if (session.rafRef.current === null) return;
  cancelAnimationFrame(session.rafRef.current);
  session.rafRef.current = null;
}

const scheduleDragFrame = (session: DragSession): void => {
  session.rafRef.current = requestAnimationFrame(() => session.dragFrameRef.current?.());
};

/** Whether blank rows follow and the last data row is fully in view: a range and a row drag end there, so they do not scroll on into the blanks. */
export function lastDataRowInView(state: DataGridStoreState, scrollElement: HTMLElement, { dataRowTop, pinnedBottomHeight }: Pick<InteractionLayout, "dataRowTop" | "pinnedBottomHeight">): boolean {
  if (!hasBlankRows(state)) return false;
  const { rowGeometry } = state;
  return getElementStore(scrollElement).readVirtualTop() + scrollElement.clientHeight - pinnedBottomHeight >= dataRowTop + rowGeometry.total;
}

/** Scrolls by a fixed step while the pointer sits beyond an edge; true when it scrolled. */
function autoScrollAtEdges(session: DragSession, scrollElement: HTMLElement, pointer: { clientX: number; clientY: number }): boolean {
  const rect = scrollElement.getBoundingClientRect();
  let scrolled = false;
  const verticalStep = pointer.clientY < rect.top + AUTO_SCROLL_ZONE ? -AUTO_SCROLL_STEP : pointer.clientY > rect.bottom - AUTO_SCROLL_ZONE ? AUTO_SCROLL_STEP : 0;
  if (verticalStep < 0 || (verticalStep > 0 && !lastDataRowInView(session.storeApi.getState(), scrollElement, session.layoutRef.current))) {
    scrollContentBy(scrollElement, verticalStep);
    scrolled = true;
  }
  // Which physical edge means "scroll toward the inline start" depends on direction; the step is
  // then applied in the container's own scrollLeft convention.
  const direction = session.layoutRef.current.direction ?? "ltr";
  const inlineStep = inlineAutoScrollStep(pointer.clientX, rect, AUTO_SCROLL_ZONE, direction);
  if (inlineStep !== 0) {
    // a range ends at the last column, so blank columns stay out of the scroll
    applyInlineScrollDelta(scrollElement, inlineStep * AUTO_SCROLL_STEP, direction, session.layoutRef.current.trackRights.at(-1));
    scrolled = true;
  }
  return scrolled;
}

/** One frame of a drag: edge auto-scroll, then the selection extends to the cell under the pointer. */
export function stepDragFrame(session: DragSession): void {
  const { scrollRef, lastPointerRef, dragRef, rafRef, captureElementRef } = session;
  const scrollElement = scrollRef.current;
  const pointer = lastPointerRef.current;
  const drag = dragRef.current;
  if (!scrollElement || !pointer || !drag) {
    rafRef.current = null;
    return;
  }
  // Once edge auto-scroll engages, the pressed element will unmount out of the rendered window;
  // the browser releases the capture on unmount and cancels a touch pointer with it. Hand the
  // capture to the scroll element, which outlives the drag.
  if (autoScrollAtEdges(session, scrollElement, pointer) && captureElementRef.current && captureElementRef.current !== scrollElement) {
    safeSetPointerCapture(scrollElement, drag.pointerId);
    captureElementRef.current = scrollElement;
  }
  extendDragToPointer(session, scrollElement, pointer, drag);
  scheduleDragFrame(session);
}

/** The selection extends to the cell under the pointer, once a marker or checkbox drag left its anchor row. */
function extendDragToPointer(session: DragSession, scrollElement: HTMLElement, pointer: { clientX: number; clientY: number }, drag: DragState): void {
  const { storeApi, layoutRef, actions } = session;
  const state = storeApi.getState();
  const rowCount = state.viewIndex.length;
  const coord = pointerToCoord(pointer.clientX, pointer.clientY, scrollElement, layoutRef.current, rowCount);
  const clamped = {
    col: Math.max(0, Math.min(coord.col, Math.max(0, state.visibleColumns.length - 1))),
    row: Math.max(0, Math.min(coord.row, Math.max(0, rowCount - 1))),
  };
  if (drag.pendingOffAnchor) {
    if (clamped.row === drag.anchor) return;
    drag.pendingOffAnchor = false;
    drag.leftAnchor = true;
  }
  if (drag.mode === "range") actions.extendToAt(clamped);
  else if (drag.mode === "row") {
    if (state.enableRangeSelection) getInternalActions(storeApi)._checkRowRangeAt(clamped.row);
  }
  else actions.selectColumnAt(clamped.col, { extendFromLast: true });
}

function releaseCapture(element: Element | null, pointerId: number | undefined): void {
  // jsdom and older DOMs lack the pointer capture methods
  if (!element || pointerId === undefined || !("hasPointerCapture" in element) || !("releasePointerCapture" in element)) return;
  if (element.hasPointerCapture(pointerId)) element.releasePointerCapture(pointerId);
}

export function endDragSession(session: DragSession): void {
  releaseCapture(session.captureElementRef.current, session.dragRef.current?.pointerId);
  session.captureElementRef.current = null;
  session.dragRef.current = null;
  session.lastPointerRef.current = null;
  getInternalActions(session.storeApi)._setSelectionPress(false);
  stopAutoScroll(session);
  session.documentListenersRef.current?.();
  session.documentListenersRef.current = null;
}

/** An armed checkbox press that never wrote a row leaves the earlier anchor in place. */
function abandonDrag(session: DragSession, endDrag: () => void): void {
  const armed = session.dragRef.current?.armed;
  if (armed && session.storeApi.getState().rowRangeGesture === armed.armed) session.storeApi.setState({ rowRangeGesture: armed.before });
  endDrag();
}

function onDragMove(session: DragSession, runDragFrame: () => void, event: PointerEvent): void {
  const { dragRef, lastPointerRef, pendingActiveClickRef, linkPressRef, scrollRef, layoutRef, storeApi, rafRef } = session;
  if (!dragRef.current || dragRef.current.pointerId !== event.pointerId) return;
  lastPointerRef.current = { clientX: event.clientX, clientY: event.clientY };
  // Pointer capture still fires `click` on the pressed cell after a drag, even one that ends back there.
  const pending = pendingActiveClickRef.current;
  const linkPress = linkPressRef.current;
  const scrollElement = scrollRef.current;
  if ((pending || linkPress) && scrollElement) {
    const coord = pointerToCell(event.clientX, event.clientY, scrollElement, layoutRef.current, storeApi.getState().viewIndex.length) ?? null;
    if (pending && !sameCoord(coord, pending)) pendingActiveClickRef.current = null;
    if (linkPress && !sameCoord(coord, linkPress)) linkPressRef.current = null;
  }
  // the frame loop kills itself when no move has arrived yet (slow press-then-drag) —
  // restart it here or a drag whose first move lands after frame 1 never paints (user QA).
  if (rafRef.current === null) rafRef.current = requestAnimationFrame(runDragFrame);
}

/** With the capture on the scroll element, the post-drag click never reaches the pressed cell, so the pending active-cell press resolves at the pointerup. */
function resolvePendingClickAtUp(session: DragSession, event: PointerEvent, scrollElement: HTMLElement): void {
  const { pendingActiveClickRef, layoutRef, storeApi } = session;
  const pending = pendingActiveClickRef.current;
  pendingActiveClickRef.current = null;
  if (event.type === "pointercancel" || !pending || event.detail >= 2) return;
  const coord = pointerToCell(event.clientX, event.clientY, scrollElement, layoutRef.current, storeApi.getState().viewIndex.length) ?? null;
  if (!sameCoord(coord, pending)) return;
  const state = storeApi.getState();
  if (state.readOnly || !hasActivateCell(state, pending)) return;
  getInternalActions(storeApi)._activateCellAt(pending);
  session.resolvedByClickRef.current = pending;
}

function swallowClickAfterRowDrag(session: DragSession, drag: DragState, event: PointerEvent, scrollElement: HTMLElement | null): void {
  if (event.type !== "pointerup" || drag.mode !== "row") return;
  if (drag.swallowClick) {
    swallowNextClick();
    return;
  }
  if (drag.anchor === undefined || !scrollElement) return;
  const endRow = pointerToCell(event.clientX, event.clientY, scrollElement, session.layoutRef.current, session.storeApi.getState().viewIndex.length)?.row;
  if (endRow !== drag.anchor || drag.leftAnchor) swallowNextClick();
}

function onDragUp(session: DragSession, endDrag: () => void, event: PointerEvent): void {
  const drag = session.dragRef.current;
  if (!drag || drag.pointerId !== event.pointerId) return;
  const scrollElement = session.scrollRef.current;
  const pointer = session.lastPointerRef.current;
  // A release in the same frame as the last move would end the drag before that move's frame runs.
  if (event.type === "pointerup" && scrollElement && pointer) extendDragToPointer(session, scrollElement, pointer, drag);
  const capturedByScroll = scrollElement !== null && session.captureElementRef.current === scrollElement;
  if (event.type === "pointercancel" || capturedByScroll) session.linkPressRef.current = null;
  if (capturedByScroll) resolvePendingClickAtUp(session, event, scrollElement);
  swallowClickAfterRowDrag(session, drag, event, scrollElement);
  if (event.type === "pointercancel") abandonDrag(session, endDrag);
  else endDrag();
}

/** Listens on `document` for the rest of the drag; returns the teardown. */
function attachDragListeners(session: DragSession, ends: DragEnds): () => void {
  const abandon = () => abandonDrag(session, ends.endDrag);
  const onLostCapture = (event: PointerEvent) => {
    if (session.dragRef.current?.pointerId === event.pointerId && event.target === session.captureElementRef.current) abandon();
  };
  const onMove = (event: PointerEvent) => onDragMove(session, ends.runDragFrame, event);
  const onUp = (event: PointerEvent) => onDragUp(session, ends.endDrag, event);
  document.addEventListener("pointermove", onMove);
  document.addEventListener("pointerup", onUp);
  document.addEventListener("pointercancel", onUp);
  document.addEventListener("lostpointercapture", onLostCapture);
  window.addEventListener("blur", abandon);
  return () => {
    document.removeEventListener("pointermove", onMove);
    document.removeEventListener("pointerup", onUp);
    document.removeEventListener("pointercancel", onUp);
    document.removeEventListener("lostpointercapture", onLostCapture);
    window.removeEventListener("blur", abandon);
  };
}

export function beginDragSession(session: DragSession, start: DragStart, ends: DragEnds): void {
  session.dragRef.current = { pointerId: start.pointerId, mode: start.mode, anchor: start.anchor, pendingOffAnchor: start.pendingOffAnchor };
  session.captureElementRef.current = start.captureElement ?? null;
  if (session.rafRef.current === null) session.rafRef.current = requestAnimationFrame(ends.runDragFrame);
  if (!session.documentListenersRef.current) session.documentListenersRef.current = attachDragListeners(session, ends);
}
