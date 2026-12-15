import { describe, expect, it } from "vitest";
import { bestMs, budget, pairedMedian } from "@/registry/default/blocks/data-grid/test/perf-budget.test-helper";
import { buildTreeIndex } from "../store/tree-index";
import type { FilterSpec } from "../types";
import { buildViewIndex, type CellAccessor } from "./build-view-index";
import { buildTreeSiblings, flattenTree } from "./build-tree-view";
import { expandedTest } from "../store/group-state";

const ROW_COUNT = 100_000;
const PARENT_COUNT = 10_000;

type Row = { id: string; parent: string | null; name: string };

const rows: Row[] = Array.from({ length: ROW_COUNT }, (_, i) => ({
  id: `r${i}`,
  parent: i < PARENT_COUNT ? null : `r${i % PARENT_COUNT}`,
  name: `name ${(i * 7919) % ROW_COUNT}`,
}));

const accessor: CellAccessor = { getText: (index, columnId) => rows[index]![columnId as keyof Row] ?? "" };
const idToIndex = new Map(rows.map((r, i) => [r.id, i]));
const tree = buildTreeIndex(rows, { idToIndex, getParentId: (row) => row.parent, warnOnce: () => {} });
const sorts = [{ columnId: "name", direction: "asc" as const }];
const rowId = (i: number) => rows[i]!.id;

describe("tree view at 100k rows, 10k parents", () => {
  // Measured inside each test, so a core switch between collection and the test does not skew the reference.
  const flatMs = () => bestMs(() => buildViewIndex(ROW_COUNT, accessor, { sorts, filters: [] }), 3);
  const siblings = buildTreeSiblings(rows, accessor, tree, { sorts, filters: [] });

  it("builds within 1.25 x 1.3 same-run flat builds", ({ annotate }) => {
    const share = pairedMedian(
      () => buildViewIndex(ROW_COUNT, accessor, { sorts, filters: [] }),
      () => flattenTree(buildTreeSiblings(rows, accessor, tree, { sorts, filters: [] }), expandedTest({ mode: "expanded", ids: [] }), rowId),
      (pairFlatMs, treeMs) => treeMs / budget({ floor: 50, cap: 4000, k: 1.3, reference: pairFlatMs }),
    );
    annotate(`median tree build ${share.toFixed(2)} of the budget (1.3 x the flat build of the same round)`);
    // Under coverage, idle and next to 16 busy processes: 0.71-0.88 (1.04 in the Linux container), and a tree build timed twice 1.45-1.79.
    expect(share).toBeLessThan(1.25);
  }, 60_000);

  it("filters to one leaf and sorts within 3 same-run flat filter and sort builds (floor 25 ms)", ({ annotate }) => {
    const filters: FilterSpec[] = [{ columnId: "name", operator: "equals", value: "name 5000" }];
    let lastRound = "";
    const share = pairedMedian(
      () => buildViewIndex(ROW_COUNT, accessor, { sorts, filters }),
      () => flattenTree(buildTreeSiblings(rows, accessor, tree, { sorts, filters }), expandedTest({ mode: "expanded", ids: [] }), rowId),
      (pairFlatMs, treeMs) => {
        lastRound = `tree ${treeMs.toFixed(1)} ms, flat ${pairFlatMs.toFixed(1)} ms`;
        return treeMs / budget({ floor: 25, cap: 4000, k: 3, reference: pairFlatMs });
      },
    );
    annotate(`median ${share.toFixed(2)} of the budget; last round ${lastRound}`);
    expect(share).toBeLessThan(1);
  }, 60_000);

  it("toggles one parent within the budget (floor 8 ms, same-run reference)", () => {
    const toggled = { mode: "collapsed" as const, ids: ["r1"] };
    const reference = flatMs();
    const ms = bestMs(() => flattenTree(siblings, expandedTest(toggled), rowId), 10);
    expect(ms).toBeLessThan(budget({ floor: 8, cap: 40, k: 0.1, reference }));
  });

  it("expands all within the budget (floor 12 ms, same-run reference)", () => {
    const reference = flatMs();
    const ms = bestMs(() => flattenTree(siblings, expandedTest({ mode: "expanded", ids: [] }), rowId), 10);
    expect(ms).toBeLessThan(budget({ floor: 12, cap: 60, k: 0.15, reference }));
  });
});
