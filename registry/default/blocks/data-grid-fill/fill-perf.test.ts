import { describe, expect, it } from "vitest";
import { detectSeries } from "./fill";
import { bestMs, budget } from "@/registry/default/blocks/data-grid/test/perf-budget.test-helper";

describe("detectSeries", () => {
  it("detects a prefix series on a 20k-char value in linear time", () => {
    // attack input: a long digit run, a non-digit, then a trailing digit — quadratic for a capture regex, under a ms for a linear scan
    const prefix = "1".repeat(20_000);
    const start = performance.now();
    const series = detectSeries([prefix + "a1", prefix + "a2"]);
    const elapsed = performance.now() - start;
    expect(series).not.toBeNull();
    expect(series!.extrapolate(2)).toBe(prefix + "a3");
    const plainScanMs = bestMs(() => {
      let sum = 0;
      for (let i = 0; i < prefix.length; i++) sum += prefix.charCodeAt(i);
      return sum;
    });
    expect(elapsed).toBeLessThan(budget({ floor: 20, cap: 100, k: 400, reference: plainScanMs }));
  });
});
