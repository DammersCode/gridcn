import type { GridRect } from "../types";

/** Default of `maxWriteCells`: the paste cap. */
export const DEFAULT_MAX_WRITE_CELLS = 200_000;

/** The cap a `maxWriteCells` prop sets; a value that is not a number >= 0, such as `NaN`, takes the default. */
export function resolveMaxWriteCells(maxWriteCells: number | undefined): number {
  return typeof maxWriteCells === "number" && maxWriteCells >= 0 ? maxWriteCells : DEFAULT_MAX_WRITE_CELLS;
}

/** The cells of `rects` together; overlapping rects count once per rect, as their writes do. */
export function rectsArea(rects: readonly GridRect[]): number {
  let cells = 0;
  for (const rect of rects) cells += rect.width * rect.height;
  return cells;
}
