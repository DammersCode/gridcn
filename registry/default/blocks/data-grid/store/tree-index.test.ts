import { describe, expect, it, vi } from "vitest";
import { buildTreeIndex, type TreeIndex } from "./tree-index";

const childrenOf = (tree: TreeIndex, index: number): Int32Array => tree.childList.subarray(tree.childStart[index], tree.childStart[index + 1]);

type Row = { id: string; parent?: string | null };

function idMap(rows: readonly (Row | undefined)[]) {
  const map = new Map<string, number>();
  rows.forEach((row, i) => {
    if (row && !map.has(row.id)) map.set(row.id, i);
  });
  return map;
}

function build(rows: (Row | undefined)[], warnOnce = vi.fn()) {
  const index = buildTreeIndex(rows, { idToIndex: idMap(rows), getParentId: (r) => r.parent, warnOnce });
  return { index, warnOnce };
}

const kids = (index: ReturnType<typeof build>["index"], i: number) => Array.from(childrenOf(index, i));

describe("buildTreeIndex", () => {
  it("treats null, undefined, and empty parent ids as roots", () => {
    const { index, warnOnce } = build([{ id: "a", parent: null }, { id: "b" }, { id: "c", parent: "" }]);
    expect(Array.from(index.roots)).toEqual([0, 1, 2]);
    expect(Array.from(index.depth)).toEqual([0, 0, 0]);
    expect(warnOnce).not.toHaveBeenCalled();
  });

  it("lists children in data order and computes depth", () => {
    const { index, warnOnce } = build([
      { id: "c1", parent: "p" },
      { id: "p" },
      { id: "c2", parent: "p" },
      { id: "g", parent: "c2" },
    ]);
    expect(Array.from(index.roots)).toEqual([1]);
    expect(kids(index, 1)).toEqual([0, 2]);
    expect(kids(index, 2)).toEqual([3]);
    expect(Array.from(index.parentIndex)).toEqual([1, -1, 1, 2]);
    expect(Array.from(index.depth)).toEqual([1, 0, 1, 2]);
    expect(warnOnce).not.toHaveBeenCalled();
  });

  it("makes an orphan a root without a warning", () => {
    const { index, warnOnce } = build([{ id: "a", parent: "missing" }, { id: "b", parent: "a" }]);
    expect(Array.from(index.roots)).toEqual([0]);
    expect(kids(index, 0)).toEqual([1]);
    expect(warnOnce).not.toHaveBeenCalled();
  });

  it("makes a self-parent a root and warns", () => {
    const { index, warnOnce } = build([{ id: "a", parent: "a" }]);
    expect(Array.from(index.roots)).toEqual([0]);
    expect(warnOnce).toHaveBeenCalledTimes(1);
  });

  it("names the first row of a misuse in the warning", () => {
    const { warnOnce } = build([{ id: "a" }, { id: "row-7", parent: "row-7" }]);
    expect(warnOnce.mock.calls[0]![1]).toContain("for the row with id row-7");
  });

  it("makes every row of a 2-cycle a root, keeps its children attached, and warns", () => {
    const { index, warnOnce } = build([
      { id: "a", parent: "b" },
      { id: "b", parent: "a" },
      { id: "k", parent: "a" },
    ]);
    expect(Array.from(index.roots)).toEqual([0, 1]);
    expect(kids(index, 0)).toEqual([2]);
    expect(Array.from(index.depth)).toEqual([0, 0, 1]);
    expect(warnOnce).toHaveBeenCalledTimes(1);
  });

  it("makes every row of a 3-cycle a root, keeps its children attached, and warns", () => {
    const { index, warnOnce } = build([
      { id: "k", parent: "c" },
      { id: "a", parent: "b" },
      { id: "b", parent: "c" },
      { id: "c", parent: "a" },
    ]);
    expect(Array.from(index.roots)).toEqual([1, 2, 3]);
    expect(kids(index, 3)).toEqual([0]);
    expect(Array.from(index.depth)).toEqual([1, 0, 0, 0]);
    expect(warnOnce).toHaveBeenCalledTimes(1);
  });

  it("warns once for a self-parent and a cycle in the same build", () => {
    const { warnOnce } = build([{ id: "s", parent: "s" }, { id: "a", parent: "b" }, { id: "b", parent: "a" }]);
    expect(warnOnce).toHaveBeenCalledTimes(1);
    expect(warnOnce.mock.calls[0]?.[1]).toContain("Return the id of another row, and keep the parent chain free of cycles.");
  });

  it("makes an unloaded row a root and does not read its parent", () => {
    const getParentId = vi.fn((row: Row) => row.parent);
    const rows: (Row | undefined)[] = [{ id: "a" }, undefined, { id: "b", parent: "a" }];
    const index = buildTreeIndex(rows, { idToIndex: idMap(rows), getParentId, warnOnce: vi.fn() });
    expect(Array.from(index.roots)).toEqual([0, 1]);
    expect(Array.from(childrenOf(index, 0))).toEqual([2]);
    expect(getParentId).toHaveBeenCalledTimes(2);
  });

  it("makes a row whose parent is unloaded a root", () => {
    const rows: (Row | undefined)[] = [undefined, { id: "k", parent: "hole" }];
    const index = buildTreeIndex(rows, { idToIndex: new Map([["hole", 0], ["k", 1]]), getParentId: (r) => r.parent, warnOnce: vi.fn() });
    expect(Array.from(index.roots)).toEqual([0, 1]);
  });

  it("lets the first row win a duplicate id", () => {
    const { index } = build([{ id: "d" }, { id: "d" }, { id: "k", parent: "d" }]);
    expect(index.parentIndex[2]).toBe(0);
    expect(kids(index, 1)).toEqual([]);
  });

  it("names the first duplicate id in the warning", () => {
    const rows: Row[] = [{ id: "a" }, { id: "dup" }, { id: "dup" }];
    const warnOnce = vi.fn();
    buildTreeIndex(rows, { idToIndex: idMap(rows), getParentId: (r) => r.parent, getRowId: (r) => r.id, warnOnce });
    expect(warnOnce.mock.calls[0]![1]).toContain("the id dup and maybe others");
  });

  it("walks a 100,000-deep chain without overflowing the stack", () => {
    const n = 100_000;
    const rows: Row[] = Array.from({ length: n }, (_, i) => ({ id: String(i), parent: i === 0 ? null : String(i - 1) }));
    const { index } = build(rows);
    expect(Array.from(index.roots)).toEqual([0]);
    expect(index.depth[n - 1]).toBe(n - 1);
  });

  it("walks a 100,000-row cycle without overflowing the stack", () => {
    const n = 100_000;
    const rows: Row[] = Array.from({ length: n }, (_, i) => ({ id: String(i), parent: String((i + 1) % n) }));
    const { index } = build(rows);
    expect(index.roots.length).toBe(n);
  });
});
