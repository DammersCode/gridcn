import { describe, expect, it } from "vitest";

import {
  MAX_URL_LAYOUT_COLUMNS,
  MAX_URL_LAYOUT_PARAM_LENGTH,
  parseLayoutPart } from "./layout-param";
import { bestMs, budget } from "@/registry/default/blocks/data-grid/test/perf-budget.test-helper";

describe("layout param performance", () => {
  it("parses maximum-size params in linear time", () => {
    const widthsRaw = Array.from({ length: MAX_URL_LAYOUT_COLUMNS }, (_, i) => `c${i}:1${String(i % 100).padStart(2, "0")}`).join(",");
    const orderRaw = Array.from({ length: MAX_URL_LAYOUT_COLUMNS }, (_, i) => `c${i}`).join(",");
    const hostile = "%".repeat(MAX_URL_LAYOUT_PARAM_LENGTH);
    const parseAll = () => {
      parseLayoutPart("widths", widthsRaw);
      parseLayoutPart("order", orderRaw);
      parseLayoutPart("hidden", hostile);
    };
    const plain = bestMs(() => {
      let sum = 0;
      for (const part of widthsRaw.split(",")) sum += Number(part.split(":")[1]);
      sum += orderRaw.split(",").length;
      for (let i = 0; i < hostile.length; i++) if (hostile.charCodeAt(i) === 37) sum++;
      return sum;
    }, 50);
    for (let i = 0; i < 20; i++) parseAll();
    const runs = 50;
    const start = performance.now();
    for (let i = 0; i < runs; i++) parseAll();
    const perRun = (performance.now() - start) / runs;
    expect(perRun).toBeLessThan(budget({ floor: 5, cap: 10, k: 20, reference: plain }));
  });
});
