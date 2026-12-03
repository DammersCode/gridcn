import { describe, expect, it } from "vitest";
import { variableGeometry, type RowGeometry } from "./row-geometry";

const COUNT = 500;
const base = Array.from({ length: COUNT }, (_, i) => 30 + (i % 4) * 10);

function build(heights: number[], details: Record<number, number>, reuse?: { prev: RowGeometry; from: number; to: number }, calls?: { heights: number[]; details: number[] }) {
  return variableGeometry(
    COUNT,
    (i) => (calls?.heights.push(i), heights[i]),
    36,
    { detailOf: (i) => (calls?.details.push(i), details[i] ?? 0), reuse },
  );
}

function same(a: RowGeometry, b: RowGeometry) {
  expect(a.total).toBe(b.total);
  for (let i = 0; i <= COUNT; i++) {
    expect(a.offsetOf(i)).toBe(b.offsetOf(i));
    expect(a.heightOf(i)).toBe(b.heightOf(i));
    expect(a.detailOf(i)).toBe(b.detailOf(i));
    expect(a.ariaIndexOf(i)).toBe(b.ariaIndexOf(i));
  }
  for (const y of [0, 1, 777, a.total / 2, a.total - 1, a.total]) expect(a.indexAt(y)).toBe(b.indexAt(y));
}

describe("variableGeometry reuse", () => {
  it("equals a full build after a detail opens in the middle", () => {
    const before = build(base, { 10: 80 });
    const details = { 10: 80, 200: 120 };
    same(build(base, details, { prev: before, from: 200, to: 200 }), build(base, details));
  });

  it("equals a full build after a detail closes and after several rows change", () => {
    const before = build(base, { 10: 80, 200: 120, 400: 60 });
    same(build(base, { 10: 80, 400: 60 }, { prev: before, from: 200, to: 200 }), build(base, { 10: 80, 400: 60 }));
    const taller = base.slice();
    taller[50] = 90;
    taller[300] = 20;
    same(build(taller, { 10: 80, 200: 120, 400: 60 }, { prev: before, from: 50, to: 300 }), build(taller, { 10: 80, 200: 120, 400: 60 }));
  });

  it("equals a full build for a change at the first and at the last row", () => {
    const before = build(base, {});
    const first = { 0: 50 };
    same(build(base, first, { prev: before, from: 0, to: 0 }), build(base, first));
    const last = { [COUNT - 1]: 50 };
    same(build(base, last, { prev: before, from: COUNT - 1, to: COUNT - 1 }), build(base, last));
  });

  it("reads the heights and details of the changed rows only", () => {
    const before = build(base, { 10: 80 });
    const calls = { heights: [] as number[], details: [] as number[] };
    build(base, { 10: 80, 200: 120 }, { prev: before, from: 200, to: 200 }, calls);
    expect(calls.heights).toEqual([200]);
    expect(calls.details).toEqual([200]);
  });

  it("builds in full when the previous geometry has another row count", () => {
    const small = variableGeometry(10, () => 30, 36, { detailOf: () => 0 });
    const calls = { heights: [] as number[], details: [] as number[] };
    same(build(base, {}, { prev: small, from: 5, to: 5 }, calls), build(base, {}));
    expect(calls.heights).toHaveLength(COUNT);
  });
});
