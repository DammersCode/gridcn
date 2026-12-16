import { describe, expect, it } from "vitest";
import { createChipRowMeasure, readChipMetrics } from "./measure-chips";
import "@/app/global.css";

describe("chip measures", () => {
  it("reads a usable canvas font for chips and for the +N, which has tabular digits", () => {
    const root = document.body.appendChild(document.createElement("div"));
    const metrics = readChipMetrics(root);
    root.remove();
    expect(metrics.font).toMatch(/\d(\.\d+)?px /);
    expect(metrics.overflowFont).toMatch(/\d(\.\d+)?px /);
    expect(metrics.gap).toBeGreaterThan(0);
    expect(metrics.chrome).toBeGreaterThan(0);
  });

  const metrics = { font: "12px sans-serif", overflowFont: "12px sans-serif", chrome: 14, gap: 4 };
  const measure = (chips: () => unknown) => createChipRowMeasure({ chips: chips as never }, undefined, metrics)("value");

  it.each([
    ["throws", () => { throw new Error("boom"); }],
    ["returns no labels", () => ({})],
    ["returns a string as labels", () => ({ labels: "abc" })],
    ["returns an empty list", () => ({ labels: [] })],
  ])("measures a value as text when chips %s", (_name, chips) => {
    expect(measure(chips)).toBeNull();
  });

  it("reads a label that is no string as safe text, and ignores an overflow that is no string", () => {
    expect(measure(() => ({ labels: [Object.create(null), 12], overflow: 3 }))).toBeGreaterThan(0);
    expect(measure(() => ({ labels: ["a"], overflow: 3 }))).toBe(measure(() => ({ labels: ["a"] })));
  });
});
