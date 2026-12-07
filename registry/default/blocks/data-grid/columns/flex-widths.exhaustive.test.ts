import { vi, describe, expect, it } from "vitest";
import { clampColumnWidth, distributeFlexWidths, MIN_COLUMN_WIDTH } from "./resolve-column-width";

// enumerating every case takes seconds under coverage in a full run
vi.setConfig({ testTimeout: 60_000 });

function tuples<T>(items: readonly T[], length: number): T[][] {
  return length === 0 ? [[]] : tuples(items, length - 1).flatMap((head) => items.map((item) => [...head, item]));
}

const sum = (values: readonly number[]) => values.reduce((a, b) => a + b, 0);

describe("distributeFlexWidths (3 columns over 2 base widths, 3 flex values and 2 caps, every viewport px from 100 to 260)", () => {
  it("fills the viewport in whole px up to the caps, never shrinks a column, and leaves a fixed column alone", () => {
    const columns = [40, 55].flatMap((base) => [undefined, 1, 3].flatMap((flex) => [Number.POSITIVE_INFINITY, 70].map((max) => ({ base, flex, max }))));
    let calls = 0;
    for (const layout of tuples(columns, 3)) {
      const bases = layout.map((column) => column.base);
      const flexes = layout.map((column) => column.flex);
      const maxes = layout.map((column) => column.max);
      const room = sum(layout.map((column) => (column.flex === undefined ? column.base : column.max)));
      for (let available = 100; available <= 260; available++) {
        const widths = distributeFlexWidths(bases, flexes, maxes, available);
        const label = `${JSON.stringify(layout)} in ${available}`;
        calls++;
        widths.forEach((width, i) => {
          const column = layout[i];
          if (!column || !Number.isInteger(width) || width < column.base || width > column.max || (column.flex === undefined && width !== column.base)) throw new Error(`${label}: ${widths}`);
        });
        if (sum(widths) !== Math.max(sum(bases), Math.min(available, room))) throw new Error(`${label}: ${widths}`);
      }
    }
    expect(calls).toBe(12 ** 3 * 161);
  });
});

describe("clampColumnWidth (every width from -10 to 400 px against 4 min and 4 max widths)", () => {
  it("lands in [max(32, minWidth), maxWidth] and clamps a clamped width to itself", () => {
    for (const minWidth of [undefined, 0, 50, 120]) {
      for (const maxWidth of [undefined, 40, 100, 300]) {
        const column = { id: "a", header: "A", minWidth, maxWidth };
        const floor = Math.max(MIN_COLUMN_WIDTH, minWidth ?? 0);
        const ceiling = maxWidth ?? Number.POSITIVE_INFINITY;
        for (let width = -10; width <= 400; width++) {
          const clamped = clampColumnWidth(column, width);
          // a maxWidth below the floor wins over it
          expect(clamped).toBe(Math.min(ceiling, Math.max(floor, width)));
          expect(clampColumnWidth(column, clamped)).toBe(clamped);
        }
      }
    }
  });
});
