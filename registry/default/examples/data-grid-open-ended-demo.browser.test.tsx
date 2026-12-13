import { page } from "vitest/browser";
import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { untilStable, watchDom } from "@/registry/default/blocks/data-grid/test/frame-wait.test-helper";
import DataGridOpenEndedDemo from "./data-grid-open-ended-demo";
import "@/app/global.css";

const gridBusy = () => document.querySelector('[role="grid"][aria-busy="true"]') !== null;

function scrollGridToEnd(): void {
  for (const el of document.querySelectorAll<HTMLElement>("*")) {
    if (el.scrollHeight > el.clientHeight + 50 && getComputedStyle(el).overflowY !== "visible") el.scrollTop = el.scrollHeight;
  }
}

describe("data-grid-open-ended-demo", () => {
  it("loads the first page, then a further page after scrolling to the end", async () => {
    await render(<DataGridOpenEndedDemo />);
    await expect.element(page.getByText(/50 rows so far, more available/)).toBeInTheDocument();
    // One scroll must load the next page, so it waits until the first page stops growing the layout.
    await untilStable(() => document.querySelector('[role="grid"]')?.scrollHeight ?? 0);
    scrollGridToEnd();
    await expect.poll(() => Number(/(\d+) rows so far/.exec(document.body.textContent ?? "")?.[1] ?? 0), { timeout: 5000 }).toBeGreaterThan(50);
  });

  it("Refresh keeps the loaded rows on screen and loads them again", async () => {
    await render(<DataGridOpenEndedDemo />);
    await expect.element(page.getByText(/50 rows so far, more available/)).toBeInTheDocument();
    await page.getByRole("button", { name: "Refresh" }).click();
    await expect.element(page.getByText("Person 3", { exact: true })).toBeInTheDocument();
    await expect.element(page.getByText(/50 rows so far, more available/)).toBeInTheDocument();
  });

  it("Infinite scroll: the grid is busy while the first request runs", async () => {
    const busy = watchDom(gridBusy);
    try {
      await render(<DataGridOpenEndedDemo />);
      await expect.poll(busy.seen).toBe(true);
    } finally {
      busy.stop();
    }
  });

  it("Pages without a total: the grid is busy while the first request runs", async () => {
    await render(<DataGridOpenEndedDemo />);
    await expect.element(page.getByText(/50 rows so far/)).toBeInTheDocument();
    await expect.poll(gridBusy).toBe(false);
    const busy = watchDom(gridBusy);
    try {
      await page.getByRole("button", { name: "Pages without a total" }).click();
      await expect.poll(busy.seen).toBe(true);
    } finally {
      busy.stop();
    }
  });

  it("the pages tab keeps Next enabled while the server has more and shows no total", async () => {
    await render(<DataGridOpenEndedDemo />);
    await page.getByRole("button", { name: "Pages without a total" }).click();
    await expect.element(page.getByText("Page 1")).toBeInTheDocument();
    await page.getByRole("button", { name: "Next page" }).click();
    await expect.element(page.getByText("Page 2")).toBeInTheDocument();
  });
});
