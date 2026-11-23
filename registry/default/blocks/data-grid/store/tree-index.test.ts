import { describe, expect, it, vi } from "vitest";
import { buildTreeIndex } from "./tree-index";

type Row = { id: string; parent?: string | null };

function build(rows: Row[], warnOnce = vi.fn()) {
  const index = buildTreeIndex(rows, { getRowId: (r) => r.id, getParentId: (r) => r.parent, warnOnce });
  return { index, warnOnce };
}

describe("buildTreeIndex", () => {
  it("treats null, undefined, and empty parent ids as roots", () => {
    const { index, warnOnce } = build([{ id: "a", parent: null }, { id: "b" }, { id: "c", parent: "" }]);
    expect(index.roots).toEqual([0, 1, 2]);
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
    expect(index.roots).toEqual([1]);
    expect(index.children[1]).toEqual([0, 2]);
    expect(Array.from(index.parentIndex)).toEqual([1, -1, 1, 2]);
    expect(Array.from(index.depth)).toEqual([1, 0, 1, 2]);
    expect(warnOnce).not.toHaveBeenCalled();
  });

  it("makes an orphan a root and warns", () => {
    const { index, warnOnce } = build([{ id: "a", parent: "missing" }]);
    expect(index.roots).toEqual([0]);
    expect(warnOnce).toHaveBeenCalledTimes(1);
  });

  it("makes a self-parent a root and warns", () => {
    const { index, warnOnce } = build([{ id: "a", parent: "a" }]);
    expect(index.roots).toEqual([0]);
    expect(warnOnce).toHaveBeenCalledTimes(1);
  });

  it("makes every row of a 2-cycle a root and keeps its children attached", () => {
    const { index, warnOnce } = build([
      { id: "a", parent: "b" },
      { id: "b", parent: "a" },
      { id: "k", parent: "a" },
    ]);
    expect(index.roots).toEqual([0, 1]);
    expect(index.children[0]).toEqual([2]);
    expect(Array.from(index.depth)).toEqual([0, 0, 1]);
    expect(warnOnce).toHaveBeenCalledTimes(1);
  });

  it("makes every row of a 3-cycle a root and keeps its children attached", () => {
    const { index } = build([
      { id: "k", parent: "c" },
      { id: "a", parent: "b" },
      { id: "b", parent: "c" },
      { id: "c", parent: "a" },
    ]);
    expect(index.roots).toEqual([1, 2, 3]);
    expect(index.children[3]).toEqual([0]);
    expect(Array.from(index.depth)).toEqual([1, 0, 0, 0]);
  });

  it("lets the first row win a duplicate id", () => {
    const { index } = build([{ id: "d" }, { id: "d" }, { id: "k", parent: "d" }]);
    expect(index.parentIndex[2]).toBe(0);
    expect(index.children[1]).toEqual([]);
  });

  it("walks a 100,000-deep chain without overflowing the stack", () => {
    const n = 100_000;
    const rows: Row[] = Array.from({ length: n }, (_, i) => ({ id: String(i), parent: i === 0 ? null : String(i - 1) }));
    const { index } = build(rows);
    expect(index.roots).toEqual([0]);
    expect(index.depth[n - 1]).toBe(n - 1);
  });

  it("walks a 100,000-row cycle without overflowing the stack", () => {
    const n = 100_000;
    const rows: Row[] = Array.from({ length: n }, (_, i) => ({ id: String(i), parent: String((i + 1) % n) }));
    const { index } = build(rows);
    expect(index.roots.length).toBe(n);
  });
});
