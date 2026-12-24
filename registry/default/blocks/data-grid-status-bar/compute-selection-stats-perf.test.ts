import { describe, expect, it } from "vitest";
import { fastestRatio } from "@/registry/default/blocks/data-grid/test/perf-budget.test-helper";
import type { GridRect } from "@/registry/default/blocks/data-grid/data-grid";
import { computeSelectionStats } from "./compute-selection-stats";

const COLUMNS = 20;
const stats = (rects: readonly GridRect[]) =>
  computeSelectionStats({ rects, rowCount: 50_000, colCount: COLUMNS, valueAt: (y, x) => (y * 7 + x) % 1000, isEmptyAt: () => false, columnIdAt: (x) => `c${x}` });

describe("computeSelectionStats perf", () => {
  it.each<[string, GridRect[]]>([
    ["5,000 scattered checked rows", Array.from({ length: 5_000 }, (_, i) => ({ x: 0, y: i * 3, width: COLUMNS, height: 1 }))],
    ["two ranges side by side", [{ x: 0, y: 0, width: 10, height: 5_000 }, { x: 10, y: 100, width: 10, height: 5_000 }]],
  ])("walks %s in under 3 times one range of as many cells", (_, rects) => {
    const one = [{ x: 0, y: 0, width: COLUMNS, height: 5_000 }];
    expect(stats(rects).cells).toBe(stats(one).cells);
    const { ratio } = fastestRatio(() => stats(rects), () => stats(one), { warmup: 3, rounds: 9 });
    expect(ratio).toBeLessThan(3);
  });
});
