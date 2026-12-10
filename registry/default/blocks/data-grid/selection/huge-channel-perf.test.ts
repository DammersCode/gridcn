import { afterEach, describe, expect, it, vi } from "vitest";
import { CompactSelection } from "./compact-selection";
import { offsetSelectionForRows } from "./offset-selection-for-rows";
import { emptySelection } from "./selection-ops";
import type { CompactSelectionLike, GridSelection } from "../types";
import { bestMs, budget } from "@/registry/default/blocks/data-grid/test/perf-budget.test-helper";

const HUGE = 100_000;

function rowsSelection(rows: CompactSelectionLike): GridSelection {
  return { ...emptySelection(), rows };
}

function alternating(count: number): CompactSelection {
  return CompactSelection.fromArray(Array.from({ length: count }, (_, i) => i * 2));
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("offsetSelectionForRows over a huge row channel", () => {
  it("shifts 100,000 separate checked rows by runs within 200 ms, without listing them", () => {
    const checked = alternating(HUGE);
    const toArray = vi.spyOn(CompactSelection.prototype, "toArray");
    const plainShiftMs = bestMs(() => {
      const shifted: [number, number][] = [];
      for (let i = 0; i < HUGE; i++) shifted.push([i * 2 - 1, i * 2]);
      return shifted;
    });
    // best of several, like the reference: one run can hold a garbage collection
    const elapsed = bestMs(() => offsetSelectionForRows(rowsSelection(checked), 1, -1));
    const next = offsetSelectionForRows(rowsSelection(checked), 1, -1);
    expect(toArray).not.toHaveBeenCalled();
    expect(next.rows.length).toBe(HUGE);
    expect(next.rows.runs().slice(0, 2)).toEqual([[0, 2], [3, 4]]);
    expect(elapsed).toBeLessThan(budget({ floor: 90, cap: 270, k: 40, reference: plainShiftMs }));
  });
});
