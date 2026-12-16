// @vitest-environment node
import { describe, expect, it } from "vitest";
import { pairedMedian } from "@/registry/default/blocks/data-grid/test/perf-budget.test-helper";

import { parseInstant } from "./operands";

describe("operands", () => {
  it("parses an instant in linear time, a hostile text no slower than a valid one", { timeout: 30_000 }, () => {
    const parseMany = (text: string) => () => {
      for (let i = 0; i < 20_000; i++) parseInstant(text);
    };
    const valid = parseMany("2024-01-01T00:00:00.123Z");
    for (const hostile of [`2024-01-01T00:00:00.${"1".repeat(5_000)}`, `2024-01-01T00:00:${"0".repeat(5_000)}Z`, "2024-01-01T".repeat(500)]) {
      const ratio = pairedMedian(valid, parseMany(hostile), (validMs, hostileMs) => hostileMs / validMs);
      expect(ratio, hostile.slice(0, 30)).toBeLessThan(3);
    }
  });
});
