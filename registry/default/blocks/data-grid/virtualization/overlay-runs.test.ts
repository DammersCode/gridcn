import { describe, expect, it } from "vitest";
import { rowTracksOf, splitRectAtDetails } from "./overlay-runs";
import { uniformGeometry, variableGeometry } from "./row-geometry";

const DETAIL = 120;
const withOpen = (count: number, open: readonly number[]) => variableGeometry(count, () => 36, 36, { detailOf: (row) => (open.includes(row) ? DETAIL : 0) });
const rect = (y: number, height: number) => ({ x: 1, y, width: 2, height });
/** The placement overlays wrote before detail rows existed. */
const oldTracks = (y: number, height: number, origin: number) => ({ gridRowStart: y - origin + 1, gridRowEnd: y + height - origin + 1 });

describe("splitRectAtDetails", () => {
  it.each([
    ["uniform rows", uniformGeometry(10, 36)],
    ["variable rows without details", variableGeometry(10, (row) => 30 + row, 36)],
    ["open rows outside the rect", withOpen(10, [0, 6])],
  ])("returns null for %s, so the overlay keeps its single rect", (_name, geometry) => {
    expect(splitRectAtDetails(rect(1, 5), geometry)).toBeNull();
  });

  it("returns null for an empty rect", () => {
    expect(splitRectAtDetails(rect(2, 0), withOpen(10, [2]))).toBeNull();
  });

  it.each([
    { open: [2], y: 1, height: 3, pieces: [[1, 2], [3, 1]] },
    { open: [1], y: 1, height: 3, pieces: [[1, 1], [2, 2]] },
    { open: [3], y: 1, height: 3, pieces: [[1, 3]] },
    { open: [1, 2, 3], y: 1, height: 3, pieces: [[1, 1], [2, 1], [3, 1]] },
    { open: [2, 4], y: 1, height: 5, pieces: [[1, 2], [3, 2], [5, 1]] },
    { open: [2], y: 2, height: 1, pieces: [[2, 1]] },
    { open: [9], y: 8, height: 2, pieces: [[8, 2]] },
  ])("cuts after each open row: open $open over [$y, +$height)", ({ open, y, height, pieces }) => {
    expect(splitRectAtDetails(rect(y, height), withOpen(10, open))).toEqual(pieces.map(([py, ph]) => rect(py!, ph!)));
  });
});

describe("rowTracksOf", () => {
  it("gives the old placement, and no margin key, when no row is open", () => {
    for (const geometry of [uniformGeometry(500, 36), withOpen(500, [0])]) {
      const tracks = rowTracksOf(rect(300, 4), geometry, 250);
      expect(tracks).toStrictEqual([oldTracks(300, 4, 250)]);
      expect(JSON.stringify(tracks[0])).toBe(JSON.stringify(oldTracks(300, 4, 250)));
    }
  });

  it("leaves out the open detail under the last row of each piece", () => {
    expect(rowTracksOf(rect(4, 3), withOpen(20, [5]), 3)).toStrictEqual([
      { gridRowStart: 2, gridRowEnd: 4, marginBlockEnd: DETAIL },
      { gridRowStart: 4, gridRowEnd: 5 },
    ]);
  });

  it("ends a range on an open last row at its data bottom", () => {
    expect(rowTracksOf(rect(18, 2), withOpen(20, [19]), 0)).toStrictEqual([{ gridRowStart: 19, gridRowEnd: 21, marginBlockEnd: DETAIL }]);
  });

  it("gives a one-row rect on an open row one track with the margin", () => {
    expect(rowTracksOf(rect(5, 1), withOpen(20, [5]), 0)).toStrictEqual([{ gridRowStart: 6, gridRowEnd: 7, marginBlockEnd: DETAIL }]);
  });

  it("places nothing for an empty rect", () => {
    expect(rowTracksOf(rect(5, 0), withOpen(20, [5]), 0)).toEqual([]);
  });
});
