import { describe, expect, it } from "vitest";
import { cellTypes } from "../cell-types/cell-types";
import type { ExpandedState } from "../group-types";
import { textAccessorFor } from "../store/text-accessor";
import { buildTreeIndex, type TreeIndex } from "../store/tree-index";
import type { AnyColumnDef } from "../store/types";
import type { CellType, FilterSpec, SortSpec } from "../types";
import { buildViewIndex, type CellAccessor } from "./build-view-index";
import { buildTreeSiblings, flattenTree, type TreeSiblingsOptions } from "./build-tree-view";
import { KEYED_SORT_MIN_ROWS } from "./keyed-sort";
import { expandedTest } from "../store/group-state";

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
  const view = flattenTree(buildTreeSiblings(rows, accessorFor(rows), tree, { sorts: [], filters: [], ...options }), expandedTest(expanded), (i) => rows[i]?.id ?? "");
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

describe("buildTreeSiblings and flattenTree", () => {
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

function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type RandomRow = { id: string; parent: string | null; name: string | null; int: number | null; mixed: unknown; tag: number };

function randomTree(count: number, seed: number): RandomRow[] {
  const rand = seededRandom(seed);
  const names = ["anna", "Ben", "carla", "", "dave", "Émile", "emile", "item-10", "item-9"];
  return Array.from({ length: count }, (_, i) => {
    const n = rand();
    return {
      id: `n${i}`,
      parent: i === 0 || rand() < 0.15 ? null : `n${Math.floor(rand() * i)}`,
      name: n < 0.05 ? null : names[Math.floor(rand() * names.length)]!,
      int: n < 0.08 ? null : Math.floor(rand() * 40) - 10,
      mixed: n < 0.1 ? null : n < 0.3 ? Math.floor(rand() * 9) : names[Math.floor(rand() * names.length)],
      tag: Math.floor(rand() * 3),
    };
  });
}

const randomColumns = [
  { id: "name", header: "Name", accessorKey: "name", type: "text" },
  { id: "int", header: "Int", accessorKey: "int", type: "number" },
  { id: "mixed", header: "Mixed", accessorKey: "mixed" },
  { id: "tag", header: "Tag", accessorKey: "tag", sortCompare: (a: unknown, b: unknown) => (a as RandomRow).tag - (b as RandomRow).tag },
] as AnyColumnDef[];

/** The sibling lists as a sort of every row built them: all rows sorted, then the kept ones bucketed by parent. */
function fullSortSiblings(rows: readonly RandomRow[], accessor: CellAccessor, tree: TreeIndex, sorts: SortSpec[], filters: FilterSpec[]): number[][] {
  const n = rows.length;
  const kept = new Uint8Array(n);
  for (const match of buildViewIndex(n, accessor, { sorts: [], filters })) {
    kept[match] = 1;
    for (let ancestor = tree.parentIndex[match]!; ancestor !== -1 && kept[ancestor] === 0; ancestor = tree.parentIndex[ancestor]!) kept[ancestor] = 1;
  }
  const buckets = Array.from({ length: n + 1 }, () => [] as number[]);
  for (const row of buildViewIndex(n, accessor, { sorts, filters: [] })) {
    const parent = tree.parentIndex[row]!;
    if (kept[row] === 1) buckets[parent === -1 ? n : parent]!.push(row);
  }
  return buckets;
}

describe("buildTreeSiblings under a filter", () => {
  const sortSets: SortSpec[][] = [
    [{ columnId: "name", direction: "asc" }],
    [{ columnId: "int", direction: "desc" }],
    [{ columnId: "mixed", direction: "asc" }],
    [{ columnId: "tag", direction: "desc" }, { columnId: "name", direction: "asc" }],
    [{ columnId: "tag", direction: "asc" }, { columnId: "int", direction: "asc" }],
  ];

  it("orders the kept rows exactly as a sort of every row did, below and above the keyed-sort threshold", () => {
    const keptCounts: number[] = [];
    for (const seed of [1, 2, 3]) {
      const rows = randomTree(1200, seed);
      const accessor = textAccessorFor(randomColumns, rows, cellTypes as unknown as Record<string, CellType>);
      const idToIndex = new Map(rows.map((r, i) => [r.id, i]));
      const tree = buildTreeIndex(rows, { idToIndex, getParentId: (r) => r.parent, warnOnce: () => {} });
      // The thresholds keep from a few rows to most of them, so the kept count straddles the keyed-sort threshold.
      for (const threshold of [-9, -5, 0, 10, 25]) {
        const filters: FilterSpec[] = [{ columnId: "int", operator: "lt", value: String(threshold) }];
        for (const sorts of sortSets) {
          const { start, list } = buildTreeSiblings(rows, accessor, tree, { sorts, filters });
          keptCounts.push(list.length);
          const actual = Array.from({ length: rows.length + 1 }, (_, slot) => Array.from(list.subarray(start[slot]!, start[slot + 1]!)));
          expect(actual, `seed ${seed}, int < ${threshold}, ${JSON.stringify(sorts)}`).toEqual(fullSortSiblings(rows, accessor, tree, sorts, filters));
        }
      }
    }
    expect(Math.min(...keptCounts)).toBeLessThan(KEYED_SORT_MIN_ROWS);
    expect(Math.max(...keptCounts)).toBeGreaterThanOrEqual(KEYED_SORT_MIN_ROWS);
  });
});
