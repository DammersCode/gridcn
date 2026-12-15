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

  it("times a fixed number of rounds after the warmup and keeps the fastest run of each side", () => {
    let clock = 0;
    const now = vi.spyOn(performance, "now").mockImplementation(() => clock);
    const run = (durations: number[]) => () => void (clock += durations.shift() ?? 1);
    try {
      // warmup 50/10 is dropped; the ratio is 1.2 after the first round, and the rounds still run to the fastest 9/10
      let rounds = 0;
      const subject = run([50, 12, 30, 9, 30]);
      const reference = run([10, 10, 10, 10, 10]);
      expect(fastestRatio(() => (rounds++, subject()), reference, { rounds: 4 })).toEqual({ ratio: 0.9, subjectMs: 9, referenceMs: 10 });
      expect(rounds).toBe(5);
    } finally {
      now.mockRestore();
    }
  });
});
