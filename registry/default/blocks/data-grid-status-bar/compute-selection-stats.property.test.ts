import fc from "fast-check";
import { expect, it } from "vitest";
import { computeSelectionStats } from "./compute-selection-stats";

const ROWS = 10;
const COLUMNS = 5;
const rectArb = fc.record({ x: fc.integer({ min: -2, max: 6 }), y: fc.integer({ min: -2, max: 12 }), width: fc.integer({ min: 0, max: 5 }), height: fc.integer({ min: 0, max: 6 }) });
const valueArb = fc.constantFrom<unknown>(1, -3, 0.1, 0, NaN, Infinity, null, undefined, "", "x", true);

it("counts each selected cell once, in rect order, up to the cap, whether the rects touch, overlap, or stay apart", () => {
  fc.assert(
    fc.property(fc.array(rectArb, { maxLength: 5 }), fc.array(valueArb, { minLength: ROWS * COLUMNS, maxLength: ROWS * COLUMNS }), fc.integer({ min: 1, max: 60 }), (rects, values, maxCells) => {
      const visited: number[] = [];
      const stats = computeSelectionStats({
        rects, rowCount: ROWS, colCount: COLUMNS, maxCells,
        valueAt: (y, x) => (visited.push(y * COLUMNS + x), values[y * COLUMNS + x]),
        isEmptyAt: (_x, value) => value === null || value === "",
        columnIdAt: (x) => `c${x}`,
      });
      const cells = new Set<number>();
      for (const rect of rects) {
        for (let y = rect.y; y < rect.y + rect.height; y++) for (let x = rect.x; x < rect.x + rect.width; x++) if (y >= 0 && y < ROWS && x >= 0 && x < COLUMNS) cells.add(y * COLUMNS + x);
      }
      expect(visited).toEqual([...cells].slice(0, maxCells));
      expect(stats.approximate).toBe(cells.size > maxCells);
    }),
    { numRuns: 1_000 },
  );
});
