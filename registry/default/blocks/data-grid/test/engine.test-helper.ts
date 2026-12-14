import { server, userEvent } from "vitest/browser";

/** `cdp()` (Chrome DevTools Protocol emulation and heap reads) exists only in Chromium. */
export const hasCdp = server.browser === "chromium";

/** The timing budgets are measured in Chromium; other engines differ in speed, so they skip a budget assertion. */
export const chromiumBudgets = server.browser === "chromium";

let tabReach: Promise<boolean> | undefined;
/** Whether Tab stops on a button and a link: WebKit on Windows and macOS, like Safari by default, skips both; Linux WebKit and the other engines do not. Call it before the render. */
export function tabReachesButtonsAndLinks(): Promise<boolean> {
  tabReach ??= (async () => {
    const input = document.body.appendChild(document.createElement("input"));
    const button = document.body.appendChild(Object.assign(document.createElement("button"), { textContent: "tab probe" }));
    const link = document.body.appendChild(Object.assign(document.createElement("a"), { href: "#tab-probe", textContent: "tab probe" }));
    try {
      input.focus();
      await userEvent.tab();
      const reachesButton = document.activeElement === button;
      await userEvent.tab();
      return reachesButton && document.activeElement === link;
    } finally {
      input.remove();
      button.remove();
      link.remove();
    }
  })();
  return tabReach;
}

/** A mouse press on `target` as Safari makes it on a button or link: the focus leaves for the page instead of moving to `target`. */
export function pressWithoutFocus(target: Element): void {
  const init = { bubbles: true, cancelable: true, composed: true, button: 0, pointerType: "mouse", isPrimary: true };
  target.dispatchEvent(new PointerEvent("pointerdown", init));
  target.dispatchEvent(new MouseEvent("mousedown", init));
  (document.activeElement as HTMLElement | null)?.blur();
  target.dispatchEvent(new PointerEvent("pointerup", init));
  target.dispatchEvent(new MouseEvent("mouseup", init));
  target.dispatchEvent(new MouseEvent("click", init));
}

let clickFocus: Promise<boolean> | undefined;
/** Whether a click focuses a button: WebKit on Windows and macOS, like Safari, does not; Linux WebKit and the other engines do. Call it before the render. */
export function clickFocusesButton(): Promise<boolean> {
  clickFocus ??= (async () => {
    const button = document.body.appendChild(document.createElement("button"));
    button.textContent = "click focus probe";
    try {
      await userEvent.click(button);
      return document.activeElement === button;
    } finally {
      button.remove();
    }
  })();
  return clickFocus;
}

let shiftTabAfterPress: Promise<boolean> | undefined;
/** Whether Shift+Tab leaves a focusable element after a press on its child: WebKit keeps the focus on it, so a pressed grid cell traps Shift+Tab there (open bug). */
export function shiftTabLeavesPressedElement(): Promise<boolean> {
  shiftTabAfterPress ??= (async () => {
    const root = document.body.appendChild(document.createElement("div"));
    root.innerHTML = '<input><div tabindex="0"><span>shift tab probe</span></div>';
    try {
      await userEvent.click(root.querySelector("span")!);
      await userEvent.tab({ shift: true });
      return document.activeElement === root.querySelector("input");
    } finally {
      root.remove();
    }
  })();
  return shiftTabAfterPress;
}

let revealsTextarea: boolean | undefined;
/** Whether a focus scroll brings all of a tall textarea into its scroller: WebKit stops short and leaves its end under the edge. */
export function focusScrollRevealsTextarea(): boolean {
  if (revealsTextarea !== undefined) return revealsTextarea;
  const scroller = document.body.appendChild(document.createElement("div"));
  scroller.style.cssText = "height:200px;overflow-y:auto;scroll-padding-block:24px";
  scroller.innerHTML = '<div style="height:400px"></div><textarea style="display:block;height:64px"></textarea>';
  try {
    const textarea = scroller.querySelector("textarea")!;
    textarea.focus();
    revealsTextarea = textarea.getBoundingClientRect().bottom <= scroller.getBoundingClientRect().bottom;
    return revealsTextarea;
  } finally {
    scroller.remove();
  }
}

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
