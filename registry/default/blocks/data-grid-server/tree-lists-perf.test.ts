import { describe, expect, it, vi } from "vitest";
import { createGroupStore, landGroups, landRows, layoutView, listFor } from "./group-lists";
import type { ServerGroupRow } from "./read-groups-answer";
import { checkTreeShift, layoutTreeView, treeListFor } from "./tree-lists";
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

  it("checks a landed block against 10k loaded roots without indexing them", () => {
    const store = treeStore();
    const top = listFor(store, [], null);
    const landed = top.entries.slice(0, BLOCK);
    const writes = vi.spyOn(Map.prototype, "set");
    const checked = checkTreeShift(store, top, 0, landed);
    const count = writes.mock.calls.length;
    writes.mockRestore();
    expect(checked).toBe("ok");
    expect(count).toBeLessThan(2 * BLOCK);
  });

  it("lays out a 255-deep chain of lists that each claim 10,000,000 rows in the time of a chain that claims 1", () => {
    const chain = (total: number) => {
      const store = createGroupStore<Row>([], BLOCK, false, { idOf: (row) => row.id, isOpen: () => true });
      landRows(store, listFor(store, [], null), 0, [{ id: "n0", kids: 1 }], total, 1, () => false);
      for (let level = 0; level < 255; level++) landRows(store, treeListFor(store, `n${level}`), 0, [{ id: `n${level + 1}`, kids: 1 }], total, 1, () => false);
      return store;
    };
    const options = (cap: number) => ({ isOpen: () => true, statusOf: () => undefined, hasChildren: (row: Row) => row.kids, openAll: false, cap, warn: () => {} });
    const hostile = chain(10_000_000);
    const plain = chain(1);
    expect(layoutTreeView(hostile, options(300)).data).toHaveLength(300);
    const reference = bestMs(() => layoutTreeView(plain, options(300)));
    const laid = bestMs(() => layoutTreeView(hostile, options(300)), 3);
    expect(laid).toBeLessThan(budget({ floor: 5, cap: 50, k: 4, reference }));
  });
});
