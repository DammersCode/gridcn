import { page, userEvent } from "vitest/browser";
import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { GRID_ATTR } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import DataGridTreeSearchDemo from "./data-grid-tree-search-demo";
import "@/app/global.css";

function roadmapCells(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>('[role="gridcell"]')].filter((cell) => cell.textContent === "roadmap.md");
}

function inView(cell: HTMLElement): boolean {
  const box = cell.getBoundingClientRect();
  const area = cell.closest('[role="treegrid"]')!.getBoundingClientRect();
  return box.top >= area.top && box.bottom <= area.bottom;
}

describe("data-grid-tree-search-demo", () => {
  it("counts the roadmap files under closed folders, opens a folder on Next, highlights the hit, and wraps on Previous", async () => {
    await render(<DataGridTreeSearchDemo />);
    await expect.element(page.getByRole("treegrid")).toBeInTheDocument();
    await page.getByRole("textbox", { name: "Search grid" }).fill("roadmap");
    await expect.element(page.getByText("1/2")).toBeInTheDocument();
    expect(roadmapCells()).toEqual([]);

    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByText("2/2")).toBeInTheDocument();
    await expect.poll(() => roadmapCells().length).toBe(1);
    const second = roadmapCells()[0]!;
    expect(second.hasAttribute(GRID_ATTR.searchMatch)).toBe(true);
    await expect.poll(() => inView(roadmapCells()[0]!)).toBe(true);

    await page.getByRole("button", { name: "Previous match" }).click();
    await expect.element(page.getByText("1/2")).toBeInTheDocument();
    await expect.poll(() => roadmapCells().some((cell) => cell.hasAttribute(GRID_ATTR.searchMatch) && inView(cell))).toBe(true);

    await page.getByRole("button", { name: "Previous match" }).click();
    await expect.element(page.getByText("2/2")).toBeInTheDocument();
    await expect.poll(() => roadmapCells().some((cell) => cell.hasAttribute(GRID_ATTR.searchMatch) && inView(cell))).toBe(true);
  });
});
