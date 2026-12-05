import { act, cleanup, render } from "@testing-library/react";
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
});
