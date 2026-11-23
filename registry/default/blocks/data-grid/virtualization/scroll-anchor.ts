import type { RowGeometry } from "./row-geometry";

/**
 * The scrollTop that keeps the first visible view row at its screen position across a geometry
 * change; null when nothing moves, when both geometries are uniform, or when either is missing,
 * so turning `getRowHeight` on or off never anchors. `scrollTop` is the position before the
 * change, which equals the data-row offset at the top of the visible rows.
 */
export function anchoredScrollTop(previous: RowGeometry | undefined, next: RowGeometry | undefined, scrollTop: number): number | null {
  if (!previous || !next || previous === next || (previous.uniform !== null && next.uniform !== null)) return null;
  if (!(scrollTop > 0) || previous.count === 0 || next.count === 0) return null;
  const row = Math.min(previous.indexAt(scrollTop), next.count - 1);
  const top = next.offsetOf(row) + Math.min(scrollTop - previous.offsetOf(row), next.heightOf(row));
  return top === scrollTop ? null : top;
}
