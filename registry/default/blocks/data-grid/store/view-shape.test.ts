import { describe, expect, it } from "vitest";
import type { GroupLayout, GroupNode } from "../group-types";
import { windowView } from "./compute";
import { groupPositionAt, groupRowMetaAt } from "./group-positions";
import { buildServerGroupView } from "./server-group-view";
import { groupLayoutOfView, registerGroupLayout, viewRowOfGroupId } from "./view-rows";
import { registerViewShape, viewPositionAt, viewRowOfSurvivingParent, viewShapeOf, viewShapeOfView, type ViewShape } from "./view-shape";
import { groupedPageSpan, pageUnitsOf } from "./view-paging";

const node = (id: string, depth: number, childCount: number): GroupNode => ({ id, depth, columnId: "c", key: id, label: id, count: 0, childCount, aggregates: {} });
const registered = (view: number[], rows: GroupNode[]) => {
  registerGroupLayout(view, { rows, leafCount: 5 });
  return view;
};

// A (A/x: rows 0 1, A/y: row 2), B (closed), C (rows 3 4).
const full = registered([-1, -2, 0, 1, -3, 2, -4, -5, 3, 4], [node("A", 0, 2), node("A/x", 1, 2), node("A/y", 1, 1), node("B", 0, 3), node("C", 0, 2)]);
const expanded = { mode: "expanded" as const, ids: [] };

const BY = ["region", "city"];
const slot = (viewRow: number, keys: string[], childCount: number) => ({ viewRow, path: keys.map((key, level) => ({ columnId: BY[level]!, key })), count: 1, childCount });
function serverView(rows: ReturnType<typeof slot>[]) {
  const result = buildServerGroupView({ rows, leafCount: 8 }, 8, BY);
  if (!("view" in result)) throw new Error("no view");
  return result.view;
}
// EU (Rome: row 2, Oslo closed), then rows outside any group, US closed.
const sparse = serverView([slot(0, ["EU"], 2), slot(1, ["EU", "Rome"], 1), slot(3, ["EU", "Oslo"], 0), slot(5, ["US"], 1)]);

// The oracle: walks `layout.rows` backward.
function layoutWalkParent(prevView: readonly number[], prevViewRow: number, nextView: readonly number[]): number {
  const rows = groupLayoutOfView(prevView)?.rows;
  if (!rows) return -1;
  let header = prevViewRow;
  while (header > 0 && !(prevView[header]! < 0)) header--;
  if (!(prevView[header]! < 0)) return -1;
  const at = -prevView[header]! - 1;
  if (header !== prevViewRow && viewRowOfGroupId(nextView, rows[at]!.id) !== -1) return -1;
  let depth = rows[at]!.depth;
  for (let i = at; i >= 0 && depth > 0; i--) {
    if (rows[i]!.depth >= depth) continue;
    depth = rows[i]!.depth;
    const next = viewRowOfGroupId(nextView, rows[i]!.id);
    if (next !== -1) return next;
  }
  return -1;
}

function expectShapeMatchesGroupReaders(s: { viewIndex: number[]; groupLayout: GroupLayout | null; expanded: typeof expanded | { mode: "collapsed"; ids: string[] }; groupBy?: string[]; pivot?: object }) {
  const shape = viewShapeOf(s)!;
  for (let row = 0; row <= s.viewIndex.length; row++) {
    expect(viewPositionAt(s, row)).toEqual(groupPositionAt(s, row));
    const meta = groupRowMetaAt(s, row);
    expect([shape.expandable(s, row), shape.expanded(s, row)]).toEqual([meta?.expandable ?? false, meta?.expanded ?? false]);
  }
}

describe("the view shape of row grouping", () => {
  it("is absent for a flat view", () => {
    expect(viewShapeOf({ viewIndex: [0, 1], groupLayout: null })).toBeNull();
    expect(viewShapeOfView([0, 1])).toBeNull();
    expect(viewPositionAt({ viewIndex: [0, 1], groupLayout: null, expanded }, 0)).toBeNull();
  });

  it("matches the group readers on a client view and on each page of it", () => {
    expectShapeMatchesGroupReaders({ viewIndex: full, groupLayout: groupLayoutOfView(full), expanded });
    for (const page of [1, 2]) expectShapeMatchesGroupReaders({ viewIndex: windowView(full, { page, pageSize: 2 }), groupLayout: groupLayoutOfView(full), expanded });
  });

  it("matches the group readers on a sparse nested server view, with and without pivot", () => {
    for (const pivot of [undefined, { columnId: "qty" }]) {
      const ids = ["__group:region=EU", "__group:region=EU|city=Rome"];
      expectShapeMatchesGroupReaders({ viewIndex: sparse.viewIndex, groupLayout: sparse.layout, expanded: { mode: "collapsed", ids }, groupBy: BY, ...(pivot ? { pivot } : null) });
    }
  });

  it("finds the parent view row of a data row and of a group row", () => {
    const shape = viewShapeOfView(full)!;
    expect([0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((row) => shape.parentViewRow(full, row))).toEqual([-1, 0, 1, 1, 0, 4, -1, -1, 7, 7]);
  });

  it("moves the cursor to the same surviving parent as the layout walk", () => {
    const deep = registered([-1, -2, -3, 0], [node("A", 0, 1), node("A/x", 1, 1), node("A/x/1", 2, 1)]);
    const nextViews = [
      registered([-1, -2, 2, -3, -4, 3, 4], [node("A", 0, 1), node("A/y", 1, 1), node("B", 0, 3), node("C", 0, 2)]),
      registered([-1, -2, 3, 4], [node("B", 0, 3), node("C", 0, 2)]),
      registered([-1, 0], [node("A", 0, 1)]),
      [0, 1],
    ];
    registerGroupLayout(sparse.viewIndex, sparse.layout);
    const sparseNext = serverView([slot(0, ["EU"], 2), slot(1, ["EU", "Rome"], 1)]);
    registerGroupLayout(sparseNext.viewIndex, sparseNext.layout);
    nextViews.push(sparseNext.viewIndex);
    const pages = [1, 2].map((page) => windowView(full, { page, pageSize: 2 }));
    for (const prev of [full, deep, sparse.viewIndex, ...pages]) {
      for (const next of nextViews) {
        for (let row = 0; row < prev.length; row++) expect(viewRowOfSurvivingParent(prev, row, next)).toBe(layoutWalkParent(prev, row, next));
      }
    }
    expect(viewRowOfSurvivingParent(deep, 3, nextViews[2]!)).toBe(0);
  });
});

describe("a registered view shape", () => {
  const stub: ViewShape = { position: () => ({ level: 1, posInSet: 1, setSize: 1 }), expandable: () => false, expanded: () => false, parentViewRow: () => -1, pageStarts: () => [0, 3], keyAt: () => undefined, viewRowOfKey: () => -1 };
  const flat = [0, 1, 2, 3, 4];
  registerViewShape(flat, stub);

  it("is the shape of its view and pages by its page starts", () => {
    expect(viewShapeOfView(flat)).toBe(stub);
    expect(viewShapeOf({ viewIndex: flat, groupLayout: null })).toBe(stub);
    expect(pageUnitsOf(flat)).toBe(2);
    expect(groupedPageSpan(flat, 2, 1)).toEqual({ start: 3, end: 5 });
  });

  it("carries to a page slice", () => {
    const slice = windowView(flat, { page: 1, pageSize: 1 });
    expect(slice).toEqual([0, 1, 2]);
    expect(viewShapeOfView(slice)).toBe(stub);
  });
});
