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
type VariableGeometryOptions = {
  /** Px of the open detail row under each view row, 0 when closed; rounded and capped at `MAX_ROW_HEIGHT_PX`. */
  detailOf?: ((viewRow: number) => number) | undefined;
  /** Rows outside `[from, to]` (valid view rows) keep the layout of `prev`, shifted by the change in between. A `prev` of another row count or `detailOf` presence is ignored. */
  reuse?: { prev: RowGeometry; from: number; to: number } | undefined;
};

type Parts = { prefix: Float64Array; details: Float64Array | null; openAbove: Uint32Array | null };
const partsOf = new WeakMap<RowGeometry, Parts>();

/** How many view rows of a variable geometry have an open detail row. */
export function openDetailCount(geometry: RowGeometry): number {
  return partsOf.get(geometry)?.openAbove?.[geometry.count] ?? 0;
}

export const MAX_ROW_HEIGHT_PX = 10_000;

/** Content height above which the root scales the scroll range: below the Firefox element height limit of about 17.9 million px, with margin. */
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
 * fractional grid tracks, and clamped to `[1, MAX_ROW_HEIGHT_PX]`. A height that is not a finite number >= 1 takes `rowHeight`.
 */
export function variableGeometry(
  count: number,
  heightOf: (viewRow: number) => number | undefined,
  rowHeight: number,
  { detailOf, reuse }: VariableGeometryOptions = {},
): RowGeometry {
  const sanitize = (height: number) => Math.min(MAX_ROW_HEIGHT_PX, Math.max(1, Math.round(height)));
  const fallback = sanitize(rowHeight);
  const prefix = new Float64Array(count + 1);
  const details = detailOf ? new Float64Array(count) : null;
  // Open detail rows above each view row, for `ariaIndexOf`.
  const openAbove = detailOf ? new Uint32Array(count + 1) : null;
  const before = reuse && partsOf.get(reuse.prev);
  const reused = before && reuse.prev.count === count && (before.details !== null) === (detailOf !== undefined) ? before : null;
  const from = reused ? reuse!.from : 0;
  const to = reused ? reuse!.to : count - 1;
  if (reused) {
    prefix.set(reused.prefix.subarray(0, from + 1));
    details?.set(reused.details!.subarray(0, from));
    openAbove?.set(reused.openAbove!.subarray(0, from + 1));
  }
  for (let i = from; i <= to; i++) {
    const raw: unknown = heightOf(i);
    let height = fallback;
    if (typeof raw === "number" && Number.isFinite(raw) && raw >= 1) height = sanitize(raw);
    if (details) {
      const detail = detailOf!(i);
      const px = detail > 0 ? Math.min(MAX_ROW_HEIGHT_PX, Math.round(detail)) : 0;
      details[i] = px;
      height += px;
      openAbove![i + 1] = openAbove![i]! + (px > 0 ? 1 : 0);
    }
    prefix[i + 1] = prefix[i]! + height;
  }
  if (reused && to < count - 1) {
    const shift = prefix[to + 1]! - reused.prefix[to + 1]!;
    details?.set(reused.details!.subarray(to + 1), to + 1);
    for (let i = to + 2; i <= count; i++) prefix[i] = reused.prefix[i]! + shift;
    if (openAbove) {
      const openShift = openAbove[to + 1]! - reused.openAbove![to + 1]!;
      for (let i = to + 2; i <= count; i++) openAbove[i] = reused.openAbove![i]! + openShift;
    }
  }
  const total = prefix[count]!;
  const geometry: RowGeometry = {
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
  partsOf.set(geometry, { prefix, details, openAbove });
  return geometry;
}
