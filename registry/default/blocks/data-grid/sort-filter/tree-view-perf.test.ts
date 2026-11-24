import { describe, expect, it } from "vitest";
import { bestMs, budget, pairedMedian } from "@/registry/default/blocks/data-grid/test/perf-budget.test-helper";
import { buildTreeIndex } from "../store/tree-index";
import type { FilterSpec } from "../types";
import { buildViewIndex, type CellAccessor } from "./build-view-index";
import { buildTreeSiblings, flattenTree } from "./build-tree-view";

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
  const flatMs = bestMs(() => buildViewIndex(ROW_COUNT, accessor, { sorts, filters: [] }), 3);
  const siblings = buildTreeSiblings(rows, accessor, tree, { sorts, filters: [] });

  it("builds within 1.3 same-run flat builds", ({ annotate }) => {
    const treeMs = bestMs(() => flattenTree(buildTreeSiblings(rows, accessor, tree, { sorts, filters: [] }), { mode: "expanded", ids: [] }, rowId), 3);
    const limit = budget({ floor: 50, cap: 4000, k: 1.3, reference: flatMs });
    annotate(`tree ${treeMs.toFixed(1)} ms, flat ${flatMs.toFixed(1)} ms, budget ${limit.toFixed(0)} ms`);
    expect(treeMs).toBeLessThan(limit);
  }, 60_000);

  it("filters to one leaf and sorts within 3 same-run flat filter and sort builds (floor 25 ms)", ({ annotate }) => {
    const filters: FilterSpec[] = [{ columnId: "name", operator: "equals", value: "name 5000" }];
    let last = { treeMs: 0, flatMs: 0 };
    const ratio = pairedMedian(
      () => buildViewIndex(ROW_COUNT, accessor, { sorts, filters }),
      () => flattenTree(buildTreeSiblings(rows, accessor, tree, { sorts, filters }), { mode: "expanded", ids: [] }, rowId),
      (flatMs, treeMs) => {
        last = { treeMs, flatMs };
        return treeMs / budget({ floor: 25, cap: 4000, k: 3, reference: flatMs });
      },
    );
    annotate(`last round: tree ${last.treeMs.toFixed(1)} ms, flat ${last.flatMs.toFixed(1)} ms; median share of the budget ${ratio.toFixed(2)}`);
    expect(ratio).toBeLessThan(1);
  }, 60_000);

  it("toggles one parent within the budget (floor 8 ms, same-run reference)", () => {
    const toggled = { mode: "collapsed" as const, ids: ["r1"] };
    const ms = bestMs(() => flattenTree(siblings, toggled, rowId), 10);
    expect(ms).toBeLessThan(budget({ floor: 8, cap: 40, k: 0.1, reference: flatMs }));
  });

  it("expands all within the budget (floor 12 ms, same-run reference)", () => {
    const ms = bestMs(() => flattenTree(siblings, { mode: "expanded", ids: [] }, rowId), 10);
    expect(ms).toBeLessThan(budget({ floor: 12, cap: 60, k: 0.15, reference: flatMs }));
  });
});
