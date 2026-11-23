import { afterEach, describe, expect, it, vi } from "vitest";
import { BROWSER_HEIGHT_CAP_PX, exceedsBrowserCap, MAX_ROW_HEIGHT_PX, uniformGeometry, variableGeometry } from "./row-geometry";

const ROW_HEIGHT = 36;

function countFloat64Allocations(): { count: () => number } {
  let allocations = 0;
  const Original = Float64Array;
  vi.stubGlobal(
    "Float64Array",
    new Proxy(Original, {
      construct(target, args: unknown[]) {
        allocations++;
        return Reflect.construct(target, args) as object;
      },
    }),
  );
  return { count: () => allocations };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("uniformGeometry", () => {
  it("matches the arithmetic of the row window", () => {
    const g = uniformGeometry(1000, ROW_HEIGHT);
    expect(g.total).toBe(1000 * ROW_HEIGHT);
    expect(g.uniform).toBe(ROW_HEIGHT);
    expect(g.offsetOf(1000)).toBe(g.total);
    expect(g.heightOf(7)).toBe(ROW_HEIGHT);
    for (const y of [0, 35, 36, 37, 500.5, 35_999]) expect(g.indexAt(y)).toBe(Math.floor(y / ROW_HEIGHT));
  });

  it("clamps indexAt to [0, count - 1]", () => {
    const g = uniformGeometry(10, ROW_HEIGHT);
    expect(g.indexAt(-1)).toBe(0);
    expect(g.indexAt(g.total)).toBe(9);
    expect(g.indexAt(g.total * 3)).toBe(9);
  });

  it("returns 0 for an empty geometry", () => {
    const g = uniformGeometry(0, ROW_HEIGHT);
    expect(g.total).toBe(0);
    expect(g.offsetOf(0)).toBe(0);
    expect(g.indexAt(0)).toBe(0);
    expect(g.indexAt(100)).toBe(0);
  });

  it("allocates no Float64Array, and the counter sees the variable build", () => {
    const counter = countFloat64Allocations();
    uniformGeometry(100_000, ROW_HEIGHT).indexAt(5000);
    expect(counter.count()).toBe(0);
    variableGeometry(10, () => ROW_HEIGHT, ROW_HEIGHT);
    expect(counter.count()).toBe(1);
  });
});

describe("variableGeometry", () => {
  it("equals the uniform geometry for equal heights at every boundary and mid-row", () => {
    const count = 200;
    const uniform = uniformGeometry(count, ROW_HEIGHT);
    const variable = variableGeometry(count, () => ROW_HEIGHT, ROW_HEIGHT);
    expect(variable.total).toBe(uniform.total);
    expect(variable.uniform).toBeNull();
    for (let row = 0; row <= count; row++) {
      expect(variable.offsetOf(row)).toBe(uniform.offsetOf(row));
      const top = uniform.offsetOf(row);
      for (const y of [top - 1, top, top + ROW_HEIGHT / 2]) expect(variable.indexAt(y)).toBe(uniform.indexAt(y));
    }
  });

  it("resolves exact offsets to their row and offset - 1 to the row above", () => {
    const heights = [10, 50, 1, 30, 7];
    const g = variableGeometry(heights.length, (i) => heights[i], ROW_HEIGHT);
    for (let row = 0; row < heights.length; row++) {
      expect(g.indexAt(g.offsetOf(row))).toBe(row);
      expect(g.heightOf(row)).toBe(heights[row]);
      if (row > 0) expect(g.indexAt(g.offsetOf(row) - 1)).toBe(row - 1);
    }
    expect(g.offsetOf(heights.length)).toBe(98);
  });

  it("clamps indexAt to [0, count - 1]", () => {
    const g = variableGeometry(3, (i) => [10, 20, 30][i], ROW_HEIGHT);
    expect(g.indexAt(-5)).toBe(0);
    expect(g.indexAt(Number.NaN)).toBe(0);
    expect(g.indexAt(g.total)).toBe(2);
    expect(g.indexAt(Number.POSITIVE_INFINITY)).toBe(2);
  });

  it("returns 0 for an empty geometry", () => {
    const g = variableGeometry(0, () => 10, ROW_HEIGHT);
    expect(g.total).toBe(0);
    expect(g.offsetOf(0)).toBe(0);
    expect(g.indexAt(0)).toBe(0);
    expect(g.indexAt(50)).toBe(0);
  });

  it("builds 100k rows with exact offsets", () => {
    const count = 100_000;
    const height = (i: number) => 20 + (i % 3) * 10;
    const g = variableGeometry(count, height, ROW_HEIGHT);
    let sum = 0;
    for (let i = 0; i < count; i++) sum += height(i);
    expect(g.total).toBe(sum);
    expect(g.indexAt(g.offsetOf(54_321) + 1)).toBe(54_321);
  });

  it("falls back to rowHeight for NaN, 0, negative, Infinity, and non-number heights and reports each", () => {
    const values: unknown[] = [Number.NaN, 0, -5, Number.POSITIVE_INFINITY, "40", 0.5];
    const invalid: Array<[number, unknown]> = [];
    const g = variableGeometry(values.length, (i) => values[i] as number, ROW_HEIGHT, { onInvalidHeight: (row, h) => invalid.push([row, h]) });
    for (let row = 0; row < values.length; row++) expect(g.heightOf(row)).toBe(ROW_HEIGHT);
    expect(invalid).toEqual(values.map((v, i) => [i, v]));
  });

  it("gives a hole rowHeight without reporting it", () => {
    const onInvalidHeight = vi.fn();
    const g = variableGeometry(3, (i) => (i === 1 ? undefined : 50), ROW_HEIGHT, { onInvalidHeight });
    expect(g.heightOf(1)).toBe(ROW_HEIGHT);
    expect(onInvalidHeight).not.toHaveBeenCalled();
  });

  it("rounds fractional heights and the fallback to whole px", () => {
    const g = variableGeometry(4, (i) => [20.4, 20.5, 33.67, undefined][i], 28.6);
    expect([0, 1, 2, 3].map((i) => g.heightOf(i))).toEqual([20, 21, 34, 29]);
    for (let row = 0; row <= 4; row++) expect(Number.isInteger(g.offsetOf(row))).toBe(true);
  });

  it("clamps heights to [floor, 10000]", () => {
    const g = variableGeometry(3, (i) => [3, 20_000, 1.2][i], ROW_HEIGHT, { floor: 16 });
    expect([0, 1, 2].map((i) => g.heightOf(i))).toEqual([16, MAX_ROW_HEIGHT_PX, 16]);
  });

  it("treats an invalid floor as 1", () => {
    const g = variableGeometry(1, () => 1, ROW_HEIGHT, { floor: Number.NaN });
    expect(g.heightOf(0)).toBe(1);
  });
});

describe("exceedsBrowserCap", () => {
  it("is true only above the cap", () => {
    expect(exceedsBrowserCap(BROWSER_HEIGHT_CAP_PX)).toBe(false);
    expect(exceedsBrowserCap(BROWSER_HEIGHT_CAP_PX + 1)).toBe(true);
  });
});

describe("readers outside the rows", () => {
  it("gives row 0 for a NaN y and for a zero rowHeight", () => {
    expect(uniformGeometry(10, ROW_HEIGHT).indexAt(Number.NaN)).toBe(0);
    expect(uniformGeometry(10, 0).indexAt(500)).toBe(0);
    expect(uniformGeometry(0, ROW_HEIGHT).indexAt(500)).toBe(0);
    expect(variableGeometry(10, () => 40, ROW_HEIGHT).indexAt(Number.NaN)).toBe(0);
  });

  it("answers finite offsets and heights for rows outside [0, count)", () => {
    const g = variableGeometry(3, () => 40, ROW_HEIGHT);
    expect([g.offsetOf(-1), g.offsetOf(3), g.offsetOf(99)]).toEqual([0, 120, 120]);
    expect([g.heightOf(-1), g.heightOf(3), g.heightOf(Number.NaN)]).toEqual([ROW_HEIGHT, ROW_HEIGHT, ROW_HEIGHT]);
  });
});
