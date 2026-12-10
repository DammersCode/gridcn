import { describe, expect, it } from "vitest";
import { multiSelectCellType } from "../multi-select-cell-type";
import { resolveMultiSelectLabels } from "../multi-select-model";
import { resolveCommentsLabels } from "@/registry/default/blocks/data-grid-comments/labels";
import type { AnyCellType, AnyColumnDef } from "@/registry/default/blocks/data-grid/store";
import { computeAutosizeWidths, type AutosizeState } from "@/registry/default/blocks/data-grid/columns/autosize-columns";
import { buildDefaultLabels } from "@/registry/default/blocks/data-grid/label-defaults";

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

  it("autosize reserves the +N text of the grid labels in the grid locale", () => {
    // jsdom has no canvas: every character measures 7 px
    HTMLCanvasElement.prototype.getContext = (() => ({ font: "", measureText: (text: string) => ({ width: text.length * 7 }) })) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    const column: AnyColumnDef = { id: "tags", header: "T", accessorKey: "tags", type: "multiSelect", options: { choices, maxChips: 1 } };
    const data = [{ tags: ["a", "b", "c"] }];
    const labels = buildDefaultLabels("en-US");
    const cellTypes: Record<string, AnyCellType> = { multiSelect: multiSelectCellType };
    const state: AutosizeState = { columns: [column], visibleColumns: [column], hiddenColumns: [], columnWidths: {}, viewIndex: [0], data, cellTypes, sortState: [], enableColumnResize: true, hasHeaderMenu: false, hasHeaderFilter: false, locale: "en-US" };
    const fonts = { cellFont: "x", headerFont: "x", chip: () => ({ font: "x", overflowFont: "x", chrome: 0, gap: 0 }) };
    const widthOf = (moreCount: (count: number) => string) => computeAutosizeWidths({ ...state, labels: { ...labels, multiSelect: { ...labels.multiSelect, moreCount } } }, fonts, null)["tags"];
    // the chip "a" (7 px) and "+2 weitere" (70 px), plus 20 px of padding and buffer
    expect(widthOf((count) => `+${count} weitere`)).toBe(97);
  });

  it("a malformed locale falls back to en-US instead of throwing", () => {
    expect(multiSelectCellType.toDisplayText!(["a", "b"], { choices, locale: "de_DE" })).toBe("a, b");
    expect(resolveMultiSelectLabels({ locale: "de_DE", labels: {} }, undefined).moreCount(1234)).toBe("+1,234");
    expect(resolveCommentsLabels({ locale: "de_DE" }).counter(1234, 5000)).toBe("1,234 / 5,000");
  });
});
