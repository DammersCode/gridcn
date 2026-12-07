import { vi, describe, expect, it } from "vitest";
import { baseVirtual, createScrollScaler, type ScrollExtent } from "./scroll-extent";

// enumerating every case takes seconds under coverage in a full run
vi.setConfig({ testTimeout: 60_000 });

const element = { scrollTop: 0, addEventListener: () => {}, removeEventListener: () => {} } as unknown as HTMLElement;
const REAL_MAX = 300;
const extents: ScrollExtent[] = [300, 301, 450, 1_000, 30_000].map((virtualMax) => ({ realMax: REAL_MAX, virtualMax, viewport: 40 }));

describe("a content target next to an end of a scaled range", () => {
  it("reads back as the end: 5 px at 100 content px per real px lands on real 0, which is the top", () => {
    const extent: ScrollExtent = { realMax: 300, virtualMax: 30_000, viewport: 40 };
    const scaler = createScrollScaler(element);
    expect(scaler.toReal(5, extent)).toBe(0);
    expect(scaler.read(0, extent)).toBe(0);
  });
});

describe("scaled scroll range (every real px of a 300 px range, every content px of ranges up to 100x)", () => {
  it.each(extents)("baseVirtual maps the ends exactly and never moves backward ($virtualMax px)", (extent) => {
    expect(baseVirtual(0, extent)).toBe(0);
    expect(baseVirtual(REAL_MAX, extent)).toBe(extent.virtualMax);
    for (let real = 0; real < REAL_MAX; real++) expect(baseVirtual(real + 1, extent)).toBeGreaterThanOrEqual(baseVirtual(real, extent));
  });

  it.each(extents)("a read after toReal returns the target, or the end of the range for a target within half a real px of it ($virtualMax px)", (extent) => {
    const gain = extent.virtualMax / extent.realMax;
    let snapped = 0;
    for (let target = 0; target <= extent.virtualMax; target++) {
      const scaler = createScrollScaler(element);
      const real = scaler.toReal(target, extent);
      const read = scaler.read(real, extent);
      if (read === target) continue;
      snapped++;
      const end = real <= 0 ? 0 : extent.virtualMax;
      if (read !== end || Math.abs(target - end) > gain / 2) throw new Error(`target ${target} read back as ${read}`);
    }
    // a 1:1 range has no target between two real px
    if (gain === 1) expect(snapped).toBe(0);
    else if (gain > 2) expect(snapped).toBeGreaterThan(0);
  });
});
