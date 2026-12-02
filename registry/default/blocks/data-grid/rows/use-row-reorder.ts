"use client";

import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { AUTO_SCROLL_STEP, AUTO_SCROLL_ZONE } from "../virtualization/direction";
import { getElementStore } from "../virtualization/use-scroll-snapshot";
import { safeSetPointerCapture } from "../interaction/safe-set-pointer-capture";
import type { CompactSelectionLike } from "../types";

/** px of vertical pointer movement off the origin row before a marker press commits to a reorder drag. */
const REORDER_THRESHOLD = 5;

/**
 * Final landing view index (arrayMove semantics) for moving the row at view index `from` to the
 * boundary half of view index `over`: dragging down, "before over" lands on `over - 1`; dragging
 * up, "after over" lands on `over + 1`. A boundary on the origin row itself lands on `from` (no-op).
 */
export function predictReorderTarget(from: number, over: number, position: "before" | "after"): number {
  if (from === over) return from;
  return position === "before" ? (from < over ? over - 1 : over) : from < over ? over : over + 1;
}

/**
 * Final view index of the first of the dragged `rows` (ascending) when they drop at the boundary half
 * of view index `over`: the boundary shifts up by the dragged rows above it.
 */
export function predictBlockTarget(rows: readonly number[], over: number, position: "before" | "after"): number {
  const boundary = position === "before" ? over : over + 1;
  let above = 0;
  for (const row of rows) if (row < boundary) above++;
  return boundary - above;
}

/** Live reorder-drag UI state: the dragged rows and where the drop indicator should render. */
export type RowReorderState = {
  /** The pressed row. */
  draggingRow: number;
  /** Every dragged row: the checked rows when the pressed row is checked, else the pressed row alone. */
  rows: CompactSelectionLike;
  /** View row index the drop indicator renders next to, or null before the pointer has crossed into another row. */
  overRow: number | null;
  /** Drop indicator renders above/below `overRow`. */
  position: "before" | "after";
};

/** Per-marker pointerdown handler + the shared drag state, one instance per `<DataGridBody>`. */
export type RowReorderHandlers = {
  /** Attach to every marker cell's pointerdown (never the checkbox glyph's own press). */
  onMarkerDragPointerDown: (viewRowIndex: number, event: ReactPointerEvent<HTMLElement>) => void;
  dragState: RowReorderState | null;
};

/**
 * Drag-to-reorder rows. A press on a checked row drags every checked row. The marker cell routes presses to this hook from the drag handle zone only
 * (see DataGridMarkerCell's zone routing), so the gesture never shares a press with the
 * row-select range-drag — no coexistence disambiguation is needed. The caller passes `enabled`
 * only for the marker's `reorder` family (see RowMarkersMode). Within an armed drag handle press:
 * **a vertical drag that leaves the origin row becomes a reorder drag** (mirrors
 * {@link import("../columns/use-column-reorder").useColumnReorder}); a press+drag that never leaves
 * the origin row (or moves before `REORDER_THRESHOLD`) is a no-op: a drag handle press never changes the
 * selection. The drag handle zone is never armed on <kbd>Shift</kbd>.
 *
 * While armed, the hook auto-scrolls the grid's scroll element (same zone/step as the interaction
 * layer's select-drag) when the pointer sits beyond a viewport edge, and re-resolves the drop
 * boundary after each scrolled frame so a stationary pointer keeps tracking the scrolling content
 * — rows outside the rendered window stay reachable through that auto-scroll. When the drag
 * arms, the hook takes pointer capture on the scroll element, never the drag handle: a touch pointer's
 * implicit capture on the drag handle releases when the drag handle's row unmounts mid-auto-scroll, which would
 * sever the gesture's document-level tracking. <kbd>Escape</kbd> cancels the gesture in flight.
 */
export function useRowReorder(args: {
  enabled: boolean;
  /** Resolves the row element at a client point to a view row index + above/below half, or null off any row. */
  hitTestRow: (clientX: number, clientY: number) => { row: number; position: "before" | "after" } | null;
  onReorder: (rows: CompactSelectionLike, over: number, position: "before" | "after") => void;
  /** The rows a press on view row `pressedRow` drags, read when the drag arms. */
  getDragRows: (pressedRow: number) => CompactSelectionLike;
  /** The grid's scroll element, for edge auto-scroll; null before the root mounts. */
  getScrollElement: () => HTMLElement | null;
  /** A value that changes when the view rows change; a drop after a change is cancelled, as the armed rows point at other records. */
  viewVersion?: (() => unknown) | undefined;
}): RowReorderHandlers {
  const { enabled } = args;
  const argsRef = useRef(args);
  argsRef.current = args;

  const [dragState, setDragState] = useState<RowReorderState | null>(null);
  // attached once per gesture, the document listener would close over stale React state without this ref
  const dragStateRef = useRef<RowReorderState | null>(null);
  const pendingRef = useRef<{ row: number; startX: number; startY: number; pointerId: number } | null>(null);
  const pointerPointRef = useRef<{ x: number; y: number } | null>(null);
  const cleanupRef = useRef<(() => void) | null>(null);
  const rafRef = useRef<number | null>(null);
  const captureRef = useRef<{ el: Element; pointerId: number } | null>(null);

  const setDrag = useCallback((next: RowReorderState | null) => {
    dragStateRef.current = next;
    setDragState(next);
  }, []);

  // one rAF per frame scrolls a fixed step in an edge zone, then re-runs the hit test so the indicator tracks the scrolling content
  const runFrame = useCallback(() => {
    const drag = dragStateRef.current;
    const point = pointerPointRef.current;
    if (!drag || !point) {
      rafRef.current = null;
      return;
    }
    const el = argsRef.current.getScrollElement();
    if (el) {
      const rect = el.getBoundingClientRect();
      const scrollStore = getElementStore(el);
      const before = scrollStore.readVirtualTop();
      const step = point.y < rect.top + AUTO_SCROLL_ZONE ? -AUTO_SCROLL_STEP : point.y > rect.bottom - AUTO_SCROLL_ZONE ? AUTO_SCROLL_STEP : 0;
      if (step !== 0) scrollStore.scrollToVirtual(before + step);
      if (scrollStore.readVirtualTop() !== before) {
        const hit = argsRef.current.hitTestRow(point.x, point.y);
        const overRow = hit?.row ?? null;
        const position = hit?.position ?? drag.position;
        if (overRow !== drag.overRow || position !== drag.position) {
          setDrag({ ...drag, overRow, position });
        }
      }
    }
    rafRef.current = requestAnimationFrame(runFrame);
  }, [setDrag]);

  const stopLoop = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  const teardown = useCallback(() => {
    const captureEl = captureRef.current?.el as (Element & { hasPointerCapture?: ((id: number) => boolean) | undefined; releasePointerCapture?: ((id: number) => void) | undefined; style?: CSSStyleDeclaration | undefined }) | null;
    const captureId = captureRef.current?.pointerId;
    if (captureEl && captureId !== undefined && captureEl.hasPointerCapture?.(captureId)) {
      captureEl.releasePointerCapture?.(captureId);
    }
    if (captureEl?.style) captureEl.style.cursor = "";
    captureRef.current = null;
    cleanupRef.current?.();
    cleanupRef.current = null;
    pendingRef.current = null;
    pointerPointRef.current = null;
    stopLoop();
    setDrag(null);
  }, [setDrag, stopLoop]);

  const onMarkerDragPointerDown = useCallback(
    (viewRowIndex: number, event: ReactPointerEvent<HTMLElement>) => {
      if (event.button !== 0) return;
      // Shift+drag is always row-select (disambiguation rule above) — never arm the reorder path.
      if (event.shiftKey) return;
      if (!enabled) return;
      // a second pointer must not arm a second listener set (the first cleanup would be overwritten, listeners leak)
      if (pendingRef.current) return;

      pendingRef.current = { row: viewRowIndex, startX: event.clientX, startY: event.clientY, pointerId: event.pointerId };
      let armedView: unknown;
      pointerPointRef.current = { x: event.clientX, y: event.clientY };

      const handleMove = (e: PointerEvent) => {
        const pending = pendingRef.current;
        if (!pending || e.pointerId !== pending.pointerId) return;
        pointerPointRef.current = { x: e.clientX, y: e.clientY };

        if (!dragStateRef.current) {
          // not yet armed: commit to reorder only past the threshold AND off the origin row (hitTest says a different row)
          const dy = Math.abs(e.clientY - pending.startY);
          if (dy < REORDER_THRESHOLD) return;
          const hit = argsRef.current.hitTestRow(e.clientX, e.clientY);
          if (!hit || hit.row === pending.row) return;
          // the drag handle can unmount mid-auto-scroll; the scroll element's capture outlives the drag
          const captureEl = argsRef.current.getScrollElement();
          safeSetPointerCapture(captureEl, pending.pointerId);
          captureRef.current = captureEl ? { el: captureEl, pointerId: pending.pointerId } : null;
          if (captureEl?.style) captureEl.style.cursor = "grabbing";
          armedView = argsRef.current.viewVersion?.();
          setDrag({ draggingRow: pending.row, rows: argsRef.current.getDragRows(pending.row), overRow: hit.row, position: hit.position });
          if (rafRef.current === null) rafRef.current = requestAnimationFrame(runFrame);
          return;
        }

        const hit = argsRef.current.hitTestRow(e.clientX, e.clientY);
        const prev = dragStateRef.current;
        setDrag({ ...prev, overRow: hit?.row ?? null, position: hit?.position ?? prev.position });
      };

      const handleUp = (e: PointerEvent) => {
        const pending = pendingRef.current;
        if (!pending || e.pointerId !== pending.pointerId) return;
        const finalState = dragStateRef.current;
        if (finalState && finalState.overRow !== null && argsRef.current.viewVersion?.() === armedView) {
          argsRef.current.onReorder(finalState.rows, finalState.overRow, finalState.position);
        }
        teardown();
      };

      // Escape cancels the gesture in flight (no reorder, no selection side effects).
      const handleKey = (e: KeyboardEvent) => {
        if (e.key === "Escape") teardown();
      };

      const handleLost = (e: Event) => {
        if (e.type === "lostpointercapture" && e.target !== document && e.target !== captureRef.current?.el) return;
        if ("pointerId" in e && e.pointerId !== pendingRef.current?.pointerId) return;
        teardown();
      };

      document.addEventListener("pointermove", handleMove);
      document.addEventListener("pointerup", handleUp);
      document.addEventListener("pointercancel", handleLost);
      document.addEventListener("keydown", handleKey);
      document.addEventListener("lostpointercapture", handleLost);
      window.addEventListener("blur", handleLost);
      cleanupRef.current = () => {
        document.removeEventListener("pointermove", handleMove);
        document.removeEventListener("pointerup", handleUp);
        document.removeEventListener("pointercancel", handleLost);
        document.removeEventListener("keydown", handleKey);
        document.removeEventListener("lostpointercapture", handleLost);
        window.removeEventListener("blur", handleLost);
      };
    },
    [enabled, runFrame, setDrag, teardown],
  );

  useEffect(() => teardown, [teardown]);

  return { onMarkerDragPointerDown, dragState };
}
