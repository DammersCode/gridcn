/** Vertical layout of the data rows in view order, each with its open detail row. */
export type RowGeometry = {
  count: number;
  /** Px of all data rows and their open detail rows; equals `offsetOf(count)`. */
  total: number;
  /** The fixed row height, or null when rows differ. */
  uniform: number | null;
  /** Top edge of `viewRow` in px from data row 0; a row past the end gives `total` in variable mode. */
  offsetOf(viewRow: number): number;
  /** Height of `viewRow` in px, its open detail row included; a row outside `[0, count)` gives the fallback `rowHeight` in variable mode. */
  heightOf(viewRow: number): number;
  /** Px of the open detail row under `viewRow`; 0 when it is closed or outside `[0, count)`. */
  detailOf(viewRow: number): number;
  /** The 1-based row position of `viewRow` among the data rows and the open detail rows above it. */
  ariaIndexOf(viewRow: number): number;
  /** View row that contains `y`, clamped to `[0, count - 1]`; 0 when `count` is 0. A `y` inside a detail row gives the row it belongs to. */
  indexAt(y: number): number;
};

/** Px of the data part of `viewRow`, without its open detail row. */
export function dataHeightOf(geometry: RowGeometry, viewRow: number): number {
  return geometry.heightOf(viewRow) - geometry.detailOf(viewRow);
}

/** {@link variableGeometry} options. */
export type VariableGeometryOptions = {
  /** Lowest row height in px after rounding. Default 1. */
  floor?: number;
  /** Called for each height that is not a finite number >= 1, except `undefined` (a hole); that row takes `rowHeight`. */
  onInvalidHeight?: (viewRow: number, height: unknown) => void;
  /** Px of the open detail row under each view row, 0 when closed; rounded and capped at `MAX_ROW_HEIGHT_PX`. */
  detailOf?: (viewRow: number) => number;
};

export const MAX_ROW_HEIGHT_PX = 10_000;

/** Content height above which some rows are unreachable: below Firefox's element height limit of about 17.9 million px, with margin. */
export const BROWSER_HEIGHT_CAP_PX = 15_000_000;

export function exceedsBrowserCap(total: number): boolean {
  return total > BROWSER_HEIGHT_CAP_PX;
}

/** Arithmetic geometry for rows of one height; allocates no arrays. */
export function uniformGeometry(count: number, rowHeight: number): RowGeometry {
  return {
    count,
    total: count * rowHeight,
    uniform: rowHeight,
    offsetOf: (viewRow) => viewRow * rowHeight,
    heightOf: () => rowHeight,
    detailOf: () => 0,
    ariaIndexOf: (viewRow) => viewRow + 1,
    // `row > 0` is false for NaN, so a NaN `y` gives row 0.
    indexAt: rowHeight > 0 ? (y) => {
      const row = Math.floor(y / rowHeight);
      return row > 0 ? Math.max(0, Math.min(count - 1, row)) : 0;
    } : () => 0,
  };
}

/**
 * Prefix-sum geometry for rows of different heights. A height of `undefined` (a lazy hole) takes
 * `rowHeight`. Every height is rounded to whole px, since Chromium drifts from the prefix on
 * fractional grid tracks, and clamped to `[floor, MAX_ROW_HEIGHT_PX]`.
 */
export function variableGeometry(
  count: number,
  heightOf: (viewRow: number) => number | undefined,
  rowHeight: number,
  { floor = 1, onInvalidHeight, detailOf }: VariableGeometryOptions = {},
): RowGeometry {
  const minHeight = Number.isFinite(floor) && floor >= 1 ? Math.round(floor) : 1;
  const sanitize = (height: number) => Math.min(MAX_ROW_HEIGHT_PX, Math.max(minHeight, Math.round(height)));
  const fallback = sanitize(rowHeight);
  const prefix = new Float64Array(count + 1);
  const details = detailOf ? new Float64Array(count) : null;
  // Open detail rows above each view row, for `ariaIndexOf`.
  const openAbove = detailOf ? new Uint32Array(count + 1) : null;
  for (let i = 0; i < count; i++) {
    const raw: unknown = heightOf(i);
    let height = fallback;
    if (typeof raw === "number" && Number.isFinite(raw) && raw >= 1) {
      height = sanitize(raw);
    } else if (raw !== undefined) {
      onInvalidHeight?.(i, raw);
    }
    if (details) {
      const detail = detailOf!(i);
      const px = detail > 0 ? Math.min(MAX_ROW_HEIGHT_PX, Math.round(detail)) : 0;
      details[i] = px;
      height += px;
      openAbove![i + 1] = openAbove![i]! + (px > 0 ? 1 : 0);
    }
    prefix[i + 1] = prefix[i]! + height;
  }
  const total = prefix[count]!;
  return {
    count,
    total,
    uniform: null,
    offsetOf: (viewRow) => (viewRow > 0 ? (viewRow < count ? prefix[viewRow]! : total) : 0),
    heightOf: (viewRow) => (viewRow >= 0 && viewRow < count ? prefix[viewRow + 1]! - prefix[viewRow]! : fallback),
    detailOf: details ? (viewRow) => (viewRow >= 0 && viewRow < count ? details[viewRow]! : 0) : () => 0,
    ariaIndexOf: openAbove ? (viewRow) => viewRow + 1 + openAbove[Math.max(0, Math.min(count, viewRow))]! : (viewRow) => viewRow + 1,
    indexAt: (y) => {
      if (count === 0 || !(y > 0)) return 0;
      if (y >= total) return count - 1;
      // Largest row whose top is <= y.
      let lo = 0;
      let hi = count - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >>> 1;
        if (prefix[mid]! <= y) lo = mid;
        else hi = mid - 1;
      }
      return lo;
    },
  };
}
