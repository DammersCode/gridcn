import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { resolveSelectChoices, selectCellType } from "./select";
import type { CellRenderProps, GridCellTypes } from "../types";

afterEach(cleanup);

const options: GridCellTypes["select"]["options"] = {
  choices: ["plain", { value: "open", label: "Open", color: "var(--chart-1)" }, { value: "done", label: "Done" }],
};

function renderCell(value: string | null) {
  const props = { value, options } as CellRenderProps<unknown, string | null, GridCellTypes["select"]["options"]>;
  return render(<selectCellType.Cell {...props} />).container;
}

describe("select choice colours", () => {
  it("renders a choice with a colour as a tinted chip with the label as text", () => {
    const chip = renderCell("open").querySelector<HTMLElement>('[data-slot="choice-chip"]');
    expect(chip?.textContent).toBe("Open");
    expect(chip?.style.getPropertyValue("--choice-color")).toBe("var(--chart-1)");
  });

  it("renders a choice without a colour, a string choice, and an unknown value as plain text", () => {
    for (const [value, text] of [["done", "Done"], ["plain", "plain"], ["gone", "gone"]] as const) {
      const container = renderCell(value);
      expect(container.querySelector('[data-slot="choice-chip"]')).toBeNull();
      expect(container.textContent).toBe(text);
      cleanup();
    }
  });

  it("resolveSelectChoices keeps the colour of an object choice", () => {
    const resolved = resolveSelectChoices(options.choices);
    expect(resolved.map((choice) => choice.color)).toEqual([undefined, "var(--chart-1)", undefined]);
  });

  it("copies, searches, and pastes the label, whatever the colour", () => {
    expect(selectCellType.toText("open", options)).toBe("Open");
    expect(selectCellType.toSearchText?.("open", options)).toBe("Open");
    expect(selectCellType.fromText("open", options)).toBe("open");
  });
});
