// @vitest-environment node
import { describe, expect, it } from "vitest";
import { fastestRatio, pairedMedian } from "@/registry/default/blocks/data-grid/test/perf-budget.test-helper";

import { defineColumnMap, mapOf } from "./column-map";
import { parseInstant } from "./operands";
import { serializeRow, serializeValue } from "./serialize-row";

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

describe("serializeRow", () => {
  it("writes 1,000 rows of 20 columns in less time than it takes to define their properties", () => {
    const ids = Array.from({ length: 20 }, (_, i) => `column${i}`);
    const { visible } = mapOf(defineColumnMap(Object.fromEntries(ids.map((id, i) => [id, i === 0 ? ({ type: "number", numeric: "int4", primaryKey: true } as const) : ({ type: "checkbox" } as const)]))));
    const rows = Array.from({ length: 1_000 }, (_, r) => Object.fromEntries(ids.map((id, i) => [id, i === 0 ? r : r % 2 === 0])));
    expect(serializeRow(rows[1]!, visible)).toEqual(rows[1]);
    const { ratio } = fastestRatio(
      () => rows.map((row) => serializeRow(row, visible)),
      () =>
        rows.map((row) => {
          const out: Record<string, unknown> = {};
          for (const column of visible) Object.defineProperty(out, column.id, { value: serializeValue(row[column.id], column), enumerable: true, writable: true, configurable: true });
          return out;
        }),
      { warmup: 5, rounds: 15 },
    );
    expect(ratio).toBeLessThan(0.7);
  });
});
