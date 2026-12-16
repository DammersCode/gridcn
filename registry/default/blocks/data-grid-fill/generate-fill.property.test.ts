import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { generateFill, type FillDirection } from "./generate-fill";

const RUNS = { seed: 20261206, numRuns: 300 };

const value = fc.oneof(fc.integer({ min: -50, max: 50 }).map(String), fc.constantFrom("a", "Item 1", "Item 2", "007", "Q1", "", "x-3"));
const sourceArb = fc
  .tuple(fc.integer({ min: 1, max: 3 }), fc.integer({ min: 1, max: 3 }))
  .chain(([h, w]) => fc.array(fc.array(value, { minLength: w, maxLength: w }), { minLength: h, maxLength: h }));
const caseArb = fc.tuple(sourceArb, fc.constantFrom<FillDirection>("up", "down", "left", "right"), fc.integer({ min: 1, max: 6 }));

/** The rect `length` cells past the source in `direction`, relative to the source's top-left. */
function targetOf(source: string[][], direction: FillDirection, length: number) {
  const h = source.length;
  const w = source[0]!.length;
  if (direction === "down") return { x: 0, y: h, width: w, height: length };
  if (direction === "up") return { x: 0, y: -length, width: w, height: length };
  if (direction === "right") return { x: w, y: 0, width: length, height: h };
  return { x: -length, y: 0, width: length, height: h };
}

const mod = (n: number, m: number) => ((n % m) + m) % m;

describe("fill handle values", () => {
  it("fill the whole target", () => {
    fc.assert(
      fc.property(caseArb, fc.boolean(), ([source, direction, length], forceCopy) => {
        const target = targetOf(source, direction, length);
        const out = generateFill(source, target, direction, { forceCopy });
        expect(out).toHaveLength(target.height);
        for (const row of out) expect(row).toHaveLength(target.width);
      }),
      RUNS,
    );
  });

  it("copy the source cells in a repeating pattern when copying is forced", () => {
    fc.assert(
      fc.property(caseArb, ([source, direction, length]) => {
        const target = targetOf(source, direction, length);
        const out = generateFill(source, target, direction, { forceCopy: true });
        out.forEach((row, r) => row.forEach((cell, c) => expect(cell).toBe(source[mod(target.y + r, source.length)]![mod(target.x + c, source[0]!.length)])));
      }),
      RUNS,
    );
  });

  it("continue an integer step series down", () => {
    fc.assert(
      fc.property(fc.integer({ min: -100, max: 100 }), fc.integer({ min: -9, max: 9 }), fc.integer({ min: 2, max: 4 }), fc.integer({ min: 1, max: 6 }), (start, step, height, length) => {
        const source = Array.from({ length: height }, (_, i) => [String(start + step * i)]);
        const out = generateFill(source, { x: 0, y: height, width: 1, height: length }, "down");
        expect(out.map(([cell]) => cell)).toEqual(Array.from({ length }, (_, k) => String(start + step * (height + k))));
      }),
      RUNS,
    );
  });
});
