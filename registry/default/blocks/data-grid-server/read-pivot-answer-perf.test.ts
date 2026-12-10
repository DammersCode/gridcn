import { describe, expect, it } from "vitest";
import { MAX_PIVOT_DESCRIPTORS, readPivotAnswer } from "./read-pivot-answer";
import { budget, plainLoopMs } from "@/registry/default/blocks/data-grid/test/perf-budget.test-helper";

const GROUPS = 200;
const COLUMNS = 200;
const options = { columnId: "year", values: [{ columnId: "amount", reducer: "sum" }] } as const;
const noWarn = () => undefined;

/** Fastest of at least `iterations` runs, and of more, up to 40, only while load keeps it at or over `budgetMs`. */
function fastest(fn: () => void, budgetMs: number, iterations = 5, warmup = 2): number {
  for (let i = 0; i < warmup; i++) fn();
  let best = Infinity;
  for (let i = 0; i < 40 && (i < iterations || best >= budgetMs); i++) {
    const start = performance.now();
    fn();
    best = Math.min(best, performance.now() - start);
  }
  return best;
}

describe("readPivotAnswer perf", () => {
  it("reads and maps a wide pivot answer within the calibrated budget", () => {
    const pivotColumns = Array.from({ length: COLUMNS }, (_, i) => ({ path: [2000 + i], valueIndex: 0 }));
    const groups = Array.from({ length: GROUPS }, (_, g) => ({ pivotCells: Array.from({ length: COLUMNS }, (_, c) => (c % 7 === 0 ? null : g * c)) }));
    const answer = { groups, pivotColumns };
    const held = readPivotAnswer(answer, GROUPS, options, noWarn).columns;
    // Idle baseline 0.85 ms.
    const limit = budget({ floor: 3, cap: 9, reference: plainLoopMs() });
    expect(fastest(() => readPivotAnswer(answer, GROUPS, { ...options, held }, noWarn), limit)).toBeLessThan(limit);
  });

  it("rejects an oversized descriptor list before reading any of it", () => {
    const answer = { groups: [], pivotColumns: Array.from({ length: MAX_PIVOT_DESCRIPTORS + 1 }, (_, i) => ({ path: [i], valueIndex: 0 })) };
    expect(() => readPivotAnswer(answer, 0, options, noWarn)).toThrow(TypeError);
    const limit = budget({ floor: 0.1, cap: 0.3, k: 0.05, reference: plainLoopMs() });
    const time = fastest(() => {
      try {
        readPivotAnswer(answer, 0, options, noWarn);
      } catch {
        // The rejection is the measured path.
      }
    }, limit);
    // Idle baseline 0.0024 ms; reading all 5,001 descriptors first takes 1.7 ms.
    expect(time).toBeLessThan(limit);
  });
});
