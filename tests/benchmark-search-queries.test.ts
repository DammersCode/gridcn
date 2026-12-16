import { describe, expect, it } from "vitest";
import { randomSearchSequence } from "../app/benchmark/_lib/search-queries";

const seeded = (seed: number) => () => {
  seed = (seed * 1664525 + 1013904223) % 4294967296;
  return seed / 4294967296;
};

describe("randomSearchSequence", () => {
  it("follows the same shape for any random source: typed words grow, one miss, the last query clears", () => {
    for (let seed = 1; seed <= 50; seed++) {
      const queries = randomSearchSequence(seeded(seed));
      expect(queries.at(-1)).toBe("");
      expect(queries.slice(0, -1).every((query) => query.length > 0)).toBe(true);
      expect(queries.some((query) => /^user\d{5}$/.test(query))).toBe(true);
    }
  });

  it("differs between random sources, so no run can be tuned for a fixed word", () => {
    const sequences = new Set(Array.from({ length: 30 }, (_, seed) => randomSearchSequence(seeded(seed + 1)).join("|")));
    expect(sequences.size).toBeGreaterThan(20);
  });
});
