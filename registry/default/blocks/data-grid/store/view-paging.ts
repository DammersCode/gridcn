import { viewShapeOfView } from "./view-shape";
import { at } from "../lib/typed";

/** What one page of a paged view counts: page units while the view has page starts, else rows. */
export function pageUnitsOf(view: readonly number[]): number {
  return pageStartsOf(view)?.length ?? view.length;
}

function pageStartsOf(view: readonly number[]): readonly number[] | null {
  return viewShapeOfView(view)?.pageStarts(view) ?? null;
}

/** The slice of a full `view` that page `page` shows: `size` page units with the rows opened under them; `null` for a view without page starts. */
export function groupedPageSpan(view: readonly number[], page: number, size: number): { start: number; end: number } | null {
  const starts = pageStartsOf(view);
  if (!starts) return null;
  const lastPage = Math.max(1, Math.ceil(starts.length / size));
  const first = (Math.min(Math.max(1, Math.floor(page) || 1), lastPage) - 1) * size;
  return { start: starts[first] ?? view.length, end: starts[first + size] ?? view.length };
}

/** The page that shows row `row` of the full `view` at `size` units per page. */
export function pageOfFullRow(view: readonly number[], row: number, size: number): number {
  const starts = pageStartsOf(view);
  if (!starts) return Math.floor(row / size) + 1;
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (at(starts, mid) <= row) low = mid;
    else high = mid - 1;
  }
  return Math.floor(low / size) + 1;
}
