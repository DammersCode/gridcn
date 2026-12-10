import { describe, expect, it } from "vitest";

import { planBlockMove } from "./plan-row-moves";
import { bestMs, budget } from "@/registry/default/blocks/data-grid/test/perf-budget.test-helper";

describe("planBlockMove", () => {
  it("plans 1,000 rows of 100,000 inside the budget", () => {
    const rows = Array.from({ length: 1000 }, (_, i) => i * 50);
    const start = performance.now();
    const plan = planBlockMove(100_000, rows, 40_000)!;
    const ms = performance.now() - start;
    expect(plan.sources).toHaveLength(1000);
    const plainMs = bestMs(() => {
      const moved = new Int32Array(100_000);
      for (let i = 0; i < moved.length; i++) moved[i] = i;
      return moved;
    });
    expect(ms).toBeLessThan(budget({ floor: 8, cap: 20, k: 20, reference: plainMs }));
  });
});
