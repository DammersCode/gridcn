import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-react";
import type { ReactNode } from "react";
import BroadcastSelectionDemo from "@/registry/default/examples/data-grid-broadcast-selection-demo";
import CursorQueryDemo from "@/registry/default/examples/data-grid-cursor-query-demo";
import LearnColumnsDemo from "@/registry/default/examples/data-grid-learn-columns-demo";
import LearnEditDemo from "@/registry/default/examples/data-grid-learn-edit-demo";
import LearnFailuresDemo from "@/registry/default/examples/data-grid-learn-failures-demo";
import LearnServerRowsDemo from "@/registry/default/examples/data-grid-learn-server-rows-demo";
import LearnStateDemo from "@/registry/default/examples/data-grid-learn-state-demo";
import LearnStreamingDemo from "@/registry/default/examples/data-grid-learn-streaming-demo";
import LearnStyleDemo from "@/registry/default/examples/data-grid-learn-style-demo";
import LearnToolbarDemo from "@/registry/default/examples/data-grid-learn-toolbar-demo";
import PushVerdictDemo from "@/registry/default/examples/data-grid-push-verdict-demo";
import RefreshRowsDemo from "@/registry/default/examples/data-grid-refresh-rows-demo";
import SaveQueryDemo from "@/registry/default/examples/data-grid-save-query-demo";
import SaveRevertDemo from "@/registry/default/examples/data-grid-save-revert-demo";
import SelectionQueryDemo from "@/registry/default/examples/data-grid-selection-query-demo";
import UrlPagesDemo from "@/registry/default/examples/data-grid-url-pages-demo";
import "@/app/global.css";

// The app-router adapter needs the Next.js router; the testing adapter runs the same URL hooks in memory.
vi.mock("nuqs/adapters/next/app", async () => {
  const { NuqsTestingAdapter } = await import("nuqs/adapters/testing");
  const { createElement } = await import("react");
  return {
    NuqsAdapter: ({ children }: { children: ReactNode }) => createElement(NuqsTestingAdapter, { searchParams: "", children }),
  };
});

const DEMOS: readonly (readonly [string, ReactNode])[] = [
  ["learn-columns", <LearnColumnsDemo key="learn-columns" />],
  ["learn-edit", <LearnEditDemo key="learn-edit" />],
  ["learn-state", <LearnStateDemo key="learn-state" />],
  ["learn-toolbar", <LearnToolbarDemo key="learn-toolbar" />],
  ["learn-style", <LearnStyleDemo key="learn-style" />],
  ["learn-server-rows", <LearnServerRowsDemo key="learn-server-rows" />],
  ["learn-failures", <LearnFailuresDemo key="learn-failures" />],
  ["learn-streaming", <LearnStreamingDemo key="learn-streaming" />],
  ["save-revert", <SaveRevertDemo key="save-revert" />],
  ["push-verdict", <PushVerdictDemo key="push-verdict" />],
  ["broadcast-selection", <BroadcastSelectionDemo key="broadcast-selection" />],
  ["refresh-rows", <RefreshRowsDemo key="refresh-rows" />],
  ["url-pages", <UrlPagesDemo key="url-pages" />],
  ["selection-query", <SelectionQueryDemo key="selection-query" />],
  ["save-query", <SaveQueryDemo key="save-query" />],
  ["cursor-query", <CursorQueryDemo key="cursor-query" />],
];

// The tutorial pins a 200 px Name column, so on the narrow test viewport the other columns scroll past it.
const MAY_OVERFLOW: ReadonlySet<string> = new Set(["learn-columns", "learn-edit", "learn-state", "learn-toolbar", "learn-style"]);

const dataCells = () => document.querySelectorAll('[role="gridcell"][data-column-id]:not([data-skeleton])');

describe("server and learning path demos mount", () => {
  let errors: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    errors = vi.spyOn(console, "error");
  });
  afterEach(() => errors.mockRestore());

  for (const [name, el] of DEMOS) {
    it(`${name} demo renders a grid with rows and no console errors`, async () => {
      await render(el);
      // The query-layer demos start an in-browser PostgreSQL first.
      await expect.poll(() => dataCells().length, { timeout: 20_000 }).toBeGreaterThan(0);
      for (let i = 0; i < 5; i += 1) await new Promise((resolve) => requestAnimationFrame(resolve));
      expect(document.querySelector('[role="grid"]')).not.toBeNull();
      expect(errors).not.toHaveBeenCalled();
      if (MAY_OVERFLOW.has(name)) return;
      for (const grid of document.querySelectorAll<HTMLElement>('[role="grid"]')) expect(grid.scrollWidth).toBeLessThanOrEqual(Math.ceil(grid.getBoundingClientRect().width) + 1);
    });
  }
});

// The first loaded cell of a column.
const cellIn = (columnId: string, root: ParentNode = document) => root.querySelector<HTMLElement>(`[role="gridcell"][data-column-id="${columnId}"]:not([data-skeleton])`);

async function clickCell(cell: HTMLElement, testId: string): Promise<void> {
  cell.dataset["testid"] = testId;
  await userEvent.click(page.getByTestId(testId));
}

function scrollGridsToEnd(): void {
  for (const el of document.querySelectorAll<HTMLElement>("*")) {
    if (el.scrollHeight > el.clientHeight + 50 && getComputedStyle(el).overflowY !== "visible") el.scrollTop = el.scrollHeight;
  }
}

describe("data-grid-save-revert-demo", () => {
  it("refetches the server total after a save and reverts a refused quantity", async () => {
    await render(<SaveRevertDemo />);
    await expect.poll(() => cellIn("qty")?.textContent).toBe("2");
    await clickCell(cellIn("qty")!, "qty");
    await userEvent.keyboard("12");
    await userEvent.keyboard("{Enter}");
    // 12 oak desks at 349 with 10 % off
    await expect.poll(() => cellIn("total")?.textContent, { timeout: 5000 }).toBe("3769.2");
    await clickCell(cellIn("qty")!, "qty-again");
    await userEvent.keyboard("60");
    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByText(/Reverted: Oak desk: only 50 in stock/), { timeout: 5000 }).toBeInTheDocument();
    expect(cellIn("qty")?.textContent).toBe("12");
  });
});

describe("data-grid-broadcast-selection-demo", () => {
  it("sends the selected cell and the peer grid paints it", async () => {
    await render(<BroadcastSelectionDemo />);
    const own = page.getByRole("grid", { name: "Your tasks" }).element();
    await clickCell(cellIn("owner", own)!, "own-cell");
    await expect.element(page.getByText(/"type":"selection"/)).toBeInTheDocument();
    const peer = page.getByRole("grid", { name: "Tasks as a peer sees them" }).element();
    await expect.poll(() => peer.querySelector("[data-grid-presence-overlay]")).not.toBeNull();
  });
});

describe("data-grid-refresh-rows-demo", () => {
  it("shows the imported orders at the top after the refresh", async () => {
    await render(<RefreshRowsDemo />);
    await expect.poll(() => cellIn("id")?.textContent).toBe("ord-0500");
    await userEvent.click(page.getByRole("button", { name: "Import 5 orders" }));
    await expect.element(page.getByText(/505 orders on the server/)).toBeInTheDocument();
    await expect.poll(() => cellIn("id")?.textContent, { timeout: 5000 }).toBe("ord-0505");
  });
});

describe("data-grid-selection-query-demo", () => {
  it("answers the count of a checked row, then of every matching row", async () => {
    await render(<SelectionQueryDemo />);
    await expect.poll(() => dataCells().length, { timeout: 20_000 }).toBeGreaterThan(0);
    const answer = page.getByRole("status", { name: "Route answer" });
    await page.getByRole("checkbox", { name: /row 1/i }).first().click();
    await userEvent.click(page.getByRole("button", { name: "Ask the route" }));
    await expect.element(answer, { timeout: 10_000 }).toMatchTextContent(/"count":1,/);
    await page.getByRole("checkbox", { name: /select all/i }).first().click();
    await userEvent.click(page.getByRole("button", { name: "Ask the route" }));
    await expect.element(answer, { timeout: 10_000 }).toMatchTextContent(/"count":5000,/);
  });
});

describe("data-grid-cursor-query-demo", () => {
  it("loads the next block after the cursor and runs no count", async () => {
    await render(<CursorQueryDemo />);
    await expect.element(page.getByText(/50 rows so far, more available/), { timeout: 20_000 }).toBeInTheDocument();
    scrollGridsToEnd();
    await expect.poll(() => Number(/(\d+) rows so far/.exec(document.body.textContent ?? "")?.[1] ?? 0), { timeout: 10_000 }).toBeGreaterThan(50);
    expect(document.body.textContent).not.toMatch(/count\(/i);
  });
});

describe("data-grid-push-verdict-demo", () => {
  it("lists each skipped patch of the mixed batch with its reason", async () => {
    await render(<PushVerdictDemo />);
    await userEvent.click(page.getByRole("button", { name: "Push a mixed batch" }));
    const status = page.getByRole("status", { name: "Verdict" });
    await expect.element(status).toMatchTextContent(/applied: 1 · skipped: 5/);
    for (const reason of ["unknown-row", "unknown-column", "readOnly", "invalid", "no-op"]) await expect.element(status).toMatchTextContent(reason);
  });
});

describe("data-grid-save-query-demo", () => {
  it("refuses a Model over its maxLength and reverts the cell", async () => {
    const firstModel = () => document.querySelector<HTMLElement>('[role="gridcell"][data-column-id="model"]:not([data-skeleton])');
    await render(<SaveQueryDemo />);
    await expect.poll(() => firstModel()?.textContent ?? "", { timeout: 20_000 }).not.toBe("");
    const before = firstModel()!.textContent;
    firstModel()!.dataset["testid"] = "first-model";
    await userEvent.click(page.getByTestId("first-model"));
    await userEvent.keyboard("A model name far over twenty");
    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByRole("status", { name: "Save answer" }), { timeout: 10_000 }).toMatchTextContent("too-long");
    await expect.poll(() => firstModel()?.textContent).toBe(before);
  });

  it("refuses a fractional Price for the integer column", async () => {
    await render(<SaveQueryDemo />);
    await expect.poll(() => cellIn("price")?.textContent ?? "", { timeout: 20_000 }).not.toBe("");
    await clickCell(cellIn("price")!, "first-price");
    await userEvent.keyboard("1.5");
    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByRole("status", { name: "Save answer" }), { timeout: 10_000 }).toMatchTextContent(/"columnId":"price"/);
  });
});
