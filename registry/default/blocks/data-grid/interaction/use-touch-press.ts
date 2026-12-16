"use client";

import { useCallback, useEffect, useRef, type PointerEvent as ReactPointerEvent } from "react";
import { createLongPressTimer, isDoubleTap, isTap, movedBeyondSlop, type TapSample } from "./touch-gestures";

type TouchPressSpec = { tapKey: string; onTap: (doubleTap: boolean) => void; onLongPress?: (() => void) | undefined };

/** Starts a touch press on a cell, header, or marker that resolves to a tap, a double tap, or a long press. */
export function useTouchPress(swallowNextClick: () => void): (event: ReactPointerEvent<HTMLElement>, spec: TouchPressSpec) => void {
  const touchTeardownRef = useRef<(() => void) | null>(null);
  const lastTapRef = useRef<TapSample | null>(null);

  const endTouchPress = useCallback(() => {
    touchTeardownRef.current?.();
    touchTeardownRef.current = null;
  }, []);
  useEffect(() => endTouchPress, [endTouchPress]);

  // A touch press resolves on release: the document listeners live only for the press, no pointer
  // capture is taken (native pan stays in charge), and a pan, cancel, second finger, or unmount ends it.
  const beginTouchPress = useCallback(
    (event: ReactPointerEvent<HTMLElement>, spec: TouchPressSpec) => {
      if (touchTeardownRef.current) {
        endTouchPress();
        lastTapRef.current = null;
        return;
      }
      const { pointerId } = event;
      const start = { x: event.clientX, y: event.clientY, time: event.timeStamp };
      const press = { fired: false };
      const longPress = spec.onLongPress
        ? createLongPressTimer(() => {
            press.fired = true;
            spec.onLongPress?.();
          })
        : null;
      const onMove = (e: PointerEvent) => {
        if (e.pointerId === pointerId && movedBeyondSlop(start, { x: e.clientX, y: e.clientY })) endTouchPress();
      };
      const onLost = (e: PointerEvent) => {
        if (e.pointerId === pointerId) endTouchPress();
      };
      const onEnd = (e: PointerEvent) => {
        if (e.pointerId !== pointerId) return;
        endTouchPress();
        // A long press is not a click: the click after its release must not sort, toggle, or select.
        if (press.fired && e.type === "pointerup") swallowNextClick();
        if (press.fired || e.type !== "pointerup") return;
        const end = { x: e.clientX, y: e.clientY, time: e.timeStamp };
        if (isTap(start, end)) {
          const tap: TapSample = { ...end, key: spec.tapKey };
          const doubleTap = isDoubleTap(lastTapRef.current, tap);
          lastTapRef.current = doubleTap ? null : tap;
          spec.onTap(doubleTap);
        }
      };
      const onBlur = () => endTouchPress();
      document.addEventListener("pointermove", onMove);
      document.addEventListener("pointerup", onEnd);
      document.addEventListener("pointercancel", onEnd);
      document.addEventListener("lostpointercapture", onLost);
      window.addEventListener("blur", onBlur);
      touchTeardownRef.current = () => {
        longPress?.cancel();
        document.removeEventListener("pointermove", onMove);
        document.removeEventListener("pointerup", onEnd);
        document.removeEventListener("pointercancel", onEnd);
        document.removeEventListener("lostpointercapture", onLost);
        window.removeEventListener("blur", onBlur);
      };
      longPress?.arm();
    },
    [endTouchPress, swallowNextClick],
  );
  return beginTouchPress;
}
