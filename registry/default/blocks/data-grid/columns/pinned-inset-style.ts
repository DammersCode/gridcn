import type { CSSProperties } from "react";
import type { AnyColumnDef } from "../store";

/** Pinned-cell inset style: position:relative works under a transformed ancestor, `position:sticky` doesn't. */
export function pinnedInsetStyle(
  pinned: AnyColumnDef["pin"] | undefined,
  index: number,
): CSSProperties {
  if (!pinned) return {};
  if (pinned === "start") {
    // Cell's flow position is trackLeft, then the ancestor canvas applies -scrollLeft; to land the
    // cell at the static offset regardless of scroll, add scrollLeft back and cancel trackLeft.
    return {
      position: "relative",
      insetInlineStart: `calc(var(--grid-scroll-left, 0px) + var(--grid-pin-left-${index}) - var(--grid-track-left-${index}))`,
    };
  }
  // Pin-right: the cell sits `staticRightOffset` from the right edge of min(viewportWidth, contentWidth).
  // With rendered_left = trackLeft - scrollLeft + insetInlineStart and trackLeft + cellWidth = trackRight:
  //   insetInlineStart = scrollLeft + min(viewportWidth, contentWidth) - staticRightOffset - trackRight
  // --grid-columns-end caps the edge, so the cell slides off the `renderHeaderEnd` track at the scroll end.
  return {
    position: "relative",
    insetInlineStart: `calc(min(var(--grid-scroll-left, 0px) + min(var(--grid-viewport-width), var(--grid-content-width)), var(--grid-columns-end, 99999999px)) - var(--grid-pin-right-${index}) - var(--grid-track-right-${index}))`,
  };
}
