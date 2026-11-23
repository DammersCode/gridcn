import { describe, expect, it } from "vitest";
import type { ExpandedState } from "../group-types";
import { buildTreeIndex } from "../store/tree-index";
import type { FilterSpec, SortSpec } from "../types";
import type { CellAccessor } from "./build-view-index";
import { buildTreeView, type TreeSiblingsOptions } from "./build-tree-view";

type Row = { id: string; parent: string | null; name: string; rank: number };

const accessorFor = (rows: readonly (Row | undefined)[]): CellAccessor => ({
  getText: (index, columnId) => String(rows[index]?.[columnId as keyof Row] ?? ""),
});

const COLLAPSED: ExpandedState = { mode: "collapsed", ids: [] };
const EXPANDED: ExpandedState = { mode: "expanded", ids: [] };

function build(rows: readonly (Row | undefined)[], expanded: ExpandedState, options: Partial<TreeSiblingsOptions> = {}) {
  const idToIndex = new Map<string, number>();
  rows.forEach((row, i) => row && !idToIndex.has(row.id) && idToIndex.set(row.id, i));
  const tree = buildTreeIndex(rows, { idToIndex, getParentId: (row) => row.parent, warnOnce: () => {} });
  const view = buildTreeView(rows, accessorFor(rows), tree, { sorts: [], filters: [], ...options, expanded, rowId: (i) => rows[i]?.id ?? "" });
  return { view, ids: view.viewIndex.map((i) => rows[i]?.id ?? "hole") };
}

const row = (id: string, parent: string | null, name = id, rank = 0): Row => ({ id, parent, name, rank });

const rows: Row[] = [
  row("a", null, "b-root", 2),
  row("a1", "a", "z", 1),
  row("a2", "a", "m", 2),
  row("b", null, "a-root", 1),
  row("b1", "b", "y", 2),
  row("b1x", "b1", "k", 1),
];

describe("buildTreeView", () => {
  it("skips collapsed subtrees and keeps data order without sorts", () => {
    expect(build(rows, COLLAPSED).ids).toEqual(["a", "b"]);
    expect(build(rows, { mode: "collapsed", ids: ["a"] }).ids).toEqual(["a", "a1", "a2", "b"]);
  });

  it("expanded mode shows all, with exceptions collapsing", () => {
    expect(build(rows, EXPANDED).ids).toEqual(["a", "a1", "a2", "b", "b1", "b1x"]);
    expect(build(rows, { mode: "expanded", ids: ["b1", "a"] }).ids).toEqual(["a", "b", "b1"]);
  });

  it("reports level, position, set size, flags, and parent view row", () => {
    const { view } = build(rows, EXPANDED);
    expect([...view.level]).toEqual([1, 2, 2, 1, 2, 3]);
    expect([...view.posInSet]).toEqual([1, 1, 2, 2, 1, 1]);
    expect([...view.setSize]).toEqual([2, 2, 2, 2, 1, 1]);
    expect([...view.expandable]).toEqual([1, 0, 0, 1, 1, 0]);
    expect([...view.expanded]).toEqual([1, 0, 0, 1, 1, 0]);
    expect([...view.parentViewRow]).toEqual([-1, 0, 0, -1, 3, 4]);
    const collapsed = build(rows, COLLAPSED).view;
    expect([...collapsed.expandable]).toEqual([1, 1]);
    expect([...collapsed.expanded]).toEqual([0, 0]);
  });

  it("sorts siblings among themselves only", () => {
    const sorts: SortSpec[] = [{ columnId: "name", direction: "asc" }];
    expect(build(rows, EXPANDED, { sorts }).ids).toEqual(["b", "b1", "b1x", "a", "a2", "a1"]);
    expect(build(rows, EXPANDED, { sorts: [{ columnId: "name", direction: "desc" }] }).ids).toEqual(["a", "a1", "a2", "b", "b1", "b1x"]);
  });

  it("sorts by several columns, later ones breaking ties", () => {
    const tied = [row("r", null), row("x", "r", "same", 2), row("y", "r", "same", 1), row("w", "r", "alpha", 9)];
    const sorts: SortSpec[] = [
      { columnId: "name", direction: "asc" },
      { columnId: "rank", direction: "asc" },
    ];
    expect(build(tied, EXPANDED, { sorts }).ids).toEqual(["r", "w", "y", "x"]);
  });

  it("keeps data order for sibling ties (stable)", () => {
    const tied = [row("r", null), row("x", "r", "same"), row("y", "r", "same"), row("z", "r", "same")];
    expect(build(tied, EXPANDED, { sorts: [{ columnId: "name", direction: "asc" }] }).ids).toEqual(["r", "x", "y", "z"]);
  });

  it("keeps the ancestors of a match and shows the path open without the expanded state", () => {
    const filters: FilterSpec[] = [{ columnId: "name", operator: "equals", value: "k" }];
    const { view, ids } = build(rows, COLLAPSED, { filters });
    expect(ids).toEqual(["b", "b1", "b1x"]);
    expect([...view.expanded]).toEqual([1, 1, 0]);
  });

  it("drops rows that neither match nor lead to a match", () => {
    const filters: FilterSpec[] = [{ columnId: "name", operator: "equals", value: "m" }];
    expect(build(rows, COLLAPSED, { filters }).ids).toEqual(["a", "a2"]);
  });

  it("returns an empty view when nothing matches", () => {
    const { view } = build(rows, EXPANDED, { filters: [{ columnId: "name", operator: "equals", value: "nope" }] });
    expect(view.viewIndex).toEqual([]);
    expect(view.level).toHaveLength(0);
  });

  it("keeps every loaded row under a server filter", () => {
    const filters: FilterSpec[] = [{ columnId: "name", operator: "equals", value: "nope" }];
    const { ids } = build(rows, COLLAPSED, { filters, filterMode: "server" });
    expect(ids).toEqual(["a", "a1", "a2", "b", "b1", "b1x"]);
  });

  it("keeps data order when the caller passes no sorts for a server sort", () => {
    expect(build(rows, EXPANDED, { sorts: [] }).ids).toEqual(["a", "a1", "a2", "b", "b1", "b1x"]);
  });

  it("shows an unloaded row as a root and a client filter drops it", () => {
    const holes: (Row | undefined)[] = [row("a", null), undefined, row("a2", "a")];
    expect(build(holes, EXPANDED).ids).toEqual(["a", "a2", "hole"]);
    expect(build(holes, EXPANDED, { filters: [{ columnId: "name", operator: "equals", value: "a2" }] }).ids).toEqual(["a", "a2"]);
  });

  it("reveals the path under a server filter that viewFilters left empty", () => {
    const { view, ids } = build(rows, COLLAPSED, { filters: [], filterActive: true, filterMode: "server" });
    expect(ids).toEqual(["a", "a1", "a2", "b", "b1", "b1x"]);
    expect([...view.expanded]).toEqual([1, 0, 0, 1, 1, 0]);
  });

  it("leaves a matching parent without a matching child as a leaf", () => {
    const { view, ids } = build(rows, COLLAPSED, { filters: [{ columnId: "name", operator: "equals", value: "a-root" }] });
    expect(ids).toEqual(["b"]);
    expect([...view.expandable]).toEqual([0]);
  });

  it("puts empty values last in a sibling sort", () => {
    const tied = [row("r", null), row("x", "r", ""), row("y", "r", "alpha"), row("z", "r", "beta")];
    expect(build(tied, EXPANDED, { sorts: [{ columnId: "name", direction: "asc" }] }).ids).toEqual(["r", "y", "z", "x"]);
  });

  it("lets the first row win a duplicate id and turns a cycle into roots", () => {
    const dup = [row("a", null), row("a", null), row("k", "a")];
    expect(build(dup, EXPANDED).ids).toEqual(["a", "k", "a"]);
    const cycle = [row("x", "y"), row("y", "x")];
    expect(build(cycle, EXPANDED).ids).toEqual(["x", "y"]);
  });

  it("flattens a deep chain without recursion", () => {
    const depth = 50_000;
    const chain = Array.from({ length: depth }, (_, i) => row(`n${i}`, i === 0 ? null : `n${i - 1}`));
    const { view } = build(chain, EXPANDED);
    expect(view.viewIndex).toHaveLength(depth);
    expect(view.level[depth - 1]).toBe(depth);
  });
});
