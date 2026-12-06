import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { GridRect, ViewCoord } from "../types";
import { CompactSelection, compactSelectionFromRuns, forEachMember, runsLength } from "./compact-selection";
import { combineRects, intersectRect, rectContains, rectFromCorners } from "./rects";

const RUNS = { seed: 20261206, numRuns: 300 };
const MAX = 60;

type Op = { kind: "add" | "remove"; start: number; end: number } | { kind: "offset"; delta: number };

const index = fc.integer({ min: 0, max: MAX });
const op: fc.Arbitrary<Op> = fc.oneof(
  fc.record({ kind: fc.constantFrom("add" as const, "remove" as const), start: index, end: index }),
  fc.record({ kind: fc.constant("offset" as const), delta: fc.integer({ min: -10, max: 10 }) }),
);

function applyToModel(model: Set<number>, step: Op): Set<number> {
  if (step.kind === "offset") return new Set([...model].map((i) => i + step.delta).filter((i) => i >= 0));
  const next = new Set(model);
  for (let i = step.start; i < step.end; i++) {
    if (step.kind === "add") next.add(i);
    else next.delete(i);
  }
  return next;
}

function applyToSelection(selection: CompactSelection, step: Op): CompactSelection {
  if (step.kind === "offset") return selection.offset(step.delta);
  return step.kind === "add" ? selection.add([step.start, step.end]) : selection.remove([step.start, step.end]);
}

const sorted = (set: Set<number>) => [...set].sort((a, b) => a - b);

describe("CompactSelection agrees with a Set model", () => {
  it("after any sequence of add, remove, and offset", () => {
    fc.assert(
      fc.property(fc.array(op, { maxLength: 30 }), fc.integer({ min: 0, max: MAX }), fc.integer({ min: 0, max: MAX }), (ops, a, b) => {
        let model = new Set<number>();
        let selection = CompactSelection.empty();
        for (const step of ops) {
          model = applyToModel(model, step);
          selection = applyToSelection(selection, step);
        }
        const members = sorted(model);
        expect(selection.toArray()).toEqual(members);
        expect(selection.length).toBe(members.length);
        expect(selection.first()).toBe(members[0]);
        expect(selection.last()).toBe(members.at(-1));
        expect(runsLength(selection.runs())).toBe(members.length);
        const runs = selection.runs();
        for (let i = 1; i < runs.length; i++) expect(runs[i]![0]).toBeGreaterThan(runs[i - 1]![1]);
        const [lo, hi] = a <= b ? [a, b] : [b, a];
        expect(selection.hasIndex(lo)).toBe(model.has(lo));
        expect(selection.hasAll([lo, hi])).toBe(members.filter((i) => i >= lo && i < hi).length === hi - lo);
        expect(selection.countWithin([[lo, hi]])).toBe(members.filter((i) => i >= lo && i < hi).length);
        expect(selection.equals(CompactSelection.fromArray(members))).toBe(true);
      }),
      RUNS,
    );
  });

  it("builds the same members from runs in any order, overlaps and empty runs included", () => {
    fc.assert(
      fc.property(fc.array(fc.tuple(index, index), { maxLength: 12 }), fc.integer({ min: 0, max: 200 }), (pairs, limit) => {
        const model = new Set<number>();
        for (const [start, end] of pairs) for (let i = start; i < end; i++) model.add(i);
        const selection = compactSelectionFromRuns(pairs);
        expect(selection.toArray()).toEqual(sorted(model));
        const visited: number[] = [];
        forEachMember(selection.runs(), (i) => visited.push(i), limit);
        expect(visited).toEqual(sorted(model).slice(0, limit));
      }),
      RUNS,
    );
  });
});

const coord: fc.Arbitrary<ViewCoord> = fc.record({ col: fc.integer({ min: 0, max: 20 }), row: fc.integer({ min: 0, max: 20 }) });
const rect: fc.Arbitrary<GridRect> = fc.tuple(coord, coord).map(([a, b]) => rectFromCorners(a, b));

describe("rect math", () => {
  it("rectFromCorners is the smallest rect that holds both corners", () => {
    fc.assert(
      fc.property(coord, coord, (a, b) => {
        const r = rectFromCorners(a, b);
        expect(rectContains(r, a) && rectContains(r, b)).toBe(true);
        expect(r.width).toBe(Math.abs(a.col - b.col) + 1);
        expect(r.height).toBe(Math.abs(a.row - b.row) + 1);
      }),
      RUNS,
    );
  });

  it("a cell is in the intersection exactly when it is in both rects, and in the combined rect when in either", () => {
    fc.assert(
      fc.property(rect, rect, coord, (a, b, cell) => {
        const both = rectContains(a, cell) && rectContains(b, cell);
        const meet = intersectRect(a, b);
        expect(meet === null ? false : rectContains(meet, cell)).toBe(both);
        expect(intersectRect(b, a)).toEqual(meet);
        if (rectContains(a, cell) || rectContains(b, cell)) expect(rectContains(combineRects(a, b), cell)).toBe(true);
      }),
      RUNS,
    );
  });
});
