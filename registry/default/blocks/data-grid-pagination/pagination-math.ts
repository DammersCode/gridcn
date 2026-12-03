/** Page sizes the footer select offers when `pageSizeOptions` is not given. */
export const DEFAULT_PAGE_SIZES = [10, 25, 50, 100] as const;

/** The page size rule of the hooks, the same as the grid's: a finite number >= 1 rounds down; anything else is `null`, so the caller uses its default. */
export function usablePageSize(size: number | null | undefined): number | null {
  return size != null && Number.isFinite(size) && size >= 1 ? Math.floor(size) : null;
}

/** Most page numbers the footer renders at once, however large `windowSize` is. */
export const MAX_PAGE_WINDOW = 100;

/** Total pages for `total` rows at `pageSize` per page — at least 1 even when `total` is 0 (an empty grid still shows "page 1"). */
export function pageCount(total: number, pageSize: number): number {
  if (!(pageSize >= 1)) return 1;
  return Math.max(1, Math.ceil(total / pageSize));
}

/**
 * Clamps `page` (1-based) into `[1, pageCount(total, pageSize)]` — the fallback when data shrinks or pageSize changes out from under the current page.
 * An unknown `total` (`null`) clamps the lower bound only.
 */
export function clampPage(page: number, total: number | null, pageSize: number): number {
  const lowerBounded = Math.max(1, Math.floor(page));
  return total === null ? lowerBounded : Math.min(lowerBounded, pageCount(total, pageSize));
}

/** Half-open `[start, end)` row range for `page` (1-based) at `pageSize`, clamped to `total`. */
export function pageRange(page: number, pageSize: number, total: number): { start: number; end: number } {
  const size = pageSize >= 1 && Number.isFinite(pageSize) ? pageSize : total;
  const start = Math.min((page - 1) * size, total);
  const end = Math.min(start + size, total);
  return { start, end };
}

/**
 * Sliding page numbers for the footer, e.g. page 7 of 20 with windowSize 5 -> [5,6,7,8,9].
 * The window slides to stay centered on `page` but clamps at both ends so it never runs past
 * `[1, pageCount]` or shows fewer than `windowSize` numbers when there's room for that many.
 */
export function pageWindow(page: number, pageCount: number, windowSize: number): number[] {
  if (pageCount <= 0) return [];
  const size = Math.max(1, Math.floor(Math.min(windowSize, pageCount, MAX_PAGE_WINDOW)) || 1);
  let start = page - Math.floor(size / 2);
  start = Math.max(1, Math.min(start, pageCount - size + 1));
  return Array.from({ length: size }, (_, i) => start + i);
}
