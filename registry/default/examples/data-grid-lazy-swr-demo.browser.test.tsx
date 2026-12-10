import { useState } from "react";
import { flushSync } from "react-dom";
import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import DataGridLazySwrDemo from "./data-grid-lazy-swr-demo";
import "@/app/global.css";

/** The demo's SIMULATED_LATENCY_MS: the demo arming this timer means its fake request is in flight. */
const REQUEST_MS = 300;

let unmountDemo = () => {};
function Mounted() {
  const [shown, setShown] = useState(true);
  unmountDemo = () => flushSync(() => setShown(false));
  return shown ? <DataGridLazySwrDemo /> : null;
}

describe("data-grid-lazy-swr-demo", () => {
  it("loads a block after a remount that aborted its first request", async () => {
    const realSetTimeout = window.setTimeout;
    let inFlight = false;
    // the microtask runs before the request's timer can, so the unmount lands while it is in flight
    const timers = vi.spyOn(window, "setTimeout").mockImplementation(((handler: TimerHandler, ms?: number, ...args: unknown[]) => {
      if (ms === REQUEST_MS && !inFlight && new Error().stack?.includes("data-grid-lazy-swr-demo")) {
        inFlight = true;
        queueMicrotask(unmountDemo);
      }
      return realSetTimeout(handler, ms, ...args);
    }) as typeof window.setTimeout);
    try {
      await render(<Mounted />);
      await expect.poll(() => inFlight && document.querySelector("[role=grid]") === null).toBe(true);
    } finally {
      timers.mockRestore();
    }
    await render(<DataGridLazySwrDemo />);
    await vi.waitFor(() => expect(document.body.textContent).toContain("Person 0"), { timeout: 3000 });
  });
});
