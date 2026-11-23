import { describe, expect, it } from "vitest";
import { dataHeightOf, MAX_ROW_HEIGHT_PX, uniformGeometry, variableGeometry } from "./row-geometry";

const ROW_HEIGHT = 36;
// Rows 1 and 3 have an open detail row of 100 px.
const details = [0, 100, 0, 100, 0];
const geometry = () => variableGeometry(5, () => ROW_HEIGHT, ROW_HEIGHT, { detailOf: (viewRow) => details[viewRow]! });

describe("detail rows in the row geometry", () => {
  it("adds each open detail row to the height of the row it belongs to", () => {
    const g = geometry();
    expect(Array.from({ length: 5 }, (_, i) => g.heightOf(i))).toEqual([36, 136, 36, 136, 36]);
    expect(Array.from({ length: 5 }, (_, i) => g.detailOf(i))).toEqual(details);
    expect(Array.from({ length: 5 }, (_, i) => dataHeightOf(g, i))).toEqual([36, 36, 36, 36, 36]);
    expect(g.total).toBe(5 * 36 + 200);
    expect(g.offsetOf(2)).toBe(36 + 136);
  });

  it("resolves a y inside a detail row to the row it belongs to", () => {
    const g = geometry();
    expect(g.indexAt(36)).toBe(1);
    expect(g.indexAt(36 + 36)).toBe(1);
    expect(g.indexAt(36 + 135)).toBe(1);
    expect(g.indexAt(36 + 136)).toBe(2);
  });

  it("counts the open detail rows above a row in its aria row index", () => {
    const g = geometry();
    expect([0, 1, 2, 3, 4].map((i) => g.ariaIndexOf(i))).toEqual([1, 2, 4, 5, 7]);
    // Past the end: every row and every open detail row.
    expect(g.ariaIndexOf(5)).toBe(5 + 2 + 1);
  });

  it("reads 0 for a closed, negative, or non-finite detail and caps the open ones", () => {
    const g = variableGeometry(4, () => ROW_HEIGHT, ROW_HEIGHT, { detailOf: (i) => [Number.NaN, -5, 1e9, 20.4][i]! });
    expect([0, 1, 2, 3].map((i) => g.detailOf(i))).toEqual([0, 0, MAX_ROW_HEIGHT_PX, 20]);
    expect(g.detailOf(-1)).toBe(0);
    expect(g.detailOf(4)).toBe(0);
    expect(g.ariaIndexOf(4)).toBe(4 + 2 + 1);
  });

  it("has no detail rows without detailOf and in uniform mode", () => {
    const variable = variableGeometry(3, () => 40, ROW_HEIGHT);
    const uniform = uniformGeometry(3, ROW_HEIGHT);
    for (const g of [variable, uniform]) {
      expect([0, 1, 2].map((i) => g.detailOf(i))).toEqual([0, 0, 0]);
      expect([0, 1, 2, 3].map((i) => g.ariaIndexOf(i))).toEqual([1, 2, 3, 4]);
      expect(dataHeightOf(g, 1)).toBe(g.heightOf(1));
    }
  });
});
