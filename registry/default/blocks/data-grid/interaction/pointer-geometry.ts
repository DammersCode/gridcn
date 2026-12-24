import type { ColumnPin, ViewCoord } from "../types";
import { applyInlineScrollDelta, inlineStartX, normalizeScrollLeft, type GridDirection } from "../virtualization/direction";
import { dataHeightOf, type RowGeometry } from "../virtualization/row-geometry";
import { getElementStore } from "../virtualization/use-scroll-snapshot";
import { at } from "../lib/typed";
import { BLANK_COLUMN_WIDTH } from "../store/blank-columns";

/** Column/row layout the interaction hook needs to translate pointer px <-> view coords and to scroll a cell into view. */
export type InteractionLayout = {
  /** Cumulative left edge (px) of each visible column's track, data-space index. */
  trackLefts: readonly number[];
  /** Cumulative right edge (px) of each visible column's track, data-space index. */
  trackRights: readonly number[];
  /** Vertical layout of the data rows and their open detail rows, then the blank rows: the store's `rowGeometry` while no blank row shows. */
  rowGeometry: RowGeometry;
  /** Offset (px) from the scroll element's top to where data row 0 starts: the sticky header track PLUS any pinned-top row band. NOT the header track alone (that's the root context's `headerHeight`). */
  dataRowTop: number;
  /** Pinned-bottom row band height (px) — the effective viewport bottom is `clientHeight - pinnedBottomHeight`. 0 when there's no pinned-bottom band. */
  pinnedBottomHeight: number;
  /** Total pinned-left band width in px (cells must stay clear of this on the left). */
  pinnedLeftWidth: number;
  /** Total pinned-right band width in px (cells must stay clear of this on the right). */
  pinnedRightWidth: number;
  /** Per-column pin state, same order/index as trackLefts/trackRights — lets pointer math hit-test the static pinned bands instead of the scrolled content space. */
  pins: readonly (ColumnPin | undefined)[];
  /** How many blank columns follow the last column, each `BLANK_COLUMN_WIDTH` wide; 0 when omitted. */
  blankColumnCount?: number | undefined;
  /**
   * Layout direction of the grid. Every physical pointer coordinate is converted to the
   * inline-start-relative axis this layout's offsets are expressed in before any hit-test runs, so
   * the math below is direction-agnostic. Defaults to `"ltr"` when a caller omits it.
   */
  direction?: GridDirection | undefined;
};

/**
 * Resolves the view-index column index under `inlineX` — the pointer's distance from the viewport's
 * INLINE-START edge (the left edge in LTR, the right edge in RTL), not a physical screen x. Pinned
 * columns render at a fixed inline offset independent of scrollLeft, so
 * they're hit-tested directly in that space; only the unpinned middle band needs the content-space
 * (scrollLeft-adjusted) `contentX`.
 *
 * Because both inputs are already inline-start-relative and every offset this compares against
 * (trackLefts/trackRights/pin widths) is too, this function has no direction awareness of its own —
 * pointerToCoord normalizes at the seam and everything here is shared by both directions.
 *
 * All interval tests are half-open (`>= start && < end`) so a pointer exactly on the boundary two
 * cells share always resolves to the later one, in both directions. RTL's fractional layout can
 * land a point precisely on such an edge where LTR would not, so this is what keeps the resolution
 * deterministic rather than a coin flip on sub-pixel rounding.
 */
function columnAtX(
  inlineX: number,
  contentX: number,
  trackLefts: readonly number[],
  trackRights: readonly number[],
  pins: readonly (ColumnPin | undefined)[],
  pinnedLeftWidth: number,
  viewportWidth: number,
  pinnedRightWidth: number,
): number {
  if (inlineX < pinnedLeftWidth) {
    // pinned-left band: inline-start offset equals the cumulative pinned-left width prefix,
    // which is numerically the same as trackLefts/trackRights restricted to that prefix.
    // trackLefts/trackRights/pins are same-length parallel arrays (built together by the caller)
    for (let i = 0; i < trackLefts.length; i++) {
      if (pins[i] === "start" && inlineX >= at(trackLefts, i) && inlineX < at(trackRights, i)) return i;
    }
  } else if (inlineX >= viewportWidth - pinnedRightWidth) {
    // pinned-right band: mirror the same static-position reasoning from the inline-END edge.
    const fromRight = viewportWidth - inlineX;
    let acc = 0;
    for (let i = trackLefts.length - 1; i >= 0; i--) {
      if (pins[i] !== "end") continue;
      const width = at(trackRights, i) - at(trackLefts, i);
      if (fromRight >= acc && fromRight < acc + width) return i;
      acc += width;
    }
  }
  for (let i = 0; i < trackLefts.length; i++) {
    if (pins[i]) continue;
    if (contentX >= at(trackLefts, i) && contentX < at(trackRights, i)) return i;
  }
  if (trackLefts.length === 0) return 0;
  return contentX < at(trackLefts, 0) ? 0 : trackLefts.length - 1;
}

/** Resolves the view-index row index at content-space `y` (already offset by scrollTop, header-relative). */
function rowAtY(y: number, geometry: RowGeometry, rowCount: number): number {
  return Math.max(0, Math.min(geometry.indexAt(y), rowCount - 1));
}

/**
 * Maps a pointer event's viewport-relative position to a view-index cell coord using the current
 * scroll offsets; a pointer over a detail row gives the row it belongs to, so a drag extends to it.
 * The SDK exports it for add-on authors.
 */
export function pointerToCoord(
  clientX: number,
  clientY: number,
  scrollElement: HTMLElement,
  layout: InteractionLayout,
  rowCount: number,
): ViewCoord {
  return pointerTarget(clientX, clientY, scrollElement, layout, rowCount).coord;
}

/** The cell under the pointer, or null over a detail row or below the last row: a press there names no cell. */
export function pointerToCell(clientX: number, clientY: number, scrollElement: HTMLElement, layout: InteractionLayout, rowCount: number): ViewCoord | null {
  const { coord, inDetail } = pointerTarget(clientX, clientY, scrollElement, layout, rowCount);
  return inDetail ? null : coord;
}

function pointerTarget(clientX: number, clientY: number, scrollElement: HTMLElement, layout: InteractionLayout, rowCount: number): { coord: ViewCoord; inDetail: boolean } {
  const rect = scrollElement.getBoundingClientRect();
  // The direction seam for all pointer input: past these two lines every x is inline-start-relative
  // and matches the space trackLefts/trackRights/pin widths are already expressed in, so no
  // hit-testing below this point knows or asks about direction.
  const inlineX = inlineStartX(clientX, rect, layout.direction ?? "ltr");
  const scrollLeft = normalizeScrollLeft(scrollElement.scrollLeft);
  const contentX = inlineX + scrollLeft;
  const y = clientY - rect.top - layout.dataRowTop + getElementStore(scrollElement).readVirtualTop();
  const col = columnAtX(
    inlineX,
    contentX,
    layout.trackLefts,
    layout.trackRights,
    layout.pins,
    layout.pinnedLeftWidth,
    // the end pins stop at the last column, left of a `renderHeaderEnd` track
    Math.min(scrollElement.clientWidth, (layout.trackRights.at(-1) ?? 0) - scrollLeft),
    layout.pinnedRightWidth,
  );
  const row = rowAtY(y, layout.rowGeometry, rowCount);
  const pastColumns = contentX - (layout.trackRights.at(-1) ?? layout.pinnedLeftWidth);
  const inBlankColumn = (layout.blankColumnCount ?? 0) > 0 && pastColumns >= 0 && inlineX >= layout.pinnedLeftWidth;
  const geometry = layout.rowGeometry;
  const inDetail = y >= geometry.total || y >= geometry.offsetOf(row) + dataHeightOf(geometry, row);
  if (inBlankColumn) return { coord: { col: layout.trackRights.length + Math.min((layout.blankColumnCount ?? 1) - 1, Math.floor(pastColumns / BLANK_COLUMN_WIDTH)), row }, inDetail };
  return { coord: { col, row }, inDetail };
}

/** Options of {@link scrollCellIntoView}. */
export type ScrollCellOptions = { withDetail?: boolean | undefined };

/**
 * Imperatively scrolls the container so `coord` is visible (nearest behavior), honoring the
 * pinned-left/right bands. Never uses `scrollIntoView` — cells live in the transformed
 * sticky-viewport layer, so only direct `scrollTop`/`scrollLeft` writes are architecturally safe.
 * With `withDetail`, the open detail row under the cell counts as part of it.
 */
export function scrollCellIntoView(scrollElement: HTMLElement, coord: ViewCoord, layout: InteractionLayout, options: ScrollCellOptions = {}): void {
  const nextScrollTop = nextScrollTopFor(scrollElement, coord.row, layout, options);
  if (nextScrollTop !== null) getElementStore(scrollElement).scrollToVirtual(Math.max(0, nextScrollTop));
  const movedSideways = moveColumnIntoView(scrollElement, coord.col, layout);
  if (nextScrollTop !== null || movedSideways) getElementStore(scrollElement).syncOffsets();
}

/** Scrolls sideways so column `col` is visible and leaves the vertical scroll alone. */
export function scrollColumnIntoView(scrollElement: HTMLElement, col: number, layout: InteractionLayout): void {
  if (moveColumnIntoView(scrollElement, col, layout)) getElementStore(scrollElement).syncOffsets();
}

function moveColumnIntoView(scrollElement: HTMLElement, col: number, layout: InteractionLayout): boolean {
  const scrollLeft = normalizeScrollLeft(scrollElement.scrollLeft);
  const nextScrollLeft = nextScrollLeftFor(scrollElement, col, layout, scrollLeft);
  if (nextScrollLeft === null) return false;
  // A relative delta: `scrollLeft` runs negative under RTL, and a relative move is correct in both directions.
  applyInlineScrollDelta(scrollElement, Math.max(0, nextScrollLeft) - scrollLeft, layout.direction ?? "ltr");
  return true;
}

function nextScrollTopFor(scrollElement: HTMLElement, row: number, layout: InteractionLayout, options: ScrollCellOptions): number | null {
  const { rowGeometry, dataRowTop, pinnedBottomHeight } = layout;
  const cellTop = rowGeometry.offsetOf(row);
  const cellBottom = cellTop + (options.withDetail ? rowGeometry.heightOf(row) : dataHeightOf(rowGeometry, row));
  const viewHeight = scrollElement.clientHeight - dataRowTop - pinnedBottomHeight;
  const viewTop = getElementStore(scrollElement).readVirtualTop();
  const viewBottom = viewTop + viewHeight;
  // A row as tall as the data viewport aligns its top unless the viewport already lies inside it; an open detail row below it does not count.
  if (viewBottom > viewTop && cellBottom - cellTop >= viewHeight) return viewTop < cellTop || viewBottom > cellBottom ? cellTop : null;
  if (cellTop < viewTop) return cellTop;
  return cellBottom > viewBottom ? cellBottom - viewHeight : null;
}

/** In normalized (positive, inline-start-relative) space, where `trackLefts` and the pin widths live, so both directions share it. */
function nextScrollLeftFor(scrollElement: HTMLElement, col: number, layout: InteractionLayout, scrollLeft: number): number | null {
  // A pinned cell is always in view sideways; scrolling for it would only move the middle columns.
  if (layout.pins[col] !== undefined) return null;
  const { trackLefts, trackRights, pinnedLeftWidth, pinnedRightWidth } = layout;
  const blankOffset = col - trackLefts.length;
  const cellLeft = trackLefts[col] ?? (blankOffset >= 0 && layout.blankColumnCount ? (trackRights.at(-1) ?? pinnedLeftWidth) + blankOffset * BLANK_COLUMN_WIDTH : 0);
  const cellRight = trackRights[col] ?? (blankOffset >= 0 && layout.blankColumnCount ? cellLeft + BLANK_COLUMN_WIDTH : cellLeft);
  if (cellLeft < scrollLeft + pinnedLeftWidth) return cellLeft - pinnedLeftWidth;
  const viewWidth = scrollElement.clientWidth - pinnedRightWidth;
  return cellRight > scrollLeft + viewWidth ? cellRight - viewWidth : null;
}