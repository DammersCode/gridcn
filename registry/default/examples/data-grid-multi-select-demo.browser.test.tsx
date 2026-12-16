import { describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { render } from "vitest-browser-react";
import DataGridMultiSelectDemo from "./data-grid-multi-select-demo";
import "@/app/global.css";

describe("multi-select demo", () => {
  it("renders the label chips and counts the labels that do not fit on the third row without console errors", async () => {
    const errors = vi.spyOn(console, "error");
    await render(<DataGridMultiSelectDemo />);
    const cells = () => [...document.querySelectorAll<HTMLElement>('[role="gridcell"][data-column-id="labels"]')];
    await expect.poll(() => cells().length).toBe(4);
    expect([...cells()[0]!.querySelectorAll('[data-slot="choice-chip"]')].map((chip) => chip.textContent)).toEqual(["Bug", "UI"]);
    await expect.poll(() => cells()[2]!.querySelector('[data-slot="chip-overflow"]')?.textContent).toMatch(/^\+\d$/);
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });
});

describe("multi-select demo creates a label", () => {
  it("adds a typed label to the app's choices, keeps it through the columns change, and saves it", async () => {
    await render(<DataGridMultiSelectDemo />);
    const cell = () => document.querySelectorAll<HTMLElement>('[role="gridcell"][data-column-id="labels"]')[3]!;
    await expect.poll(() => cell()).toBeDefined();
    await userEvent.dblClick(cell());
    await userEvent.keyboard("Security");
    await userEvent.keyboard("{End}{Enter}");
    const option = () => [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((el) => el.textContent === "Security");
    await expect.poll(() => option()?.getAttribute("aria-selected")).toBe("true");
    await userEvent.keyboard("{Tab}");
    await expect.poll(() => [...cell().querySelectorAll('[data-slot="choice-chip"]')].map((chip) => chip.textContent)).toEqual(["Security"]);
  });
});
