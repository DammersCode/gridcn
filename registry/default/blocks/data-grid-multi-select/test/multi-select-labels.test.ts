import { describe, expect, it } from "vitest";
import { resolveMultiSelectLabels } from "../multi-select-model";

describe("resolveMultiSelectLabels", () => {
  const grid = { locale: "ar-EG", labels: { multiSelect: { search: "بحث" } } };

  it("takes the grid labels over the defaults and the column labels over the grid labels", () => {
    expect(resolveMultiSelectLabels(grid, undefined).search).toBe("بحث");
    expect(resolveMultiSelectLabels(grid, { search: "Find" }).search).toBe("Find");
    expect(resolveMultiSelectLabels(grid, undefined).noResults).toBe("No results");
  });

  it("reads the checked count in the grid locale", () => {
    expect(resolveMultiSelectLabels(grid, undefined).selectedCount(12)).toBe("١٢ selected");
  });
});
