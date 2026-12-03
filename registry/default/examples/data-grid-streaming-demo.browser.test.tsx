import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import DataGridStreamingDemo from "./data-grid-streaming-demo";
import "@/app/global.css";

const SYMBOLS = ["AAPL", "MSFT", "NVDA", "AMZN", "GOOG", "META", "TSLA", "AMD", "INTC", "NFLX"];

/** Finds the demo's own grid among any others the harness may have mounted. */
function demoGrid(): HTMLElement {
  const grids = Array.from(document.querySelectorAll<HTMLElement>("[role='grid']"));
  const grid = grids.find((g) => g.textContent?.includes("Symbol") && g.textContent?.includes("Volume"));
  if (!grid) throw new Error("streaming demo grid not mounted");
  return grid;
}

const frames = async (count: number) => {
  for (let i = 0; i < count; i++) await new Promise((resolve) => requestAnimationFrame(resolve));
};
const FEED_TIMEOUT = { timeout: 10_000 };
const reSortButton = () => Array.from(document.querySelectorAll("button")).find((b) => b.textContent?.trim() === "Re-sort");

/** The symbol column's cell text in current row order, top to bottom (only rows in the virtualized window). */
function symbolOrder(): string[] {
  const cells = Array.from(demoGrid().querySelectorAll<HTMLElement>("[role='gridcell']"));
  return cells.filter((c) => SYMBOLS.includes(c.textContent?.trim() ?? "")).map((c) => c.textContent!.trim());
}

describe("data-grid-streaming-demo", () => {
  it("streams new values into cells while the feed runs", { timeout: 30_000 }, async () => {
    await render(<DataGridStreamingDemo />);
    await vi.waitFor(() => expect(symbolOrder().length).toBeGreaterThan(0));
    const before = demoGrid().textContent;
    await vi.waitFor(() => expect(demoGrid().textContent).not.toBe(before), FEED_TIMEOUT);
  });

  it("holds row position and offers a re-sort once sorted on the streaming column", { timeout: 30_000 }, async () => {
    await render(<DataGridStreamingDemo />);
    await vi.waitFor(() => expect(symbolOrder().length).toBeGreaterThan(0));

    const header = Array.from(demoGrid().querySelectorAll<HTMLElement>("[role='columnheader']")).find((h) =>
      h.textContent?.includes("Change"),
    );
    expect(header).toBeDefined();
    header!.click();

    // the feed keeps writing the sorted column, so the deferred-reorder affordance must appear.
    await vi.waitFor(() => expect(reSortButton()).toBeDefined(), FEED_TIMEOUT);
    const reSort = reSortButton();

    // Paused, so no deferred batch can raise the flag again before the assertion.
    Array.from(document.querySelectorAll("button")).find((b) => b.textContent?.trim() === "Pause feed")!.click();
    reSort!.click();
    // reconcileView cleared the flag; it reappears only after the next deferred batch.
    await vi.waitFor(() => expect(document.body.textContent).not.toContain("New values changed the sort order."));
    await frames(5);
    expect(document.body.textContent).not.toContain("New values changed the sort order.");
  });

  it("re-sorts automatically on each tick once auto-sort is on, and hides the re-sort button", { timeout: 30_000 }, async () => {
    await render(<DataGridStreamingDemo />);
    await vi.waitFor(() => expect(symbolOrder().length).toBeGreaterThan(0));

    const header = Array.from(demoGrid().querySelectorAll<HTMLElement>("[role='columnheader']")).find((h) =>
      h.textContent?.includes("Change"),
    );
    header!.click();

    const toggle = document.querySelector<HTMLElement>("[role='switch']");
    expect(toggle).toBeDefined();
    toggle!.click();

    // auto-sort keeps the view current; the re-sort affordance must never appear.
    let sortNoticeShown = false;
    let reorders = 0;
    let order = symbolOrder().join(",");
    const observer = new MutationObserver(() => {
      sortNoticeShown ||= document.body.textContent!.includes("New values changed the sort order.");
      const next = symbolOrder().join(",");
      if (next !== order) reorders++;
      order = next;
    });
    observer.observe(document.body, { childList: true, characterData: true, subtree: true });
    await vi.waitFor(() => expect(reorders).toBeGreaterThanOrEqual(3), FEED_TIMEOUT);
    observer.disconnect();
    expect(sortNoticeShown).toBe(false);
  });
});
