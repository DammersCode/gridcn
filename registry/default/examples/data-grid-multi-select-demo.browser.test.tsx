import { describe, expect, it, vi } from "vitest";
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
