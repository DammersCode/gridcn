import type { GridRect } from "../types";
import type { RowGeometry } from "./row-geometry";

/** The grid-row placement of one overlay piece: its lines from the grid origin, and the open detail px it leaves out at its end. */
export type RowTrack = {
  /** The first grid line of the piece, counted from the rows canvas origin. */
  gridRowStart: number;
  /** The grid line after the last row of the piece. */
  gridRowEnd: number;
  /** Px of the open detail row at the end of the piece that it leaves out; unset when none. */
  marginBlockEnd?: number | undefined;
};

/** The pieces of `rect` cut after each open row in it, or null when no row of it is open. */
export function splitRectAtDetails(rect: GridRect, geometry: RowGeometry): GridRect[] | null {
  const end = rect.y + rect.height;
  // ariaIndexOf counts the open rows above a row, so a range without one spans exactly its height.
  if (rect.height <= 0 || geometry.uniform !== null || geometry.ariaIndexOf(end) - geometry.ariaIndexOf(rect.y) === rect.height) return null;
  const pieces: GridRect[] = [];
  let y = rect.y;
  for (let row = rect.y; row < end; row++) {
    if (row < end - 1 && geometry.detailOf(row) === 0) continue;
    pieces.push({ ...rect, y, height: row + 1 - y });
    y = row + 1;
  }
  return pieces;
}

/** The open detail px under the last row of `rect`: an overlay piece leaves it out to end at the data bottom. */
export function detailBelow(rect: GridRect, geometry: RowGeometry): number {
  return geometry.detailOf(rect.y + rect.height - 1);
}

/** The {@link RowTrack}s of `rect` placed from `gridOrigin`: one per run of data tracks; none for an empty rect. */
export function rowTracksOf(rect: GridRect, geometry: RowGeometry, gridOrigin: number): RowTrack[] {
  if (rect.height <= 0) return [];
  const pieces = splitRectAtDetails(rect, geometry);
  if (!pieces) {
    const track: RowTrack = { gridRowStart: rect.y - gridOrigin + 1, gridRowEnd: rect.y + rect.height - gridOrigin + 1 };
    const detail = detailBelow(rect, geometry);
    return [detail > 0 ? { ...track, marginBlockEnd: detail } : track];
  }
  return pieces.map((piece) => {
    const track: RowTrack = { gridRowStart: piece.y - gridOrigin + 1, gridRowEnd: piece.y + piece.height - gridOrigin + 1 };
    const detail = detailBelow(piece, geometry);
    if (detail > 0) track.marginBlockEnd = detail;
    return track;
  });
}
