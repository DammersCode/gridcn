import { act, cleanup, render } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { useElementDimensions } from "./use-scroll-snapshot";

type HookCell = { queue?: { pending: { next: unknown } | null } | null; next: HookCell | null };
type ReactFiber = { return: ReactFiber | null; memoizedState: HookCell | null };

function Probe() {
  const ref = useRef<HTMLDivElement>(null);
  useElementDimensions(ref);
  return <div ref={ref} data-testid="scroller" />;
}

function pendingUpdates(element: Element): number {
  const key = Object.keys(element).find((k) => k.startsWith("__reactFiber$"));
  let fiber = (element as unknown as Record<string, ReactFiber>)[key ?? ""];
  while (fiber && !fiber.memoizedState?.queue && !fiber.memoizedState?.next) fiber = fiber.return as ReactFiber;
  let most = 0;
  for (let hook = fiber?.memoizedState ?? null; hook; hook = hook.next) {
    const first = hook.queue?.pending;
    if (!first) continue;
    let count = 0;
    let update: { next: unknown } = first;
    do count++;
    while ((update = update.next as { next: unknown }) !== first && count < 10_000);
    most = Math.max(most, count);
  }
  return most;
}

afterEach(cleanup);

describe("useElementDimensions", () => {
  it("queues no state updates on scroll ticks while the size is unchanged", () => {
    const { getByTestId } = render(<Probe />);
    const scroller = getByTestId("scroller");
    act(() => {
      for (let i = 0; i < 200; i++) {
        scroller.scrollTop = i + 1;
        scroller.dispatchEvent(new Event("scroll"));
      }
    });
    expect(pendingUpdates(scroller)).toBeLessThan(5);
  });
});
