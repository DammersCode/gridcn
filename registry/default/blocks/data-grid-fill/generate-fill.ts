import type { GridRect } from "@/registry/default/blocks/data-grid/data-grid";
import { detectSeries, type SeriesDescriptor } from "./detect-series";
import { at } from "@/registry/default/blocks/data-grid/data-grid-sdk-shared";
// file-local declaration, so the literal below typechecks in consumers without @types/node
declare const process: { env: { NODE_ENV?: string | undefined } };

const warnedDetectors = new WeakSet<object>();

/** Direction a fill drag or extrapolation extends in. */
export type FillDirection = "up" | "down" | "left" | "right";

/** Options for {@link generateFill}. */
export type GenerateFillOptions = {
  /** Forces modulo tiling even when a series is detected; the fill handle sets it when Alt (Option) is held at release. */
  forceCopy?: boolean | undefined;
  /**
   * Series detector replacing the built-in `detectSeries` (arithmetic, zero-padded,
   * prefix+number). Called per source row/column along the fill axis; `null` falls back to
   * tiling.
   */
  detect?: ((values: readonly string[]) => SeriesDescriptor | null) | undefined;
};

function directionAxis(direction: FillDirection): "vertical" | "horizontal" {
  return direction === "up" || direction === "down" ? "vertical" : "horizontal";
}

function fillCell(
  source: string[][],
  series: (SeriesDescriptor | null)[],
  axis: "vertical" | "horizontal",
  absCol: number,
  absRow: number,
  srcW: number,
  srcH: number
): string {
  if (axis === "vertical") {
    const s = series[absCol];
    // absRow is already source-relative (0 = source's first row), so it doubles as the series index
    if (s) return s.extrapolate(absRow);
    const wrappedRow = ((absRow % srcH) + srcH) % srcH;
    // source is rectangular (srcH x srcW) by contract; wrappedRow/absCol are both in-bounds mod srcH/srcW
    return at(at(source, wrappedRow), absCol);
  }
  const s = series[absRow];
  if (s) return s.extrapolate(absCol);
  const wrappedCol = ((absCol % srcW) + srcW) % srcW;
  return at(at(source, absRow), wrappedCol);
}

/**
 * Generates fill values for `target` (a rect relative to `source`'s own
 * top-left, i.e. `target.x/y` can be negative for up/left fills or `>=
 * source width/height` for down/right fills) by extending `source` in
 * `direction`. Vertical fills detect a series per source column; horizontal
 * fills detect a series per source row. `forceCopy` or an undetected series
 * falls back to modulo tiling, wrapping so an upward/leftward fill tiles from
 * the far edge of the source.
 */
export function generateFill(
  source: string[][],
  target: GridRect,
  direction: FillDirection,
  opts: GenerateFillOptions = {}
): string[][] {
  const srcH = source.length;
  const srcW = source[0]?.length ?? 0;
  const axis = directionAxis(direction);
  const forceCopy = opts.forceCopy === true;
  const detectOwn = opts.detect ?? detectSeries;
  const detect = (values: readonly string[]): SeriesDescriptor | null => {
    const series = detectOwn(values);
    if (!(typeof series === "object" && series !== null && "then" in series && typeof series.then === "function")) return series;
    if (process.env.NODE_ENV !== "production" && !warnedDetectors.has(detectOwn)) {
      warnedDetectors.add(detectOwn);
      console.warn("[data-grid-fill] detectSeries returned a promise, so the fill copies the values. Return the series synchronously.");
    }
    return null;
  };

  // source is rectangular (srcH x srcW) by contract, so row/col indices below are always in-bounds
  const series: (SeriesDescriptor | null)[] =
    axis === "vertical"
      ? Array.from({ length: srcW }, (_, col) =>
          forceCopy ? null : detect(Array.from({ length: srcH }, (_, row) => at(at(source, row), col)))
        )
      : Array.from({ length: srcH }, (_, row) => (forceCopy ? null : detect(at(source, row))));

  const result: string[][] = [];
  for (let row = 0; row < target.height; row++) {
    const absRow = target.y + row;
    const rowValues: string[] = [];
    for (let col = 0; col < target.width; col++) {
      const absCol = target.x + col;
      rowValues.push(fillCell(source, series, axis, absCol, absRow, srcW, srcH));
    }
    result.push(rowValues);
  }
  return result;
}
