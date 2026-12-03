import { describe, expect, it } from "vitest";
import { distributeFlexWidths, flexShares, resolveColumnWidth } from "./resolve-column-width";

describe("resolveColumnWidth", () => {
  it("uses the live override when present", () => {
    expect(resolveColumnWidth({ id: "a", header: "A", width: 100 }, 150)).toBe(150);
  });

  it("falls back to the def width, then 150", () => {
    expect(resolveColumnWidth({ id: "a", header: "A", width: 100 }, undefined)).toBe(100);
    expect(resolveColumnWidth({ id: "a", header: "A" }, undefined)).toBe(150);
  });

  it("clamps to min/max", () => {
    expect(resolveColumnWidth({ id: "a", header: "A", width: 10, minWidth: 50 }, undefined)).toBe(50);
    expect(resolveColumnWidth({ id: "a", header: "A", width: 500, maxWidth: 200 }, undefined)).toBe(200);
  });
});

describe("distributeFlexWidths", () => {
  it("passes through unchanged (same reference) when no column has flex", () => {
    const base = [100, 100];
    const result = distributeFlexWidths(base, [undefined, undefined], [Infinity, Infinity], 400);
    expect(result).toBe(base);
  });

  it("passes through unchanged when leftover is negative or zero", () => {
    const base = [100, 100];
    expect(distributeFlexWidths(base, [1, undefined], [Infinity, Infinity], 200)).toBe(base);
    expect(distributeFlexWidths(base, [1, undefined], [Infinity, Infinity], 150)).toBe(base);
  });

  it("splits leftover proportionally to flex", () => {
    // base 100+100=200, available 400 -> 200 leftover, flex 1:2 -> +66/+134 (per-edge rounded)
    const result = distributeFlexWidths([100, 100], [1, 2], [Infinity, Infinity], 400);
    expect(result[0]! + result[1]!).toBe(400);
    expect(result[1]).toBeGreaterThan(result[0]!);
    expect(result[0]).toBeCloseTo(167, 0);
    expect(result[1]).toBeCloseTo(233, 0);
  });

  it("clamps at maxWidth and redistributes the clipped excess to remaining flex columns", () => {
    // base 100+100+100=300, available 600 -> 300 leftover, equal flex 1:1:1 -> naive +100 each,
    // but column 0 caps at 120 (+20), so its unused +80 redistributes evenly to columns 1 and 2.
    const result = distributeFlexWidths([100, 100, 100], [1, 1, 1], [120, Infinity, Infinity], 600);
    expect(result[0]).toBe(120);
    expect(result[0]! + result[1]! + result[2]!).toBe(600);
    expect(result[1]).toBe(result[2]);
  });

  it("keeps every column at or below its maxWidth when the caps leave space free", () => {
    expect(distributeFlexWidths([100, 300, 80], [undefined, 1, undefined], [Infinity, 700, 90], 1500)).toEqual([100, 700, 80]);
    expect(distributeFlexWidths([100, 100], [1, 1], [150.5, 180], 1000)).toEqual([150, 180]);
  });

  it("never shrinks a column below its base width", () => {
    const result = distributeFlexWidths([100, 100], [1, undefined], [Infinity, Infinity], 350);
    expect(result[1]).toBe(100);
    expect(result[0]).toBeGreaterThanOrEqual(100);
  });

  it("rounds so the sum matches available exactly", () => {
    // 100+100+100=300 base, 301 available -> 1px leftover split three ways, per-edge must land exactly.
    const result = distributeFlexWidths([100, 100, 100], [1, 1, 1], [Infinity, Infinity, Infinity], 301);
    expect(result.reduce((a, b) => a + b, 0)).toBe(301);
  });

  it("a single flex column takes all the leftover", () => {
    const result = distributeFlexWidths([100, 100], [undefined, 1], [Infinity, Infinity], 500);
    expect(result[0]).toBe(100);
    expect(result[1]).toBe(400);
  });

  it("ignores zero/undefined flex columns during distribution", () => {
    const result = distributeFlexWidths([100, 100, 100], [0, undefined, 1], [Infinity, Infinity, Infinity], 500);
    expect(result[0]).toBe(100);
    expect(result[1]).toBe(100);
    expect(result[2]).toBe(300);
  });
});

describe("flex rounding", () => {
  it.each([
    [[100, 100], [1, undefined], [150.5, Infinity], 1000, [150, 100]],
    [[100, 100, 100], [1, 1, 1], [150.5, 180.5, 200.5], 2000, [150, 180, 200]],
  ])("never lets a fractional maxWidth grow a fixed column or pass a cap (%j)", (base, flexes, caps, available, expected) => {
    expect(distributeFlexWidths(base, flexes, caps, available)).toEqual(expected);
  });

  it("keeps every column edge within half a pixel of the exact share", () => {
    for (const [count, available] of [[6, 603], [8, 1366], [7, 1003]] as const) {
      const base = Array.from({ length: count }, () => 100);
      const measured = distributeFlexWidths(base, base.map(() => 1), base.map(() => Infinity), available);
      let edge = 0;
      measured.forEach((width, i) => {
        edge += width;
        expect(Math.abs(edge - (available / count) * (i + 1))).toBeLessThanOrEqual(0.5);
      });
      expect(edge).toBe(available);
    }
  });
});

describe("flexShares", () => {
  it("caps the server layout of a fractional maxWidth at the same whole pixel as the measured one", () => {
    expect(flexShares([100], [1], [150.5])!.cap).toBe(50);
  });

  const expectSameWidths = (base: number[], flexes: (number | undefined)[], maxWidths: number[]) => {
    const { shares, cap } = flexShares(base, flexes, maxWidths)!;
    const total = base.reduce((a, b) => a + b, 0);
    for (let available = 0; available <= 2000; available += 37) {
      const measured = distributeFlexWidths(base, flexes, maxWidths, available);
      const growth = Math.min(cap, Math.max(0, available - total));
      base.forEach((width, i) => expect(Math.abs(width + shares[i]! * growth - measured[i]!)).toBeLessThan(1));
    }
  };

  it("matches distributeFlexWidths within its rounding at every available width", () => {
    expectSameWidths([100, 300, 120, 80], [1, 2, 0.5, undefined], [Infinity, Infinity, Infinity, Infinity]);
  });

  it("caps a single growing column at its maxWidth like distributeFlexWidths", () => {
    expectSameWidths([100, 300, 80], [undefined, 1, undefined], [Infinity, 700, 90]);
  });

  it("is null when no column grows, or several grow and one has a maxWidth", () => {
    expect(flexShares([100, 100], [undefined, 0], [Infinity, Infinity])).toBeNull();
    expect(flexShares([100, 100], [1, 1], [400, Infinity])).toBeNull();
    expect(flexShares([100, 100], [1, undefined], [Infinity, 200])).toEqual({ shares: [1, 0], cap: Infinity });
  });
});

describe("a width or flex that is not finite", () => {
  it("falls back to the default width for NaN", async () => {
    const { resolveColumnWidth } = await import("./resolve-column-width");
    expect(resolveColumnWidth({ id: "a", width: Number.NaN } as never, undefined)).toBe(150);
    expect(resolveColumnWidth({ id: "a", minWidth: Number.NaN, maxWidth: Number.NaN } as never, undefined)).toBe(150);
  });

  it("ignores an Infinity flex", async () => {
    const { distributeFlexWidths } = await import("./resolve-column-width");
    expect(distributeFlexWidths([100, 100], [Number.POSITIVE_INFINITY, undefined], [Infinity, Infinity], 400)).toEqual([100, 100]);
  });
});

describe("one width sanitizer for min, max and width", () => {
  it("treats NaN, Infinity and negative minWidth as unset, and a 0 maxWidth as a cap", async () => {
    const { resolveColumnWidth, columnMaxWidth } = await import("./resolve-column-width");
    expect(resolveColumnWidth({ id: "a", width: 200, minWidth: Infinity } as never, undefined)).toBe(200);
    expect(resolveColumnWidth({ id: "a", width: 200, maxWidth: 0 } as never, undefined)).toBe(0);
    expect(columnMaxWidth({ id: "a", maxWidth: 0 } as never)).toBe(0);
    expect(columnMaxWidth({ id: "a", maxWidth: Number.NaN } as never)).toBe(Infinity);
    expect(columnMaxWidth({ id: "a", maxWidth: -5 } as never)).toBe(Infinity);
  });

  it("keeps every width finite when a flex column has a NaN maxWidth", async () => {
    const { resolveColumnWidth, columnMaxWidth, distributeFlexWidths } = await import("./resolve-column-width");
    const columns = [{ id: "a", flex: 1, maxWidth: Number.NaN }, { id: "b", width: 100 }] as never[];
    const widths = distributeFlexWidths(columns.map((c) => resolveColumnWidth(c, undefined)), [1, undefined], columns.map(columnMaxWidth), 500);
    expect(widths.every(Number.isFinite)).toBe(true);
  });
});
