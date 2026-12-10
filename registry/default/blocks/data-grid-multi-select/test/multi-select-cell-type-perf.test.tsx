import { cleanup } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { pairedMedian } from "@/registry/default/blocks/data-grid/test/perf-budget.test-helper";
import { multiSelectCellType } from "../multi-select-cell-type";
import type { MultiSelectOptions, MultiSelectValue } from "../multi-select-model";

const options: MultiSelectOptions = {
  choices: ["Bug", { value: "ui", label: "UI", color: "var(--chart-2)" }, { value: "quote", label: 'Say "hi", now' }, { value: "pad", label: " padded " }, { value: "docs", label: "Docs" }],
};
const type = multiSelectCellType;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("multiSelect equality, sort, and filter", () => {
  it("sorts 100k rows within 80x a plain rank sort of their first entries", { timeout: 30_000 }, () => {
    const pool: MultiSelectValue[] = [["Bug"], ["Bug", "ui"], ["docs", "pad"], ["ui"], [], ["quote", "docs"], ["legacy"]];
    const values = Array.from({ length: 100_000 }, (_, i) => pool[(i * 7919) % pool.length]!);
    const rank = new Map(["Bug", "ui", "quote", "pad", "docs"].map((value, i) => [value, i]));
    const firsts = values.map((list) => rank.get(list[0] ?? "") ?? rank.size);
    const ratio = pairedMedian(
      () => firsts.map((_, i) => i).sort((a, b) => firsts[a]! - firsts[b]!),
      () => values.map((_, i) => i).sort((a, b) => type.compare!(values[a]!, values[b]!, options)),
      (plainMs, multiMs) => multiMs / plainMs,
      3,
    );
    // Measured 20 to 29, 29 to 47 under coverage and load; a choice index rebuilt per compare measured 110 to 146.
    expect(ratio).toBeLessThan(80);
  });
});
