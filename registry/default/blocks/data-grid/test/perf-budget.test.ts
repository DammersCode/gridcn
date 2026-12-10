import { describe, expect, it, vi } from "vitest";
import { IS_CI, budget, ciFactor, fastestRatio } from "./perf-budget.test-helper";

describe("perf budget", () => {
  it("detects CI only for the string true", () => {
    expect(IS_CI).toBe(process.env["CI"] === "true");
  });

  it("scales only on CI", () => {
    expect(ciFactor(3, true)).toBe(3);
    expect(ciFactor(3, false)).toBe(1);
  });

  it("holds the floor while the reference is fast", () => {
    expect(budget({ floor: 50, cap: 200, k: 3, reference: 5, ci: false })).toBe(50);
  });

  it("follows k times the reference between floor and cap", () => {
    expect(budget({ floor: 50, cap: 200, k: 3, reference: 40, ci: false })).toBe(120);
  });

  it("stops at the cap when the reference is slow", () => {
    expect(budget({ floor: 50, cap: 200, k: 3, reference: 1_000, ci: false })).toBe(200);
  });

  it("widens floor and cap on CI and leaves the reference term as measured", () => {
    expect(budget({ floor: 50, cap: 200, k: 3, reference: 5, ci: true })).toBe(100);
    expect(budget({ floor: 50, cap: 200, k: 3, reference: 120, ci: true })).toBe(360);
    expect(budget({ floor: 50, cap: 200, k: 3, reference: 1_000, ci: true })).toBe(400);
    expect(budget({ floor: 50, cap: 200, ci: true, ciFactor: 3 })).toBe(150);
  });

  it("times more rounds only while the ratio of the fastest runs is over the bound", () => {
    let clock = 0;
    const now = vi.spyOn(performance, "now").mockImplementation(() => clock);
    const run = (durations: number[]) => () => void (clock += durations.shift() ?? 1);
    try {
      // warmup 50/10, then a loaded 30/10, then idle 12/10 brings the ratio of the fastest runs to 1.2
      const loaded = { subject: run([50, 30, 30, 12, 12]), reference: run([10, 10, 10, 10, 10]) };
      expect(fastestRatio(loaded.subject, loaded.reference, 1.5, { minRounds: 2 })).toEqual({ ratio: 1.2, subjectMs: 12, referenceMs: 10 });
      const regressed = { subject: run(Array(9).fill(30)), reference: run(Array(9).fill(10)) };
      let rounds = 0;
      expect(fastestRatio(() => (rounds++, regressed.subject()), regressed.reference, 1.5, { maxRounds: 8 }).ratio).toBe(3);
      expect(rounds).toBe(9);
    } finally {
      now.mockRestore();
    }
  });
});
