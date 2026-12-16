import { describe, expect, it } from "vitest";
import { numberCellType } from "@/registry/default/blocks/data-grid/data-grid";
import { numberFormatDemoColumns } from "./data-grid-number-format-demo";

const optionsOf = (id: string) => (numberFormatDemoColumns.find((column) => column.id === id) as { options?: Parameters<typeof numberCellType.fromText>[1] }).options;
const display = (value: number, id: string) => numberCellType.toDisplayText!(value, optionsOf(id)).replace(/ /g, " ");

describe("number format demo", () => {
  it("shows the plain number, the pinned de-DE euro price, and the percent", () => {
    expect(display(1250, "stock")).toBe("1250");
    expect(display(1234.56, "price")).toBe("1.234,56 €");
    expect(display(0.07, "discount")).toBe("7%");
  });

  it("reads a pasted euro price and percent text without a float step", () => {
    expect(numberCellType.fromText("1.234,56 €", optionsOf("price"))).toBe(1234.56);
    expect(numberCellType.fromText("7%", optionsOf("discount"))).toBe(0.07);
    expect(numberCellType.fromText("0.15", optionsOf("discount"))).toBe(0.15);
  });

  it("edits the discount in percentage points and copies the stored units", () => {
    expect((optionsOf("discount") as { editAsPercent?: boolean }).editAsPercent).toBe(true);
    expect(numberCellType.toText(0.15, optionsOf("discount"))).toBe("0.15");
  });
});
