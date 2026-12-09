import { describe, expect, it } from "vitest";
import type { ExpandedState } from "../group-types";
import type { CellAccessor } from "../sort-filter/build-view-index";
import { windowView } from "./compute";
import { COLLAPSED, EXPANDED, expandedTest } from "./group-state";
import { createRowIndexCache } from "./row-index";
import { computeTreeView, keepTreeParents, reflattenTreeView, treeLeavesOf, treeRowHasChildren } from "./tree-view-dispatch";
import { viewRowOfSurvivingParent, viewShapeOfView } from "./view-shape";
import { groupedPageSpan } from "./view-paging";

type Row = { id: string; parent: string | null; name: string };

const rows: Row[] = [
  { id: "a", parent: null, name: "a" },
  { id: "a1", parent: "a", name: "a1" },
  { id: "a1x", parent: "a1", name: "a1x" },
  { id: "b", parent: null, name: "b" },
  { id: "b1", parent: "b", name: "b1" },
];

const accessor: CellAccessor = { getText: (index, columnId) => String((rows[index] as Record<string, unknown> | undefined)?.[columnId] ?? "") };

const build = (data: readonly Row[], expanded: ExpandedState, filters: { columnId: string; operator: "equals"; value: string }[] = []) =>
  computeTreeView(data, accessor, [], filters, expandedTest(expanded), {
    getParentId: (row) => (row as Row).parent,
    getRowId: (row) => (row as Row).id,
    rowIndexCache: createRowIndexCache(),
    filterActive: filters.length > 0,
    warn: () => {},
  });

describe("the cursor remap of a tree view", () => {
  const open = build(rows, EXPANDED);

  it("moves a row hidden by a collapse to the parent that closed", () => {
    expect(viewRowOfSurvivingParent(open, 2, reflattenTreeView(open, expandedTest({ mode: "expanded", ids: ["a1"] }))!)).toBe(1);
  });

  it("moves a row to the nearest ancestor that still shows", () => {
    expect(viewRowOfSurvivingParent(open, 2, reflattenTreeView(open, expandedTest(COLLAPSED))!)).toBe(0);
  });

  it("gives -1 when the row only left and its parent stays open", () => {
    const filtered = build(rows, EXPANDED, [{ columnId: "name", operator: "equals", value: "b1" }]);
    expect(viewRowOfSurvivingParent(open, 2, filtered)).toBe(-1);
    expect(viewRowOfSurvivingParent(open, 0, filtered)).toBe(-1);
  });

  it("finds the parent by row id after the data indexes move", () => {
    const shifted = build([rows[3]!, rows[4]!, rows[0]!, rows[1]!, rows[2]!], { mode: "expanded", ids: ["a1"] });
    expect(viewRowOfSurvivingParent(open, 2, shifted)).toBe(3);
  });

  it("gives -1 when the next view has no shape", () => {
    expect(viewRowOfSurvivingParent(open, 2, [0, 1, 3])).toBe(-1);
  });
});

describe("the tree index of a tree build", () => {
  it("is built once for a data array, and again only after a write that may move a parent", () => {
    let calls = 0;
    const getParentId = (row: unknown) => {
      calls++;
      return (row as Row).parent;
    };
    const rowIndexCache = createRowIndexCache();
    const input = { getParentId, getRowId: (row: unknown) => (row as Row).id, rowIndexCache, filterActive: false, warn: () => {} };
    computeTreeView(rows, accessor, [], [], expandedTest(EXPANDED), input);
    expect(calls).toBe(rows.length);
    computeTreeView(rows, accessor, [], [], expandedTest(COLLAPSED), input);
    expect(calls).toBe(rows.length);
    const kept = rows.map((row) => ({ ...row }));
    rowIndexCache.rebaseUpdated(rows, kept, input.getRowId, []);
    keepTreeParents(kept, rows);
    computeTreeView(kept, accessor, [], [], expandedTest(EXPANDED), input);
    expect(calls).toBe(rows.length);
    const moved = kept.map((row) => ({ ...row }));
    rowIndexCache.rebaseUpdated(kept, moved, input.getRowId, []);
    computeTreeView(moved, accessor, [], [], expandedTest(EXPANDED), input);
    expect(calls).toBe(2 * rows.length);
  });
});

describe("the tree view shape", () => {
  it("keys rows by row id and finds them back", () => {
    const view = build(rows, EXPANDED);
    const shape = viewShapeOfView(view)!;
    expect(shape.keyAt(view, 1)).toBe("a1");
    expect(shape.viewRowOfKey(view, "b1")).toBe(4);
    expect(shape.viewRowOfKey(view, "missing")).toBe(-1);
  });

  it("answers in page coordinates on a page slice", () => {
    const full = build(rows, EXPANDED);
    expect(groupedPageSpan(full, 2, 1)).toEqual({ start: 3, end: 5 });
    const page = windowView(full, { page: 2, pageSize: 1 });
    const shape = viewShapeOfView(page)!;
    expect(page).toEqual([3, 4]);
    expect(shape.parentViewRow(page, 1)).toBe(0);
    expect(shape.parentViewRow(page, 0)).toBe(-1);
    expect(shape.expanded({ viewIndex: page, groupLayout: null, expanded: EXPANDED }, 0)).toBe(true);
    expect(shape.position({ viewIndex: page, groupLayout: null, expanded: EXPANDED }, 2)).toBeUndefined();
  });

  it("lists every kept row with each parent open, and knows which rows have children", () => {
    const view = build(rows, COLLAPSED);
    expect(view).toEqual([0, 3]);
    expect(treeLeavesOf(view)).toEqual([0, 1, 2, 3, 4]);
    expect(treeRowHasChildren(view, "a1")).toBe(true);
    expect(treeRowHasChildren(view, "a1x")).toBe(false);
    expect(treeRowHasChildren([0, 3], "a")).toBeNull();
  });
});
