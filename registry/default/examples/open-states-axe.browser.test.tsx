import { afterEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-react";
import type { ReactNode } from "react";
import axe from "axe-core";
import "@/app/global.css";
import { DataGridProvider, type AnyColumnDef, type ColumnDef } from "@/registry/default/blocks/data-grid/data-grid";
import { DataGridFilterValueInput } from "@/registry/default/blocks/data-grid-toolbar/filter-value-input";
import ContextMenuDemo from "./data-grid-context-menu-demo";
import HeaderFilterDemo from "./data-grid-header-filter-demo";
import SortListDemo from "./data-grid-sort-list-demo";

vi.mock("nuqs/adapters/next/app", async () => {
  const { NuqsTestingAdapter } = await import("nuqs/adapters/testing");
  const { createElement } = await import("react");
  return { NuqsAdapter: ({ children }: { children: ReactNode }) => createElement(NuqsTestingAdapter, { searchParams: "", children }) };
});

// Base UI's focus guards are its own focus-trap internals, not grid markup.
const UPSTREAM_INTERNALS = [["[data-base-ui-focus-guard]"]];

// The shadcn menus portal to <body>, outside every landmark: an upstream trait, exempt from `region` only.
const isUpstreamMenuRegion = (rule: string, target: readonly unknown[]) => rule === "region" && document.querySelector(String(target[0]))?.closest('[role="menu"]') != null;

/** Every axe rule on the page, as `rule target` lines; a popup mid fade-in fails contrast, so time-based animations finish first. */
async function violations(): Promise<string[]> {
  await Promise.allSettled(document.getAnimations().filter((animation) => animation.timeline === document.timeline).map((animation) => animation.finished));
  const result = await axe.run({ include: [["body"]], exclude: UPSTREAM_INTERNALS });
  return result.violations.flatMap((v) => v.nodes.filter((n) => !isUpstreamMenuRegion(v.id, n.target)).map((n) => `${v.id} ${n.target.join(" ")}`));
}

const cellReady = () => expect.poll(() => document.querySelector('[role="gridcell"]'), { timeout: 6000 }).not.toBeNull();

async function openWithKeyboard(trigger: HTMLElement | SVGElement, popupRole: string) {
  trigger.focus();
  await userEvent.keyboard("{Enter}");
  await expect.poll(() => document.querySelector(`[role="${popupRole}"]`)).not.toBeNull();
}

afterEach(() => document.documentElement.classList.remove("dark"));

describe.each(["light", "dark"] as const)("axe on open grid popups, %s theme", (theme) => {
  const setTheme = () => document.documentElement.classList.toggle("dark", theme === "dark");

  it("the first column's header menu marks Move start disabled", async () => {
    setTheme();
    await render(<main><ContextMenuDemo /></main>);
    await cellReady();
    await openWithKeyboard(document.querySelector<HTMLElement>("[data-grid-header-menu-trigger]")!, "menu");
    const moveStart = [...document.querySelectorAll('[role="menuitem"]')].find((item) => item.textContent?.includes("Move start"));
    expect(moveStart?.getAttribute("aria-disabled")).toBe("true");
    expect(await violations()).toEqual([]);
  });

  it("the Sorts popover with two sorts", async () => {
    setTheme();
    await render(<main><SortListDemo /></main>);
    await cellReady();
    await openWithKeyboard(page.getByRole("button", { name: "Sorts" }).element(), "dialog");
    await userEvent.click(page.getByRole("button", { name: "Add sort" }));
    expect(await violations()).toEqual([]);
  });

  it("a header filter's value list", async () => {
    setTheme();
    await render(<main><HeaderFilterDemo /></main>);
    await cellReady();
    await openWithKeyboard(document.querySelector<HTMLElement>("[data-grid-header-filter-trigger]")!, "listbox");
    expect(await violations()).toEqual([]);
    // axe cannot see the drawn check box behind aria-hidden, so its checked fill is compared with the primary color
    document.querySelector<HTMLElement>('[role="option"]')!.click();
    const box = () => document.querySelector<HTMLElement>('[role="option"][aria-selected="true"] > [aria-hidden="true"]');
    await expect.poll(box).not.toBeNull();
    const primary = document.body.appendChild(Object.assign(document.createElement("span"), { className: "bg-primary" }));
    expect(getComputedStyle(box()!).backgroundColor).toBe(getComputedStyle(primary).backgroundColor);
    primary.remove();
  });

  it("the filter menu's value list for is any of", async () => {
    setTheme();
    const city: ColumnDef<{ id: string; city: string }, unknown> = { id: "city", header: "City", accessorKey: "city", type: "text" };
    await render(
      <main>
        <DataGridProvider data={[{ id: "1", city: "Berlin" }, { id: "2", city: "Bonn" }]} columns={[city]} getRowId={(r) => r.id}>
          <DataGridFilterValueInput column={city as AnyColumnDef} operator="isAnyOf" value={["Berlin"]} onValueChange={() => {}} />
        </DataGridProvider>
      </main>,
    );
    await openWithKeyboard(document.querySelector<HTMLElement>("main button")!, "dialog");
    expect(await violations()).toEqual([]);
  });
});
