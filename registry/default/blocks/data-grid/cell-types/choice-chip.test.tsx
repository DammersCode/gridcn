import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ChoiceChip } from "./choice-chip";

describe("ChoiceChip", () => {
  it("tints a coloured chip through --choice-color and keeps the label as text", () => {
    const { container } = render(<ChoiceChip label="Open" color="var(--chart-1)" className="opacity-50" />);
    const chip = container.querySelector<HTMLElement>('[data-slot="choice-chip"]')!;
    expect(chip.textContent).toBe("Open");
    expect(chip.style.getPropertyValue("--choice-color")).toBe("var(--chart-1)");
    expect(chip.className).toContain("var(--choice-color)_16%");
    expect(chip.className).toContain("opacity-50");
  });

  it("paints a chip without colour with bg-muted", () => {
    const { container } = render(<ChoiceChip label="Open" />);
    const chip = container.querySelector<HTMLElement>('[data-slot="choice-chip"]')!;
    expect(chip.getAttribute("style")).toBeNull();
    expect(chip.className).toContain("bg-muted");
  });
});
