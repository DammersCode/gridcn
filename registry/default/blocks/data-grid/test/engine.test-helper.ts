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

let mouseMoves: Promise<PointerEvent[]> | undefined;
/** Two real mouse moves over a probe box; the pointer rests at the top left of the page afterwards. */
function probeMouseMoves(): Promise<PointerEvent[]> {
  mouseMoves ??= (async () => {
    const box = document.body.appendChild(document.createElement("div"));
    box.style.cssText = "position:fixed;left:0;top:0;width:100px;height:40px";
    const moves: PointerEvent[] = [];
    box.addEventListener("pointermove", (event) => moves.push(event));
    try {
      await userEvent.hover(box, { position: { x: 10, y: 10 } });
      await userEvent.hover(box, { position: { x: 60, y: 30 } });
      if (moves.length === 0) throw new Error("probeMouseMoves: the probe saw no pointer move");
      return moves;
    } finally {
      box.remove();
    }
  })();
  return mouseMoves;
}

/** Whether a real mouse move carries `movementX`/`movementY`: Playwright's WebKit sends none, so a Base UI menu reads it as a resting pointer. Call it before the render. */
export async function pointerMovesCarryMovement(): Promise<boolean> {
  return (await probeMouseMoves()).some((move) => move.movementX !== 0 || move.movementY !== 0);
}

/** The id of the live mouse pointer, the only id `setPointerCapture` accepts for a synthetic event (Firefox numbers it 0, the others 1). Call it before the render. */
export async function mousePointerId(): Promise<number> {
  const [first] = await probeMouseMoves();
  return first?.pointerId ?? 1;
}

/** The `scrollHeight` of a scroller around a block of `height` px: Firefox gives a 36 million px block a height of 0. */
export function scrollHeightAround(height: number): number {
  const scroller = document.body.appendChild(document.createElement("div"));
  scroller.style.cssText = "height:100px;overflow-y:auto";
  scroller.innerHTML = `<div style="height:${height}px"></div>`;
  try {
    return scroller.scrollHeight;
  } finally {
    scroller.remove();
  }
}

/** Gives each trusted clipboard event a test-owned `clipboardData` (`pasteText` on a paste) and cancels its native action, so a real Ctrl+C, X or V never touches the OS clipboard that the desktop and parallel files share. */
export function pinClipboard(pasteText: string, signal: AbortSignal): void {
  for (const type of ["copy", "cut", "paste"]) {
    window.addEventListener(
      type,
      (event) => {
        if (!event.isTrusted) return;
        const data = new DataTransfer();
        if (type === "paste") data.setData("text/plain", pasteText);
        Object.defineProperty(event, "clipboardData", { value: data });
      },
      { capture: true, signal },
    );
    window.addEventListener(
      type,
      (event) => {
        if (event.isTrusted) event.preventDefault();
      },
      { signal },
    );
  }
}

/** A bubbling, cancelable `ClipboardEvent` that carries `clipboardData` in every engine: Firefox drops that init field on a synthetic event. */
export function clipboardEvent(type: "copy" | "cut" | "paste", clipboardData: DataTransfer, init: EventInit = {}): ClipboardEvent {
  const event = new ClipboardEvent(type, { bubbles: true, cancelable: true, ...init });
  Object.defineProperty(event, "clipboardData", { value: clipboardData });
  return event;
}
