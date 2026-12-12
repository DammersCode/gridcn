import type { RowGeometry } from "./row-geometry";
import { MAX_RENDERED_ROWS } from "./use-row-window";

/** Rows the trailing grid origin lags behind the window, and the margin a parked active row keeps from it. */
export const GRID_ORIGIN_MARGIN_ROWS = 96;

/** Lines a row can use from the grid origin: the 192-row origin lag, the 96-row active-row extension, and the window. */
export const MAX_ROW_TRACKS = 3 * GRID_ORIGIN_MARGIN_ROWS + MAX_RENDERED_ROWS;

/** The canvas `gridTemplateRows` for variable heights: one whole-px track per view row from `gridOrigin`. */
export function rowTrackTemplate(geometry: RowGeometry, gridOrigin: number, maxTracks = MAX_ROW_TRACKS): string | undefined {
  const end = Math.min(geometry.count, gridOrigin + maxTracks);
  if (end <= gridOrigin) return undefined;
  const tracks = new Array<string>(end - gridOrigin);
  for (let i = gridOrigin; i < end; i++) tracks[i - gridOrigin] = `${geometry.heightOf(i)}px`;
  return tracks.join(" ");
}
