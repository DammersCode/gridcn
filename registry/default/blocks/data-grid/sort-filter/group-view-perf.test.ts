import { describe, expect, it } from "vitest";
import { buildGroupTree, flattenGroupTree } from "./build-group-view";
import { buildViewIndex, type CellAccessor } from "./build-view-index";
import { ciFactor, pairedMedian } from "@/registry/default/blocks/data-grid/test/perf-budget.test-helper";
import { expandedTest } from "../store/group-state";

/** The group build at 100k rows: 2 levels, 1,000 inner groups, 3 aggregates. Ceilings guard the order of magnitude, not machine jitter. */

const ROW_COUNT = 100_000;
const CI_FACTOR = ciFactor(2);

type Row = { score: number; age: number; units: number; g1: string; g2: string };

const rows: Row[] = Array.from({ length: ROW_COUNT }, (_, i) => ({ score: (i * 7919) % 100, age: 18 + (i % 50), units: i % 997, g1: `a${i % 40}`, g2: `b${Math.trunc(i / 40) % 25}` }));

const accessor: CellAccessor = {
  getText: (rowIndex, columnId) => String(rows[rowIndex]![columnId as keyof Row]),
  getValue: (rowIndex, columnId) => rows[rowIndex]![columnId as keyof Row],
};

const aggregates = [
  { columnId: "score", reducer: "sum" },
  { columnId: "age", reducer: "avg" },
  { columnId: "units", reducer: "max" },
] as const;

function fastest(fn: () => void, iterations = 7, warmup = 2): number {
  for (let i = 0; i < warmup; i++) fn();
  let best = Infinity;
  for (let i = 0; i < iterations; i++) {
    const start = performance.now();
    fn();
    best = Math.min(best, performance.now() - start);
  }
  return best;
}

describe("group view perf (100k rows, 2 levels, 1,000 groups, 3 aggregates)", () => {
  const leaves = buildViewIndex(ROW_COUNT, accessor, { sorts: [], filters: [] });
  const input = { leaves, accessor, groupBy: ["g1", "g2"], aggregates, rowAt: (i: number) => rows[i] };
  const tree = buildGroupTree(input)!;
  const flatBuild = () => buildViewIndex(ROW_COUNT, accessor, { sorts: [], filters: [] });

  it("builds the buckets and the aggregates within a few times the flat build", () => {
    const flat = fastest(flatBuild);
    const grouped = fastest(() => buildGroupTree(input));
    expect(grouped).toBeLessThan(Math.max(150, flat * 12) * CI_FACTOR);
  });

  // Idle: a 100-toggle batch 0.2 ms, expand all 0.9 ms, the 100k-row flat build 0.9 ms.
  it("toggles one group by flattening the kept buckets, a fraction of a flat build", () => {
    const first = tree.roots[0]!.node.id;
    const toggles = () => {
      for (let i = 0; i < 100; i++) flattenGroupTree(tree, expandedTest({ mode: "collapsed", ids: [first] }));
    };
    const ratio = pairedMedian(flatBuild, toggles, (flatMs, togglesMs) => togglesMs / 100 / flatMs, 7);
    // Idle runs measured 0.002; a walk of every leaf per toggle measured 1.
    expect(ratio, "toggle / flat build").toBeLessThan(0.2);
  });

  it("expands every group within a few flat builds", () => {
    const ratio = pairedMedian(flatBuild, () => flattenGroupTree(tree, expandedTest({ mode: "expanded", ids: [] })), (flatMs, expandMs) => expandMs / flatMs, 7);
    // Idle runs measured 1.2; a group lookup by scan per leaf measured 14.
    expect(ratio, "expand all / flat build").toBeLessThan(5);
  });

  it("builds 1,000 inner groups under 40 outer groups", () => {
    expect(tree.roots).toHaveLength(40);
    expect(tree.roots.reduce((n, root) => n + root.groups!.length, 0)).toBe(1000);
  });
});
