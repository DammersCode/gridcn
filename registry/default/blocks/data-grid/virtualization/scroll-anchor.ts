import type { RowGeometry } from "./row-geometry";

/**
 * The scrollTop that keeps the first visible view row at its screen position across a geometry
 * change, also when `getRowHeight` is turned on or off; null when nothing moves, when both
 * geometries are uniform, or when either is missing. `scrollTop` is the position before the
 * change, which equals the data-row offset at the top of the visible rows; `viewport` is the visible height while the user scrolls up, else 0.
 */
export function anchoredScrollTop(previous: RowGeometry | undefined, next: RowGeometry | undefined, scrollTop: number, viewport = 0): number | null {
  if (!previous || !next || previous === next || (previous.uniform !== null && next.uniform !== null)) return null;
  if (!(scrollTop > 0) || previous.count === 0 || next.count === 0) return null;
  const cut = Math.min(previous.indexAt(scrollTop), next.count - 1);
  // On a scroll back up a row cut by the top edge is measured as it enters, so the next row holds while it is in `viewport` (0: off).
  const row = cut + 1 < next.count && previous.offsetOf(cut) < scrollTop && previous.offsetOf(cut + 1) < scrollTop + viewport ? cut + 1 : cut;
  const top = next.offsetOf(row) + Math.min(scrollTop - previous.offsetOf(row), next.heightOf(row));
  return top === scrollTop ? null : top;
}
