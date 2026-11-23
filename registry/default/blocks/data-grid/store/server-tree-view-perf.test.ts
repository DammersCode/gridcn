import { describe, expect, it } from "vitest";
import type { ServerTreeLayout } from "../group-types";
import { bestMs, budget } from "../test/perf-budget.test-helper";
import { createRowIndexCache } from "./row-index";
import { computeServerTreeView } from "./server-tree-view";

const ROWS = 100_000;

/** 100k roots, as the hook lays them out: every publish hands the core a new layout over the same rows. */
function layout(): ServerTreeLayout {
  return {
    level: new Int32Array(ROWS).fill(1),
    posInSet: Int32Array.from({ length: ROWS }, (_, i) => i + 1),
    setSize: new Int32Array(ROWS).fill(ROWS),
    expandable: new Uint8Array(ROWS),
    expanded: new Uint8Array(ROWS),
    parentViewRow: new Int32Array(ROWS).fill(-1),
    childCount: new Int32Array(ROWS),
    status: new Array(ROWS),
  };
}

describe("server tree view perf", () => {
  it("builds the view of a new layout over 100k rows within a few times an identity array of the same length", () => {
    const data = Array.from({ length: ROWS }, (_, i) => ({ id: `r${i}` }));
    const input = { getRowId: (row: unknown) => (row as { id: string }).id, rowIndexCache: createRowIndexCache(), warn: () => {} };
    const layouts = Array.from({ length: 8 }, layout);
    let next = 0;
    expect(computeServerTreeView(data, { ...input, layout: layouts[next++]! })).toHaveLength(ROWS);
    const reference = bestMs(() => Array.from({ length: ROWS }, (_, row) => row));
    const built = bestMs(() => computeServerTreeView(data, { ...input, layout: layouts[next++]! }));
    expect(built).toBeLessThan(budget({ floor: 30, cap: 300, k: 10, reference }));
  });
});
