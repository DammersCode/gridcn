import { describe, expect, it } from "vitest";
import { bestMs, budget, pairedMedian } from "@/registry/default/blocks/data-grid/test/perf-budget.test-helper";
import { computeViewIndex } from "./compute";
import { COLLAPSED, EXPANDED, expandedTest } from "./group-state";
import { createRowIndexCache } from "./row-index";
import { reflattenTreeView } from "./tree-view-dispatch";
import type { AnyColumnDef } from "./types";
import { treeOps } from "./tree-ops";

const ROW_COUNT = 100_000;
const PARENT_COUNT = 10_000;

type Row = { id: string; parent: string | null; name: string };

const rows: Row[] = Array.from({ length: ROW_COUNT }, (_, i) => ({ id: `r${i}`, parent: i < PARENT_COUNT ? null : `r${i % PARENT_COUNT}`, name: `name ${(i * 7919) % ROW_COUNT}` }));
const columns = [{ id: "name", header: "Name", accessorKey: "name" }] as AnyColumnDef[];
const sorts = [{ columnId: "name", direction: "asc" as const }];
const getRowId = (row: unknown) => (row as Row).id;
const tree = { getParentId: (row: unknown) => (row as Row).parent, getRowId, rowIndexCache: createRowIndexCache(), filterActive: false, warn: () => {} };
const grouping = { groupBy: [], isOpen: expandedTest(EXPANDED), warn: () => {}, tree, treeFeature: treeOps };

describe("the store's tree view at 100k rows, 10k parents", () => {
  // Measured inside each test, so a core switch between collection and the test does not skew the reference.
  const flatMs = () => bestMs(() => computeViewIndex(rows, columns, sorts, []), 3);

  // idle runs measure 1.2-1.4 flat builds and a full compiled run up to 1.7; 2 still catches an algorithmic slowdown
  it("builds the tree index, the sorted siblings, and the open view within 2 same-run flat builds", ({ annotate }) => {
    // A new getParentId each run, so every run builds the tree index again.
    const fresh = () => ({ ...grouping, tree: { ...tree, getParentId: (row: unknown) => (row as Row).parent } });
    const share = pairedMedian(
      () => computeViewIndex(rows, columns, sorts, []),
      () => computeViewIndex(rows, columns, sorts, [], undefined, undefined, null, undefined, fresh()),
      (pairFlatMs, treeMs) => treeMs / budget({ floor: 60, cap: 5000, k: 2, reference: pairFlatMs }),
    );
    annotate(`median tree build ${share.toFixed(2)} of the budget (2 x the flat build of the same round)`);
    expect(share).toBeLessThan(1);
  }, 60_000);

  it("re-flattens a toggle without a new sort (floor 8 ms, same-run reference)", () => {
    const full = computeViewIndex(rows, columns, sorts, [], undefined, undefined, null, undefined, grouping);
    const reference = flatMs();
    const ms = bestMs(() => reflattenTreeView(full, expandedTest({ mode: "expanded", ids: ["r1"] })), 10);
    expect(ms).toBeLessThan(budget({ floor: 8, cap: 40, k: 0.1, reference }));
  });

  it("re-flattens expandAll within the budget (floor 12 ms, same-run reference)", () => {
    const full = computeViewIndex(rows, columns, sorts, [], undefined, undefined, null, undefined, { ...grouping, isOpen: expandedTest(COLLAPSED) });
    const reference = flatMs();
    const ms = bestMs(() => reflattenTreeView(full, expandedTest(EXPANDED)), 10);
    expect(ms).toBeLessThan(budget({ floor: 12, cap: 60, k: 0.15, reference }));
  });
});
