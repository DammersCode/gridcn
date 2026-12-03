import { describe, expect, it } from "vitest";
import { multiSelectCellType } from "../multi-select-cell-type";
import { resolveMultiSelectLabels } from "../multi-select-model";
import { resolveCommentsLabels } from "@/registry/default/blocks/data-grid-comments/labels";

const choices = ["a", "b", "c"];

describe("numbers and list separators read in the locale", () => {
  it("joins display labels with the separator of the column locale", () => {
    expect(multiSelectCellType.toDisplayText!(["a", "b"], { choices })).toBe("a, b");
    expect(multiSelectCellType.toDisplayText!(["a", "b", "c"], { choices, locale: "ja-JP" })).toBe("a b c");
    expect(multiSelectCellType.toDisplayText!(["a", "b", "c"], { choices, locale: "de-DE" })).toBe("a, b und c");
  });

  it("formats the counts of the multi-select and comments labels", () => {
    expect(resolveMultiSelectLabels({ locale: "de-DE", labels: {} }, undefined).moreCount(1234)).toBe("+1.234");
    const comments = resolveCommentsLabels({ locale: "de-DE" });
    expect(comments.counter(1234, 5000)).toBe("1.234 / 5.000");
    expect(comments.announceCount(1234, "")).toBe("1.234 comments.");
    expect(resolveCommentsLabels(undefined).counter(1234, 5000)).toBe("1,234 / 5,000");
  });

  it("a malformed locale falls back to en-US instead of throwing", () => {
    expect(multiSelectCellType.toDisplayText!(["a", "b"], { choices, locale: "de_DE" })).toBe("a, b");
    expect(resolveMultiSelectLabels({ locale: "de_DE", labels: {} }, undefined).moreCount(1234)).toBe("+1,234");
    expect(resolveCommentsLabels({ locale: "de_DE" }).counter(1234, 5000)).toBe("1,234 / 5,000");
  });
});
