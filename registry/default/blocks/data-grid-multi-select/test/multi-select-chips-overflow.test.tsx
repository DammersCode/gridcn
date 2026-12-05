import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { MultiSelectChips } from "../multi-select-chips";

afterEach(cleanup);

const options = { choices: ["a", "b", "c"].map((value) => ({ value, label: value.toUpperCase() })), maxChips: 1 };

function mountInCell() {
  const view = render(
    <div role="gridcell" tabIndex={0}>
      <MultiSelectChips value={["a", "b", "c"]} options={options} />
    </div>,
  );
  return { ...view, cell: view.getByRole("gridcell") };
}

const tooltip = () => document.body.querySelector('[data-slot="tooltip-content"]');

describe("MultiSelectChips hidden chips", () => {
  it("lists the hidden chips in a tooltip while the cell has focus, like a focus-triggered AG Grid tooltip", () => {
    const { cell } = mountInCell();
    expect(tooltip()).toBeNull();
    act(() => cell.focus());
    expect(tooltip()?.textContent).toContain("B, C");
    act(() => cell.blur());
    expect(tooltip()).toBeNull();
  });

  it("opens the tooltip when the chips mount in a cell that already has focus", () => {
    const { cell, rerender } = mountInCell();
    act(() => cell.focus());
    rerender(<div role="gridcell" tabIndex={0} />);
    expect(tooltip()).toBeNull();
    rerender(
      <div role="gridcell" tabIndex={0}>
        <MultiSelectChips value={["a", "b", "c"]} options={options} />
      </div>,
    );
    expect(tooltip()?.textContent).toContain("B, C");
  });

  it("keeps data-slot chip-overflow on the +N text inside the tooltip trigger", () => {
    const { cell } = mountInCell();
    act(() => cell.focus());
    expect(cell.querySelector('[data-slot="chip-overflow"]')?.textContent).toBe("+2");
  });

  it("closes the tooltip on Escape until the cell takes focus again, and drops the title while it shows", async () => {
    const { cell } = mountInCell();
    act(() => cell.focus());
    expect(cell.querySelector('[data-slot="chip-overflow"]')?.hasAttribute("title")).toBe(false);
    expect(tooltip()).not.toBeNull();
    fireEvent.keyDown(cell, { key: "Escape" });
    await act(async () => {});
    expect(tooltip()).toBeNull();
    act(() => cell.blur());
    act(() => cell.focus());
    expect(tooltip()?.textContent).toContain("B, C");
  });
});
