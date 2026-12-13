import { server } from "vitest/browser";

/** `cdp()` (Chrome DevTools Protocol emulation and heap reads) exists only in Chromium. */
export const hasCdp = server.browser === "chromium";

/** The timing budgets are measured in Chromium; other engines differ in speed, so they skip a budget assertion. */
export const chromiumBudgets = server.browser === "chromium";

/** WebKit, like Safari by default, leaves buttons and links out of the Tab order and does not focus a clicked button. */
export const focusesButtonsAndLinks = server.browser !== "webkit";

/** Playwright's WebKit mouse moves carry no `movementX`/`movementY`, so a Base UI menu reads them as a resting pointer. */
export const pointerMovesCarryMovement = server.browser !== "webkit";

/** The id of the live mouse pointer, the only id `setPointerCapture` accepts for a synthetic event: Firefox numbers it 0, the others 1. */
export const mousePointerId = server.browser === "firefox" ? 0 : 1;

/** A bubbling, cancelable `ClipboardEvent` that carries `clipboardData` in every engine: Firefox drops that init field on a synthetic event. */
export function clipboardEvent(type: "copy" | "cut" | "paste", clipboardData: DataTransfer, init: EventInit = {}): ClipboardEvent {
  const event = new ClipboardEvent(type, { bubbles: true, cancelable: true, ...init });
  Object.defineProperty(event, "clipboardData", { value: clipboardData });
  return event;
}
