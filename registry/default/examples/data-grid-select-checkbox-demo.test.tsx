import { describe, expect, it } from "vitest";
import { checkboxCellType, selectCellType } from "@/registry/default/blocks/data-grid/data-grid";
import { selectCheckboxDemoColumns } from "./data-grid-select-checkbox-demo";

type SelectOptions = Parameters<typeof selectCellType.fromText>[1];
const status = selectCheckboxDemoColumns.find((column) => column.id === "status") as { options: NonNullable<SelectOptions> };

describe("select and checkbox demo", () => {
  it("shows only a text, a select, and a checkbox column", () => {
    expect(selectCheckboxDemoColumns.map((column) => (column as { type?: string }).type ?? "text")).toEqual(["text", "select", "checkbox"]);
  });

  it("tints every Status choice and reads a pasted label in any letter case", () => {
    expect(status.options.choices!.every((choice) => typeof choice === "object" && choice.color?.startsWith("var(--chart-"))).toBe(true);
    expect(selectCellType.fromText("in review", status.options)).toBe("review");
    expect(selectCellType.toText("review", status.options)).toBe("In review");
  });

  it("copies and pastes the Done checkbox as true and false", () => {
    expect(checkboxCellType.toText(true, undefined)).toBe("true");
    expect(checkboxCellType.fromText("yes", undefined)).toBe(true);
  });
});
