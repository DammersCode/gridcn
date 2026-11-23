import { describe, expect, it } from "vitest";
import { createGroupStore, landGroups, landRows, layoutView, listFor } from "./group-lists";
import type { ServerGroupRow } from "./read-groups-answer";
import { layoutTreeView, treeListFor } from "./tree-lists";
import { bestMs, budget } from "@/registry/default/blocks/data-grid/test/perf-budget.test-helper";

/** A 100k-root tree under the default held-row budget: 10k roots loaded, 100 of them open with 50 loaded children each. */
const ROOTS = 100_000;
const BLOCK = 100;
const LOADED_ROOTS = 10_000;
const OPEN = 100;
const CHILDREN = 50;

type Row = { id: string; kids: number };

function treeStore() {
  const store = createGroupStore<Row>([], BLOCK, false, { idOf: (row) => row.id, isOpen: () => true });
  const top = listFor(store, [], null);
  for (let block = 0; block * BLOCK < LOADED_ROOTS; block++) {
    const rows = Array.from({ length: BLOCK }, (_, i): Row => ({ id: `r${block * BLOCK + i}`, kids: (block * BLOCK + i) % 2 === 0 ? CHILDREN : 0 }));
    landRows(store, top, block, rows, ROOTS, 1, () => false);
  }
  for (let open = 0; open < OPEN; open++) {
    const rows = Array.from({ length: CHILDREN }, (_, i): Row => ({ id: `r${open * 2}.c${i}`, kids: 0 }));
    landRows(store, treeListFor(store, `r${open * 2}`), 0, rows, CHILDREN, 1, () => false);
  }
  return store;
}

/** The same-run reference: the group layout of as many view rows, 1,000 groups with 100 rows each, all open. */
function groupStore() {
  const store = createGroupStore<string>(["region"], BLOCK);
  const top = listFor(store, [], null);
  const groups = Array.from({ length: 1_000 }, (_, i): ServerGroupRow => ({ key: `g${i}`, childCount: 100, totalRowCount: 100 }));
  for (let block = 0; block * BLOCK < groups.length; block++) landGroups(store, top, block, groups.slice(block * BLOCK, (block + 1) * BLOCK), groups.length, 1);
  return store;
}

const openIds = new Set(Array.from({ length: OPEN }, (_, i) => `r${i * 2}`));

describe("server tree layout perf", () => {
  it("lays out a 100k-root tree within a few times the group layout of as many view rows", () => {
    const tree = treeStore();
    const options = { isOpen: (id: string) => openIds.has(id), statusOf: () => undefined, hasChildren: (row: Row) => row.kids, openAll: false, warn: () => {} };
    expect(layoutTreeView(tree, options).data).toHaveLength(ROOTS + OPEN * CHILDREN);
    const groups = groupStore();
    const reference = bestMs(() => layoutView(groups, () => true, () => undefined));
    const laid = bestMs(() => layoutTreeView(tree, options));
    expect(laid).toBeLessThan(budget({ floor: 60, cap: 600, k: 6, reference }));
  });
});
