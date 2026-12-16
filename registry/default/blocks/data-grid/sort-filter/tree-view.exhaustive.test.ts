import { vi, describe, expect, it } from "vitest";
import { buildTreeIndex } from "../store/tree-index";
import { buildTreeSiblings, flattenTree } from "./build-tree-view";

// enumerating every case takes seconds under coverage in a full run
vi.setConfig({ testTimeout: 60_000 });

const ROWS = 4;
const range = (n: number) => Array.from({ length: n }, (_, i) => i);
const subsets = (n: number) => range(1 << n).map((mask) => range(n).filter((i) => (mask & (1 << i)) !== 0));

function tuples<T>(items: readonly T[], length: number): T[][] {
  return length === 0 ? [[]] : tuples(items, length - 1).flatMap((head) => items.map((item) => [...head, item]));
}

const accessor = { getText: () => "" };
const idOf = (row: number) => `r${row}`;

/** The tree of `parents` (a row index, or -1) through the index, the sibling lists, and the flatten. */
function treeOf(parents: readonly number[]) {
  const rows = parents.map((parent, row) => ({ id: idOf(row), parentId: parent === -1 ? null : idOf(parent) }));
  const tree = buildTreeIndex(rows, { idToIndex: new Map(rows.map((row, index) => [row.id, index])), getParentId: (row) => row.parentId, warnOnce: () => {} });
  const siblings = buildTreeSiblings(rows, accessor, tree, { sorts: [], filters: [] });
  return { tree, flatten: (open: readonly number[]) => flattenTree(siblings, (id) => open.some((row) => idOf(row) === id), idOf) };
}

const onCycle = (parents: readonly number[], row: number) => {
  let node = parents[row] ?? -1;
  for (let step = 0; step < parents.length && node !== -1; step++) {
    if (node === row) return true;
    node = parents[node] ?? -1;
  }
  return false;
};

describe(`tree view (every parent choice for ${ROWS} rows, self-parents and cycles included, every set of open rows)`, () => {
  const allParents = tuples([-1, ...range(ROWS)], ROWS);

  it("turns exactly the rows on a cycle into roots and keeps every other parent", () => {
    for (const parents of allParents) {
      const { tree } = treeOf(parents);
      expect([...tree.parentIndex], `${parents}`).toEqual(parents.map((parent, row) => (onCycle(parents, row) ? -1 : parent)));
    }
  });

  it("shows a row exactly when every ancestor is open, once, after its parent, in data order among its siblings", () => {
    let views = 0;
    for (const parents of allParents) {
      const { tree, flatten } = treeOf(parents);
      const parentOf = (row: number) => tree.parentIndex[row] ?? -1;
      const childrenOf = (parent: number) => range(ROWS).filter((row) => parentOf(row) === parent);
      for (const open of subsets(ROWS)) {
        const expected: { row: number; level: number; parent: number }[] = [];
        const walk = (parent: number, level: number) => {
          for (const row of childrenOf(parent)) {
            expected.push({ row, level, parent });
            if (open.includes(row)) walk(row, level + 1);
          }
        };
        walk(-1, 1);
        const view = flatten(open);
        const label = `parents ${parents}, open ${open}`;
        expect(view.viewIndex, label).toEqual(expected.map((entry) => entry.row));
        expect([...view.level], label).toEqual(expected.map((entry) => entry.level));
        expect([...view.parentViewRow].map((viewRow) => (viewRow === -1 ? -1 : view.viewIndex[viewRow])), label).toEqual(expected.map((entry) => entry.parent));
        view.viewIndex.forEach((row, viewRow) => {
          const siblings = childrenOf(parentOf(row));
          if ((view.parentViewRow[viewRow] ?? -1) >= viewRow) throw new Error(`${label}: row ${row} sits before its parent`);
          expect(view.posInSet[viewRow], label).toBe(siblings.indexOf(row) + 1);
          expect(view.setSize[viewRow], label).toBe(siblings.length);
          expect(view.expandable[viewRow], label).toBe(childrenOf(row).length > 0 ? 1 : 0);
          expect(view.expanded[viewRow], label).toBe(childrenOf(row).length > 0 && open.includes(row) ? 1 : 0);
        });
        views++;
      }
      expect([...flatten(range(ROWS)).viewIndex].sort()).toEqual(range(ROWS));
    }
    expect(views).toBe(5 ** ROWS * 2 ** ROWS);
  });
});
