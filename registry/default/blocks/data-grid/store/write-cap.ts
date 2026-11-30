import type { GridRect } from "../types";
import type { DataGridStoreState } from "./types";

/** Default of `maxWriteCells`: the paste cap. */
export const DEFAULT_MAX_WRITE_CELLS = 200_000;

/** The cells of `rects` together; overlapping rects count once per rect, as their writes do. */
export function rectsArea(rects: readonly GridRect[]): number {
  let cells = 0;
  for (const rect of rects) cells += rect.width * rect.height;
  return cells;
}

/** The development warning for a Delete or fill of `cells` cells over `maxWriteCells`, or `null` when it fits. */
export function writeCapRefusal(s: Pick<DataGridStoreState, "maxWriteCells">, action: "Delete" | "fill", cells: number): string | null {
  const max = s.maxWriteCells ?? DEFAULT_MAX_WRITE_CELLS;
  return cells > max ? `${action} changed nothing: it covers ${cells} cells, more than maxWriteCells (${max}). Select fewer cells, or raise maxWriteCells.` : null;
}
