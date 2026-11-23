import type { ExpandedState, GroupLayout } from "../group-types";
import { groupViewShape } from "./group-positions";
import { groupIndexAt, groupLayoutOfView, registerGroupLayout } from "./view-rows";

/** What a view shape reads from the store next to the view. */
export type ViewShapeState = { viewIndex: ArrayLike<number>; groupLayout: GroupLayout | null; expanded: ExpandedState; pivot?: object | null; groupBy?: readonly string[] };

/** The row hierarchy of a view: ARIA, the cursor remap, and paging read it. Levels and positions count from 1. */
export type ViewShape = {
  /** Level, position in set, and set size of `viewRow`; `undefined` for a row the shape does not place. One call, so a render pays one lookup per row. */
  position(s: ViewShapeState, viewRow: number): { level: number; posInSet: number; setSize: number } | undefined;
  expandable(s: ViewShapeState, viewRow: number): boolean;
  expanded(s: ViewShapeState, viewRow: number): boolean;
  /** The view row that holds `viewRow`; -1 at the top level. */
  parentViewRow(view: ArrayLike<number>, viewRow: number): number;
  /** The view rows of a full view where a page unit begins; `null` pages by rows. */
  pageStarts(view: readonly number[]): readonly number[] | null;
  /** What the parent row at `viewRow` stands for across rebuilds: a group id, or the row id of a data row; `undefined` for a missing row. */
  keyAt(view: ArrayLike<number>, viewRow: number): string | undefined;
  /** The view row of `view` whose {@link ViewShape.keyAt} is `key`, or -1. */
  viewRowOfKey(view: readonly number[], key: string): number;
  /** The shape of the page `start..end` of the full view; omitted when the shape reads every answer from the view it gets. */
  slice?(start: number, end: number): ViewShape;
};

const shapesByView = new WeakMap<object, ViewShape>();

/**
 * Attaches a hierarchy other than row grouping to `view`; a grouped view gets its shape from its group layout.
 * A registered shape wins over the group layout in every reader. Its view build runs inside `withSortLocale` like the flat and grouped builds, or `sortLocale` is ignored.
 */
export function registerViewShape(view: readonly number[], shape: ViewShape): void {
  shapesByView.set(view, shape);
}

/** The shape of the store's view; `null` for a flat view. */
export function viewShapeOf(s: { viewIndex: ArrayLike<number>; groupLayout: GroupLayout | null }): ViewShape | null {
  return shapesByView.get(s.viewIndex) ?? (s.groupLayout ? groupViewShape : null);
}

/** The shape registered on `view`; `null` for a flat view. */
export function viewShapeOfView(view: ArrayLike<number>): ViewShape | null {
  return shapesByView.get(view) ?? (groupLayoutOfView(view) ? groupViewShape : null);
}

/** Gives the page `slice` of `full`, which starts at row `start` of `full`, the hierarchy of `full`. */
export function carryViewShape(full: readonly number[], slice: readonly number[], start: number): void {
  const layout = groupLayoutOfView(full);
  if (layout) registerGroupLayout(slice, layout);
  const shape = shapesByView.get(full);
  if (shape) shapesByView.set(slice, shape.slice?.(start, start + slice.length) ?? shape);
}

/** Level, position in set, and set size of `viewRow`; `null` for a flat view or a row the shape does not place. */
export function viewPositionAt(s: ViewShapeState, viewRow: number): { level: number; posInSet: number; setSize: number } | null {
  return viewShapeOf(s)?.position(s, viewRow) ?? null;
}

/**
 * The view row in `nextView` of the nearest parent above the row `prevViewRow` of `prevView` that `nextView` still shows, or -1.
 * For a data row whose own parent stays open, -1: the row only left, and the caller clamps. A tree parent that closed takes the row;
 * a group row that closed keeps the clamp, because a group collapse anchors the cursor in its own action.
 */
export function viewRowOfSurvivingParent(prevView: readonly number[], prevViewRow: number, nextView: readonly number[]): number {
  const shape = viewShapeOfView(prevView);
  const nextShape = viewShapeOfView(nextView);
  if (!shape || !nextShape) return -1;
  const header = groupIndexAt(prevView, prevViewRow) === undefined ? shape.parentViewRow(prevView, prevViewRow) : prevViewRow;
  if (header === -1) return -1;
  const survives = (viewRow: number) => {
    const key = shape.keyAt(prevView, viewRow);
    return key === undefined ? -1 : nextShape.viewRowOfKey(nextView, key);
  };
  const parent = header === prevViewRow ? -1 : survives(header);
  if (parent !== -1) {
    const open = parent + 1 < nextView.length && nextShape.parentViewRow(nextView, parent + 1) === parent;
    return open || groupIndexAt(prevView, header) !== undefined ? -1 : parent;
  }
  for (let row = shape.parentViewRow(prevView, header); row !== -1; row = shape.parentViewRow(prevView, row)) {
    const next = survives(row);
    if (next !== -1) return next;
  }
  return -1;
}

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
    if (starts[mid]! <= row) low = mid;
    else high = mid - 1;
  }
  return Math.floor(low / size) + 1;
}
