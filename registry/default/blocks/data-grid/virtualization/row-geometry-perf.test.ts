import { describe, expect, it } from "vitest";
import { bestMs, budget } from "@/registry/default/blocks/data-grid/test/perf-budget.test-helper";
import { uniformGeometry, variableGeometry } from "./row-geometry";

const ROW_COUNT = 100_000;
const ROW_HEIGHT = 36;
const SAMPLES = 1000;
const heights = Float32Array.from({ length: ROW_COUNT }, (_, i) => 36 + (i % 3) * 36);
const heightOf = (i: number) => heights[i];

/** Same-run reference with the build's mix: one read and one add per row. */
function plainPrefixMs(): number {
  return bestMs(() => {
    const prefix = new Float64Array(ROW_COUNT + 1);
    for (let i = 0; i < ROW_COUNT; i++) prefix[i + 1] = prefix[i]! + heights[i]!;
    return prefix;
  }, 10);
}

describe("row geometry at 100k rows", () => {
  const referenceMs = plainPrefixMs();

  it("builds the prefix within the budget (floor 3 ms, same-run reference)", ({ annotate }) => {
    const ms = bestMs(() => variableGeometry(ROW_COUNT, heightOf, ROW_HEIGHT), 10);
    const limit = budget({ floor: 3, cap: 30, k: 4, reference: referenceMs });
    annotate(`build ${ms.toFixed(2)} ms, plain prefix ${referenceMs.toFixed(2)} ms, budget ${limit.toFixed(1)} ms`);
    expect(ms).toBeLessThan(limit);
  });

  it("answers 1000 sampled indexAt calls within the budget", () => {
    const g = variableGeometry(ROW_COUNT, heightOf, ROW_HEIGHT);
    let sink = 0;
    const ms = bestMs(() => {
      for (let i = 0; i < SAMPLES; i++) sink += g.indexAt((i * 7919 * 13) % g.total);
    }, 10);
    expect(sink).toBeGreaterThan(0);
    expect(ms).toBeLessThan(budget({ floor: 1, cap: 10, k: 0.5, reference: referenceMs }));
  });

  it("keeps the uniform path at the cost of the plain arithmetic", ({ annotate }) => {
    const g = uniformGeometry(ROW_COUNT, ROW_HEIGHT);
    const total = ROW_COUNT * ROW_HEIGHT;
    let sink = 0;
    const run = (indexAt: (y: number) => number) => () => {
      for (let i = 0; i < SAMPLES * 2000; i++) sink += indexAt((i * 7919) % total);
    };
    const arithmetic = run((y) => Math.max(0, Math.min(ROW_COUNT - 1, Math.floor(y / ROW_HEIGHT))));
    const uniform = run(g.indexAt);
    arithmetic();
    uniform();
    const arithmeticMs = bestMs(arithmetic, 5);
    const uniformMs = bestMs(uniform, 5);
    const limit = budget({ floor: 1, cap: 200, k: 1.5, reference: arithmeticMs });
    annotate(`uniform ${uniformMs.toFixed(2)} ms, arithmetic ${arithmeticMs.toFixed(2)} ms, budget ${limit.toFixed(1)} ms`);
    expect(sink).toBeGreaterThan(0);
    expect(uniformMs).toBeLessThan(limit);
  });
});
