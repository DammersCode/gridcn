import { server } from "vitest/browser";

/** `cdp()` (Chrome DevTools Protocol emulation and heap reads) exists only in Chromium. */
export const hasCdp = server.browser === "chromium";

/** The timing budgets are measured in Chromium; other engines differ in speed, so they skip a budget assertion. */
export const chromiumBudgets = server.browser === "chromium";

/** The id of the live mouse pointer, the only id `setPointerCapture` accepts for a synthetic event: Firefox numbers it 0, the others 1. */
export const mousePointerId = server.browser === "firefox" ? 0 : 1;

/** A bubbling, cancelable `ClipboardEvent` that carries `clipboardData` in every engine: Firefox drops that init field on a synthetic event. */
export function clipboardEvent(type: "copy" | "cut" | "paste", clipboardData: DataTransfer, init: EventInit = {}): ClipboardEvent {
  const event = new ClipboardEvent(type, { bubbles: true, cancelable: true, ...init });
  Object.defineProperty(event, "clipboardData", { value: clipboardData });
  return event;
}
