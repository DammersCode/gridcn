"use client";

import type { CSSProperties, PointerEvent as ReactPointerEvent, ReactNode } from "react";
import { cn } from "@/lib/utils";
import type { ColumnGroupDef, HeaderClickBehavior } from "../types";
import type { HeaderSegment } from "./column-groups";
import { COLUMN_BORDER } from "./column-border";
import { columnLabelText } from "./column-format-helpers";
import { pinnedInsetStyle } from "./pinned-inset-style";
import { fromInteractiveContent } from "../interaction/event-ownership";

const MIN_VISIBLE_LABEL_PX = 128;

/** Props for {@link DataGridGroupHeaderCell}. */
export type DataGridGroupHeaderCellProps = {
  segment: HeaderSegment;
  group: ColumnGroupDef;
  gridColOffset: number;
  /** Segment width in px. */
  width: number;
  /** The cell touches the frame of the grid, which is then its end line. */
  endsAtFrame?: boolean | undefined;
  /** Left edge of the segment's first track, in content coordinates. */
  trackLeft: number;
  /** Width of the marker column plus the pinned-start columns: the label stays right of it while the segment scrolls. */
  pinnedStartEdge: number;
  headerClickBehavior: HeaderClickBehavior;
  /** Selects the segment's columns `[start, end)`; runs only in "select" mode. */
  onSelect: (start: number, end: number, event: ReactPointerEvent<HTMLElement>) => void;
  reorder: {
    enabled: boolean;
    /** The id of the column or group being dragged. */
    draggingId: string | null;
    onPointerDown: (groupId: string, event: ReactPointerEvent<HTMLElement>) => void;
  };
};

/**
 * One group header cell: a label over the visible columns `[start, end)` of a group at one level.
 * A pinned segment sticks like the pinned columns under it. The label of a wide unpinned segment
 * follows the scroll position through a CSS offset, so it stays readable without per-tick JS.
 */
export function DataGridGroupHeaderCell({ segment, group, gridColOffset, width, endsAtFrame, trackLeft, pinnedStartEdge, headerClickBehavior, onSelect, reorder }: DataGridGroupHeaderCellProps): ReactNode {
  const { start, end, pin, depth } = segment;
  const style: CSSProperties = {
    gridRow: depth + 1,
    gridColumn: `${start + gridColOffset} / ${end + gridColOffset}`,
    zIndex: pin ? 3 : 2,
    ...pinnedInsetStyle(pin, pin === "end" ? end - 1 : start),
  };
  const followsScroll = !pin && width > MIN_VISIBLE_LABEL_PX;
  const labelStyle: CSSProperties | undefined = followsScroll
    ? { paddingInlineStart: `max(0px, min(calc(var(--grid-scroll-left, 0px) + ${pinnedStartEdge}px - ${trackLeft}px), ${width - MIN_VISIBLE_LABEL_PX}px))` }
    : undefined;
  const isDragging = reorder.draggingId === group.id;
  const handlePointerDown = (event: ReactPointerEvent<HTMLElement>) => {
    if (fromInteractiveContent(event)) return;
    if (headerClickBehavior === "select") onSelect(start, end, event);
    if (reorder.enabled) reorder.onPointerDown(group.id, event);
  };
  return (
    <div
      role="columnheader"
      aria-colindex={start + 1}
      aria-colspan={end - start}
      aria-label={typeof group.header === "string" ? undefined : columnLabelText(group)}
      data-grid-group-header=""
      data-group-id={group.id}
      data-pinned={pin || undefined}
      data-dragging={isDragging || undefined}
      className={cn("group relative flex items-center border-b border-border bg-muted px-2 font-medium select-none", COLUMN_BORDER, endsAtFrame && "border-e-0", isDragging && "opacity-50", group.headerClassName)}
      style={style}
      onPointerDown={handlePointerDown}
      onDoubleClick={(event) => event.stopPropagation()}
    >
      {typeof group.header === "string" ? (
        <span className="block min-w-0 truncate" style={labelStyle}>
          {group.header}
        </span>
      ) : (
        group.header
      )}
    </div>
  );
}
