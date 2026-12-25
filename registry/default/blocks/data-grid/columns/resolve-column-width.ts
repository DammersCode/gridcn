import type { AnyColumnDef } from "../store";
import { at } from "../lib/typed";

/** Absolute floor for any column width: a runaway drag or a zero/negative `minWidth` can never collapse a column to unusable. */
export const MIN_COLUMN_WIDTH = 32;

/** The width of a column without `width`. */
export const DEFAULT_COLUMN_WIDTH = 150;

const isFlex = (flex: number | undefined): flex is number => flex !== undefined && flex > 0 && flex !== Infinity;

/** A width that is a finite number >= 0, else `fallback`: the one rule for `width`, `minWidth` and `maxWidth`. */
const usableWidth = (width: number | undefined, fallback: number): number => (width !== undefined && Number.isFinite(width) && width >= 0 ? width : fallback);

/** The `maxWidth` of a column, `Infinity` when it is unset or not a finite number >= 0. */
export const columnMaxWidth = (column: AnyColumnDef): number => usableWidth(column.maxWidth, Number.POSITIVE_INFINITY);

/** The saved width of a column; an own-key read, so a column id such as `__proto__` never reads `Object.prototype`. */
export function savedColumnWidth(widths: Record<string, number>, columnId: string): number | undefined {
  return Object.hasOwn(widths, columnId) ? widths[columnId] : undefined;
}

/**
 * Resolves a column's rendered width in px: live override, else def `width`, else the 150px
 * default, clamped by min/max. The clamp here covers the RENDERED width; programmatic writes go
 * through {@link clampColumnWidth}, which adds the 32px floor on top of `minWidth`.
 */
export function resolveColumnWidth(column: AnyColumnDef, override: number | undefined): number {
  const base = usableWidth(override ?? column.width, DEFAULT_COLUMN_WIDTH);
  return Math.min(Math.max(base, usableWidth(column.minWidth, 0)), columnMaxWidth(column));
}

/** Clamps `width` into the column's legal range `[max(MIN_COLUMN_WIDTH, minWidth), maxWidth]` — the one clamp the resize gesture and the store actions share. */
export function clampColumnWidth(column: AnyColumnDef, width: number): number {
  return resolveColumnWidth(column, Math.max(width, MIN_COLUMN_WIDTH));
}

/**
 * Each column's share of the growth, so `base + share * min(cap, leftover)` matches {@link distributeFlexWidths}
 * up to its whole-px rounding: lets CSS grow the flex columns before the viewport is measured. `cap` is the room
 * of a single growing column below its `maxWidth`. Null when no column grows, or when CSS cannot follow the
 * result: a `maxWidth` among several growing columns (a capped share moves on).
 */
export function flexShares(baseWidths: number[], flexes: (number | undefined)[], maxWidths: number[]): { shares: number[]; cap: number } | null {
  let total = 0;
  let count = 0;
  let cap = Number.POSITIVE_INFINITY;
  for (let i = 0; i < flexes.length; i++) {
    const flex = flexes[i];
    if (!isFlex(flex)) continue;
    total += flex;
    count += 1;
    if (Number.isFinite(maxWidths[i])) cap = Math.floor(at(maxWidths, i)) - at(baseWidths, i);
  }
  if (total === 0 || (count > 1 && Number.isFinite(cap))) return null;
  return { shares: flexes.map((flex) => (isFlex(flex) ? flex / total : 0)), cap };
}

/**
 * Grows `baseWidths` to fill positive leftover viewport space, proportional to `flexes`
 * (standard flexbox grow resolution: distribute leftover proportionally, clamp at maxWidth,
 * drop clamped columns from the active set and redistribute their unused share among the rest,
 * iterate until stable). Columns with no/zero flex, or every column when leftover <= 0, keep
 * their base width — a flex column never shrinks below it. Returns `baseWidths` unchanged (same
 * reference) when there's nothing to distribute, a cheap bail for the common non-flex grid.
 */
export function distributeFlexWidths(
  baseWidths: number[],
  flexes: (number | undefined)[],
  maxWidths: number[],
  available: number,
): number[] {
  const totalBase = baseWidths.reduce((a, b) => a + b, 0);
  const totalLeftover = available - totalBase;
  const flexIndices = flexes.reduce<number[]>((acc, f, i) => {
    if (isFlex(f)) acc.push(i);
    return acc;
  }, []);
  if (totalLeftover <= 0 || flexIndices.length === 0) return baseWidths;

  // exact/widths/floors/result/order below all index by i, which ranges over flexIndices/active —
  // positions derived from flexes/baseWidths, so every indexed access here is in-bounds by construction.
  const exact = baseWidths.slice(); // fractional target width per column, refined each pass
  let active = flexIndices.slice();
  const flexOf = flexes.map((flex) => (isFlex(flex) ? flex : 0));
  let remainingLeftover = totalLeftover;
  while (active.length > 0 && remainingLeftover > 1e-9) {
    const totalFlex = active.reduce((sum, i) => sum + at(flexOf, i), 0);
    const stillActive: number[] = [];
    let clampedAway = 0;
    for (const i of active) {
      const share = (remainingLeftover * at(flexOf, i)) / totalFlex;
      const uncapped = at(exact, i) + share;
      // whole px: the fraction of a cap goes to the other flex columns, so rounding never passes a cap or grows a fixed column
      const capped = Math.min(uncapped, Math.floor(at(maxWidths, i)));
      clampedAway += uncapped - capped;
      exact[i] = capped;
      if (capped < uncapped) continue; // hit its maxWidth — leaves the active set
      stillActive.push(i);
    }
    if (clampedAway <= 1e-9) break; // nothing clamped this pass — fully distributed, stop
    remainingLeftover = clampedAway;
    active = stillActive;
  }

  // Whole px (templates are whole px), rounded per column edge, so no edge is more than half a px off the CSS shares of the first paint.
  let exactEdge = 0;
  let edge = 0;
  const result = exact.map((width, i) => {
    exactEdge += width;
    const rounded = Math.round(exactEdge) - edge;
    // a column at its cap leaves the pixel free, as distribution did
    const kept = rounded > at(maxWidths, i) ? rounded - 1 : rounded;
    edge += kept;
    return kept;
  });
  return result;
}
