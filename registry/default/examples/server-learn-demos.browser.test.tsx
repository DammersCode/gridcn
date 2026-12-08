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
    });
  }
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
});
