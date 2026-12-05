import { afterEach, describe, expect, it } from "vitest";
import { getElementStore } from "./use-scroll-snapshot";

function scroller(scrollTop: number): HTMLDivElement {
  const el = document.createElement("div");
  let top = scrollTop;
  let writes = 0;
  Object.defineProperty(el, "scrollTop", { configurable: true, get: () => top, set: (v: number) => ((top = v), writes++) });
  Object.defineProperty(el, "clientHeight", { configurable: true, value: 400 });
  Object.defineProperty(el, "scrollHeight", { configurable: true, value: 10_000 });
  Object.defineProperty(el, "writes", { get: () => writes });
  document.body.append(el);
  return el;
}

afterEach(() => document.body.replaceChildren());

// TanStack Virtual skips size compensation on a backward scroll so a scrollTop write never fights the scroll; this store writes none while scrolling, in either direction
describe("an anchor during a scroll", () => {
  it.each([["up", 4000, 3900], ["down", 4000, 4100]])("moves the content without a scrollTop write while the user scrolls %s", (_, from, to) => {
    const el = scroller(from);
    const store = getElementStore(el);
    const unsubscribe = store.subscribe(() => {});
    el.scrollTop = to;
    el.dispatchEvent(new Event("scroll"));
    expect(store.getSnapshot().isScrolling).toBe(true);
    const writes = (el as unknown as { writes: number }).writes;
    const moved = store.anchorScrollTop(to + 120, 9_600);
    expect((el as unknown as { writes: number }).writes).toBe(writes);
    expect(el.scrollTop).toBe(to);
    expect(moved.scrollTop).toBe(to + 120);
    unsubscribe();
  });
});
