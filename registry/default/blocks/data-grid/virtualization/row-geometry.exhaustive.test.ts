import { vi, describe, expect, it } from "vitest";
import { rowTracksOf, splitRectAtDetails } from "./overlay-runs";
import { openDetailCount, uniformGeometry, variableGeometry, type RowGeometry } from "./row-geometry";

// enumerating every case takes seconds under coverage in a full run
vi.setConfig({ testTimeout: 60_000 });

type Row = { height: number | undefined; detail: number };

const ROW_HEIGHT = 36;
const ROW_STATES: Row[] = [
  { height: 20, detail: 0 },
  { height: 40, detail: 0 },
  { height: 20, detail: 30 },
  { height: 40, detail: 30 },
  { height: undefined, detail: 0 },
];

function tuples<T>(items: readonly T[], length: number): T[][] {
  return length === 0 ? [[]] : tuples(items, length - 1).flatMap((head) => items.map((item) => [...head, item]));
}

const build = (rows: readonly Row[], reuse?: { prev: RowGeometry; from: number; to: number }) =>
  variableGeometry(rows.length, (i) => rows[i]?.height, ROW_HEIGHT, { detailOf: (i) => rows[i]?.detail ?? 0, reuse });

/** Every answer of a geometry, for rows and offsets inside and one step outside it. */
function observed(geometry: RowGeometry) {
  const rows = Array.from({ length: geometry.count + 3 }, (_, i) => i - 1);
  const ys = rows.flatMap((row) => [geometry.offsetOf(row) - 1, geometry.offsetOf(row), geometry.offsetOf(row) + 1]);
  return {
    count: geometry.count,
    total: geometry.total,
    open: openDetailCount(geometry),
    offsets: rows.map((row) => geometry.offsetOf(row)),
    heights: rows.map((row) => geometry.heightOf(row)),
    details: rows.map((row) => geometry.detailOf(row)),
    aria: rows.map((row) => geometry.ariaIndexOf(row)),
    indexAt: ys.map((y) => geometry.indexAt(y)),
  };
}

describe("variableGeometry (every layout of up to 4 rows over 5 row states; reuse over 4 of them)", () => {
  it("has the offsets, heights, details, and aria indices of a plain running sum", () => {
    for (let count = 0; count <= 4; count++) {
      for (const rows of tuples(ROW_STATES, count)) {
        const geometry = build(rows);
        let top = 0;
        let open = 0;
        rows.forEach((row, i) => {
          const height = (row.height ?? ROW_HEIGHT) + row.detail;
          expect(geometry.offsetOf(i)).toBe(top);
          expect(geometry.heightOf(i)).toBe(height);
          expect(geometry.detailOf(i)).toBe(row.detail);
          expect(geometry.ariaIndexOf(i)).toBe(i + 1 + open);
          top += height;
          if (row.detail > 0) open++;
        });
        expect(geometry.total).toBe(top);
        expect(geometry.offsetOf(count)).toBe(top);
        expect(openDetailCount(geometry)).toBe(open);
      }
    }
  });

  it("a build that reuses the rows outside [from, to] answers as a full build does, for every window and every change inside it", () => {
    const count = 4;
    let cases = 0;
    const states = ROW_STATES.slice(1);
    for (const before of tuples(states, count)) {
      const prev = build(before);
      for (let from = 0; from < count; from++) {
        for (let to = from; to < count; to++) {
          for (const changed of tuples(states, to - from + 1)) {
            const after = [...before.slice(0, from), ...changed, ...before.slice(to + 1)];
            if (JSON.stringify(observed(build(after, { prev, from, to }))) !== JSON.stringify(observed(build(after)))) {
              throw new Error(`reuse differs: ${JSON.stringify(before)} -> ${JSON.stringify(after)} in [${from}, ${to}]`);
            }
            cases++;
          }
        }
      }
    }
    expect(cases).toBe(256 * (4 * 4 + 3 * 16 + 2 * 64 + 256));
  });
});

describe("variableGeometry without detail rows (every layout of 4 rows over two heights and a hole)", () => {
  it("a build that reuses the rows outside [from, to] answers as a full build does", () => {
    const heights = [20, 40, undefined];
    const plain = (rows: readonly (number | undefined)[], reuse?: { prev: RowGeometry; from: number; to: number }) => variableGeometry(rows.length, (i) => rows[i], ROW_HEIGHT, { reuse });
    let cases = 0;
    for (const before of tuples(heights, 4)) {
      const prev = plain(before);
      for (let from = 0; from < 4; from++) {
        for (let to = from; to < 4; to++) {
          for (const changed of tuples(heights, to - from + 1)) {
            const after = [...before.slice(0, from), ...changed, ...before.slice(to + 1)];
            if (JSON.stringify(observed(plain(after, { prev, from, to }))) !== JSON.stringify(observed(plain(after)))) throw new Error(`reuse differs: ${before} -> ${after} in [${from}, ${to}]`);
            cases++;
          }
        }
      }
    }
    expect(cases).toBe(81 * (4 * 3 + 3 * 9 + 2 * 27 + 81));
  });
});

describe("indexAt and offsetOf agree (every layout of up to 5 rows with heights 1, 2 and 5, every half px)", () => {
  it("indexAt(y) is the one row with offsetOf(row) <= y < offsetOf(row + 1), clamped at both ends", () => {
    for (let count = 1; count <= 5; count++) {
      for (const heights of tuples([1, 2, 5], count)) {
        const geometry = variableGeometry(count, (i) => heights[i], ROW_HEIGHT);
        for (let y = -1; y <= geometry.total + 1; y += 0.5) {
          const row = geometry.indexAt(y);
          const inside = geometry.offsetOf(row) <= y && y < geometry.offsetOf(row + 1);
          const clamped = (y < 0 && row === 0) || (y >= geometry.total && row === count - 1);
          if (!inside && !clamped) throw new Error(`heights ${heights}: y ${y} gave row ${row}`);
        }
      }
    }
  });

  it("the uniform geometry resolves the top, the middle, and the last fraction of a px of a row to that row, also for a fractional row height", () => {
    const count = 300_000;
    // the first 3,000 rows, and the rows where y / rowHeight rounds up across a row top
    const rows = [...Array.from({ length: 3_000 }, (_, i) => i), ...[131_075, 131_077, 196_607, 262_146, 288_769].flatMap((row) => [row - 1, row, row + 1])];
    for (const rowHeight of [1, 16, 28, 36, 44, 17.9, 22.7, 24.3, 28.8, 33.33, 33.6, 36.5, 40.1]) {
      const geometry = uniformGeometry(count, rowHeight);
      for (const row of rows) {
        for (const y of [geometry.offsetOf(row), geometry.offsetOf(row) + rowHeight / 2, geometry.offsetOf(row + 1) - 1e-9]) {
          const found = geometry.indexAt(y);
          if (!(geometry.offsetOf(found) <= y && y < geometry.offsetOf(found + 1))) throw new Error(`rowHeight ${rowHeight}: y ${y} gave row ${found}`);
        }
      }
    }
  });
});

describe("overlay pieces (every layout of 4 rows with open and closed details, every rect)", () => {
  it("split a rect into pieces that cover its rows once, in order, each ending at an open row or at the rect's end", () => {
    for (const rows of tuples(ROW_STATES.slice(0, 4), 4)) {
      const geometry = build(rows);
      for (let y = 0; y < 4; y++) {
        for (let height = 1; y + height <= 4; height++) {
          const rect = { x: 0, y, width: 1, height };
          const pieces = splitRectAtDetails(rect, geometry);
          const openInside = rows.slice(y, y + height).some((row) => row.detail > 0);
          if (!openInside) expect(pieces).toBeNull();
          const covered = (pieces ?? [rect]).flatMap((piece) => Array.from({ length: piece.height }, (_, i) => piece.y + i));
          expect(covered).toEqual(Array.from({ length: height }, (_, i) => y + i));
          for (const piece of pieces ?? []) {
            const last = piece.y + piece.height - 1;
            expect(last === y + height - 1 || (rows[last]?.detail ?? 0) > 0).toBe(true);
            for (let row = piece.y; row < last; row++) expect(rows[row]?.detail).toBe(0);
          }
          const tracks = rowTracksOf(rect, geometry, 0);
          expect(tracks.map((track) => track.marginBlockEnd ?? 0)).toEqual((pieces ?? [rect]).map((piece) => rows[piece.y + piece.height - 1]?.detail ?? 0));
        }
      }
    }
  });
});
