import { describe, expect, it } from "vitest";
import { bestMs, budget } from "@/registry/default/blocks/data-grid/test/perf-budget.test-helper";
import { computeViewIndex } from "./compute";
import { COLLAPSED, EXPANDED } from "./group-state";
import { createRowIndexCache } from "./row-index";
import { reflattenTreeView } from "./tree-view-dispatch";
import type { AnyColumnDef } from "./types";

const ROW_COUNT = 100_000;
const PARENT_COUNT = 10_000;

type Row = { id: string; parent: string | null; name: string };

const rows: Row[] = Array.from({ length: ROW_COUNT }, (_, i) => ({ id: `r${i}`, parent: i < PARENT_COUNT ? null : `r${i % PARENT_COUNT}`, name: `name ${(i * 7919) % ROW_COUNT}` }));
const columns = [{ id: "name", header: "Name", accessorKey: "name" }] as AnyColumnDef[];
const sorts = [{ columnId: "name", direction: "asc" as const }];
const getRowId = (row: unknown) => (row as Row).id;
const tree = { getParentId: (row: unknown) => (row as Row).parent, getRowId, rowIndexCache: createRowIndexCache(), filterActive: false, warn: () => {} };
const grouping = { groupBy: [], expanded: EXPANDED, tree };

describe("the store's tree view at 100k rows, 10k parents", () => {
  const flatMs = bestMs(() => computeViewIndex(rows, columns, sorts, []), 3);

  it("builds the tree index, the sorted siblings, and the open view within 1.3 same-run flat builds", ({ annotate }) => {
    // A new getParentId each run, so every run builds the tree index again.
    const fresh = () => ({ ...grouping, tree: { ...tree, getParentId: (row: unknown) => (row as Row).parent } });
    const treeMs = bestMs(() => computeViewIndex(rows, columns, sorts, [], undefined, undefined, null, undefined, fresh()), 3);
    const limit = budget({ floor: 60, cap: 5000, k: 1.3, reference: flatMs });
    annotate(`tree ${treeMs.toFixed(1)} ms, flat ${flatMs.toFixed(1)} ms, budget ${limit.toFixed(0)} ms`);
    expect(treeMs).toBeLessThan(limit);
  }, 60_000);

  it("re-flattens a toggle without a new sort (floor 8 ms, same-run reference)", () => {
    const full = computeViewIndex(rows, columns, sorts, [], undefined, undefined, null, undefined, grouping);
    const ms = bestMs(() => reflattenTreeView(full, { mode: "expanded", ids: ["r1"] }), 10);
    expect(ms).toBeLessThan(budget({ floor: 8, cap: 40, k: 0.1, reference: flatMs }));
  });

  it("re-flattens expandAll within the budget (floor 12 ms, same-run reference)", () => {
    const full = computeViewIndex(rows, columns, sorts, [], undefined, undefined, null, undefined, { ...grouping, expanded: COLLAPSED });
    const ms = bestMs(() => reflattenTreeView(full, EXPANDED), 10);
    expect(ms).toBeLessThan(budget({ floor: 12, cap: 60, k: 0.15, reference: flatMs }));
  });
});
