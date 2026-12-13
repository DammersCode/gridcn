import { useEffect, useRef, type RefObject } from "react";
import { GRID_ROLE_SELECTOR, gridAttrSelector } from "../data-attributes";

/** The controls Safari does not focus on a press. */
export const UNFOCUSED_ON_PRESS = 'button, a[href], [role="button"]';

/**
 * The button or link that the last press outside a cell editor landed on, while the editor is mounted. Safari does not focus a pressed
 * button or link, so after such a press the focus rests on the page and only this ref tells that the user moved on.
 */
export function usePressedControl(): RefObject<Element | null> {
  const pressed = useRef<Element | null>(null);
  useEffect(() => {
    const onPress = (event: PointerEvent) => {
      const control = event.target instanceof Element ? event.target.closest(UNFOCUSED_ON_PRESS) : null;
      pressed.current = control?.closest(gridAttrSelector("cellEditor")) ? null : control;
    };
    // a key afterwards is a new move of the user, so an earlier press no longer counts
    const onKey = () => (pressed.current = null);
    document.addEventListener("pointerdown", onPress, true);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("pointerdown", onPress, true);
      document.removeEventListener("keydown", onKey, true);
    };
  }, []);
  return pressed;
}

/** Whether `pressed` is a button or link outside the grid of `anchor`: a press that moved the user on, also where Safari left the focus behind. */
export function pressedOutsideGrid(pressed: Element | null, anchor: Element | null | undefined): boolean {
  return pressed?.isConnected === true && anchor?.closest(GRID_ROLE_SELECTOR)?.contains(pressed) !== true;
}

/**
 * True when the focus sits on the page, the grid element, or inside the cell that holds `anchor`, so an editor popup that opens again can take it;
 * an element the user moved the focus to keeps it, and so does a button or link outside the grid that the user pressed (`pressed`).
 */
export function focusIsFree(anchor: Element | null | undefined, pressed: Element | null = null): boolean {
  const holder = anchor?.ownerDocument.activeElement ?? document.activeElement;
  // WebKit lands the focus of such a press on the page or on the editor's own trigger
  if (pressedOutsideGrid(pressed, anchor)) return false;
  if (!holder || holder === holder.ownerDocument.body) return true;
  return holder === anchor?.closest(GRID_ROLE_SELECTOR) || anchor?.closest('[role="gridcell"]')?.contains(holder) === true;
}
