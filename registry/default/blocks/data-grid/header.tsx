"use client";

import { useCallback, useMemo, type CSSProperties, type ReactNode } from "react";
import { useDataGridRootContext } from "./layout-context";
import {
  type AnyColumnDef,
  useDataGridActions,
  useDataGridColumnFeatureFlags,
  useDataGridHeaderClickBehavior,
  useDataGridRowMarkers,
  useDataGridSortState,
} from "./store";
import { DataGridMarkerHeader } from "./rows/marker-header";
import { DataGridHeaderCell, type HeaderCellRenderer } from "./header-cell";
import { useColumnReorder } from "./columns/use-column-reorder";
import { pinnedInsetStyle } from "./columns/pinned-inset-style";
import { GRID_LAYER } from "./layers";
import { isInlineStartHalf } from "./virtualization/direction";
import { dropBoundaryId, dropUnit, groupPathOf, type HeaderSegment } from "./columns/column-groups";
import { DataGridGroupHeaderCell } from "./columns/group-header-cell";
import { at } from "./lib/typed";
import { DropLine } from "./drop-line";
import { COLUMN_BORDER } from "./columns/column-border";
import { useDataGridInternalActions, useDataGridLabels } from "./store/hooks";
import { useDataGridStore } from "./store/provider";
import { blankColumnCount } from "./store/blank-columns";
import { DataGridBlankColumnHeader } from "./rows/blank-columns";
import { cn } from "@/lib/utils";
import type { HeaderEndRenderer } from "./root-props";

/** The `renderHeaderEnd` track: not a column, so copy, export, find, and the columns menu never see it. */
function DataGridHeaderEnd({ render, lastColumnId, gridColumnStart, rowSpan, fillsEnd }: { render: HeaderEndRenderer; lastColumnId: string | null; gridColumnStart: number; rowSpan: number; fillsEnd: boolean | undefined }): ReactNode {
  const canInsert = useDataGridStore((s) => !s.readOnly && s.columnActions?.insert !== undefined);
  const { _insertColumn } = useDataGridInternalActions();
  const label = useDataGridLabels().headerEnd.addColumn;
  const addColumn = canInsert ? () => _insertColumn(lastColumnId, "right") : undefined;
  return (
    <div role="gridcell" data-grid-header-end="" className={cn("flex items-center justify-center border-b border-border bg-muted", COLUMN_BORDER, fillsEnd && "border-e-0")} style={{ gridColumnStart, gridRow: `1 / span ${rowSpan}` }}>
      {render({ addColumn, label })}
    </div>
  );
}

export type { HeaderCellRenderCtx, HeaderCellRenderer } from "./header-cell";

const GROUP_CELL_SELECTOR = "[data-grid-group-header]";
const LAYER_SELECTOR = "[data-grid-header-layer]";

/** Props for {@link DataGridHeader}. */
export type DataGridHeaderProps = {
  /** Merged onto the header layer element (the sticky header layer: `role="row"`, or `role="rowgroup"` with column groups; not the individual cells). */
  className?: string | undefined;
  /** Per-column header cell slot — see {@link HeaderCellRenderer}. The marker column's header cell and the reorder drop indicator are untouched. */
  renderHeaderCell?: HeaderCellRenderer | undefined;
};

/**
 * Header layer: absolutely positioned inside the sticky Viewport, counter-translated
 * horizontally by the live scroll var so it tracks the canvas 1:1 without ever moving via native
 * scroll. Renders only the virtualized column set (same window the body consumes).
 *
 * Data-column grid placement is `index + markerColOffset` (1-based `gridColumnStart`): the marker
 * column (when present) occupies track 1, so every data column shifts one track right. `index`
 * itself, `aria-colindex`, and `aria-colcount` (set on the grid root) are all untouched by this —
 * the marker carries no `aria-colindex` at all and sits outside the data header's a11y column
 * count (chosen over shifting every data cell's aria-colindex by one).
 */
export function DataGridHeader({ className, renderHeaderCell }: DataGridHeaderProps): ReactNode {
  const { columns, renderedColumns, template, layout, headerHeight, headerRowHeight, headerRowCount, headerRows, columnGroupModel, interaction, direction, renderHeaderMenu, alwaysShowHeaderMenu, renderHeaderFilter, renderHeaderEnd } =
    useDataGridRootContext();
  const rowMarkers = useDataGridRowMarkers();
  const actions = useDataGridActions();
  const sortState = useDataGridSortState();
  const headerClickBehavior = useDataGridHeaderClickBehavior();
  const { enableColumnResize, enableColumnReorder } = useDataGridColumnFeatureFlags();
  const markerColOffset = layout.markerWidth > 0 ? 2 : 1;

  /** Resolves the header cell (and before/after half) under a client point, for the reorder drag's live drop target. */
  const hitTestHeader = useCallback(
    (clientX: number, clientY: number) => {
      const hit = document.elementFromPoint(clientX, clientY);
      let el = hit?.closest<HTMLElement>("[role='columnheader'][data-column-id]") ?? null;
      const groupCell = el ? null : hit?.closest<HTMLElement>(GROUP_CELL_SELECTOR);
      if (groupCell) {
        const layerTop = groupCell.closest(LAYER_SELECTOR)?.getBoundingClientRect().top;
        if (layerTop !== undefined) el = document.elementFromPoint(clientX, layerTop + headerHeight - headerRowHeight / 2)?.closest<HTMLElement>("[role='columnheader'][data-column-id]") ?? null;
      }
      if (!el) return null;
      const rect = el.getBoundingClientRect();
      const columnId = el.dataset["columnId"];
      if (columnId === undefined) return null;
      // "before"/"after" stay logical (reading order): the inline-START half is "before" in both
      // directions, which under RTL is the header's physical RIGHT half.
      const position: "before" | "after" = isInlineStartHalf(clientX, rect, direction) ? "before" : "after";
      return { columnId, position };
    },
    [direction, headerHeight, headerRowHeight],
  );

  const isColumnReorderable = useCallback(
    (columnId: string) => {
      if (columnGroupModel?.groups.has(columnId)) return columns.every((column) => !groupPathOf(columnGroupModel, column.id).includes(columnId) || column.reorderable !== false);
      return renderedColumns.some(({ column }) => column.id === columnId && column.reorderable !== false);
    },
    [renderedColumns, columns, columnGroupModel],
  );

  const { onHeaderDragPointerDown, dragState } = useColumnReorder({
    enabled: enableColumnReorder,
    isColumnReorderable,
    hitTestHeader,
    onReorder: actions.setColumnOrder,
    onArm: interaction.cancelColumnSelectDrag,
  });

  /**
   * Zero-width anchor of the drop line at the reorder drag's current boundary. Grid-placed on the boundary
   * column's own track: an unpinned column gets raw track coords (the header layer already
   * translates by -scrollLeft), a pinned boundary column reuses the exact pinned-cell offset,
   * so the line lands at the cell's rendered edge either way.
   */
  const dropIndicator = useMemo<{ place: "inside" | "outside"; style: CSSProperties } | null>(() => {
    if (!dragState?.overId) return null;
    let boundaryId = dragState.overId;
    if (columnGroupModel) {
      const unit = dropUnit(columns.map((c) => c.id), columnGroupModel, dragState.draggingId, dragState.overId);
      if (!unit) return null;
      const id = dropBoundaryId(unit, dragState.position);
      if (id === undefined) return null;
      boundaryId = id;
    }
    const over = renderedColumns.find(({ column }) => column.id === boundaryId);
    if (!over) return null;
    const { column, index } = over;
    const width = layout.widths[index];
    const pinStyle = pinnedInsetStyle(column.pin, index);
    // Unpinned, the div sits on the boundary column's own track, so its left edge is 0. Pinned,
    // pinnedInsetStyle lands it on the left edge of the pinned cell. "after" adds the column width to both.
    const insetInlineStart =
      dragState.position === "before"
        ? (pinStyle.insetInlineStart ?? 0)
        : pinStyle.insetInlineStart
          ? `calc(${pinStyle.insetInlineStart} + ${width}px)`
          : width;
    const rowStart = groupPathOf(columnGroupModel, column.id).length + 1;
    const style: CSSProperties = {
      gridRowStart: rowStart,
      gridRowEnd: headerRowCount + 1,
      gridColumnStart: index + markerColOffset,
      position: "relative",
      insetBlockStart: 0,
      insetInlineStart,
      height: "100%",
      width: 0,
      zIndex: GRID_LAYER.header,
      pointerEvents: "none",
    };
    // the 2.1 bar starts at the boundary and runs toward the inline end; after the last column it stays inside the grid
    const place = dragState.position === "before" || columns.at(-1)?.id === boundaryId ? "inside" : "outside";
    return { place, style };
  }, [dragState, columns, renderedColumns, layout.widths, markerColOffset, columnGroupModel, headerRowCount]);

  const layerStyle: CSSProperties = {
    position: "absolute",
    insetBlockStart: 0,
    insetInlineStart: 0,
    display: "grid",
    gridTemplateColumns: template,
    gridAutoRows: headerRowHeight,
    // stacking context (transform) painted after the rows canvas in DOM order; without an explicit
    // z-index the canvas's own stacking context wins paint order and buries the header on scroll.
    zIndex: GRID_LAYER.pinnedHeader,
    // header never moves vertically — only the canvas does — so only the horizontal term applies here.
    // --grid-dir signs it for RTL.
    transform: "translate3d(calc(var(--grid-dir, -1) * var(--grid-scroll-left, 0px)), 0, 0)",
  };
  // Stable props let the memoized header cells skip a header render that changes nothing of theirs.
  const resize = useMemo(
    () => ({ enabled: enableColumnResize, previewColumnWidth: actions.previewColumnWidth, cancelColumnResize: actions.cancelColumnResize, setColumnWidth: actions.setColumnWidth, autosizeColumns: actions.autosizeColumns, direction }),
    [enableColumnResize, actions, direction],
  );
  const reorder = useMemo(() => ({ enabled: enableColumnReorder, state: dragState, onPointerDown: onHeaderDragPointerDown }), [enableColumnReorder, dragState, onHeaderDragPointerDown]);
  const lastCellEnds = layout.fillsEnd === true && at(layout.trackRights, layout.trackRights.length - 1) === layout.totalWidth;
  const endsAtFrame = (index: number) => lastCellEnds && index === columns.length - 1;
  const renderLeaf = ({ column, index }: { column: AnyColumnDef; index: number }, rowStart: number) => (
    <DataGridHeaderCell
      key={column.id}
      column={column}
      index={index}
      width={at(layout.widths, index)}
      endsAtFrame={endsAtFrame(index)}
      gridColOffset={markerColOffset}
      rowStart={rowStart}
      rowSpan={headerRowCount - rowStart + 1}
      headerClickBehavior={headerClickBehavior}
      sortState={sortState}
      resize={resize}
      reorder={reorder}
      onSelect={interaction.onHeaderPointerDown}
      onSort={actions.toggleSort}
      renderHeaderMenu={renderHeaderMenu}
      alwaysShowHeaderMenu={alwaysShowHeaderMenu}
      renderHeaderFilter={renderHeaderFilter}
      renderHeaderCell={renderHeaderCell}
    />
  );
  const marker = layout.markerWidth > 0 && <DataGridMarkerHeader mode={rowMarkers} headerHeight={headerHeight} rowSpan={headerRowCount} />;
  const blankColumns = useDataGridStore(blankColumnCount) > 0;
  const headerEnd = blankColumns ? <DataGridBlankColumnHeader /> : renderHeaderEnd && <DataGridHeaderEnd fillsEnd={layout.fillsEnd} render={renderHeaderEnd} lastColumnId={columns.at(-1)?.pin === "end" ? null : columns.at(-1)?.id ?? null} gridColumnStart={columns.length + markerColOffset} rowSpan={headerRowCount} />;
  const indicator = dragState && dropIndicator && (
    <div style={dropIndicator.style}>
      <DropLine edge={dragState.position} orientation="vertical" place={dropIndicator.place} />
    </div>
  );

  if (headerRows.length === 0) {
    return (
      <div role="row" aria-rowindex={1} style={layerStyle} className={className} data-grid-header-layer="">
        {marker}
        {renderedColumns.map((rendered) => renderLeaf(rendered, 1))}
        {headerEnd}
        {indicator}
      </div>
    );
  }

  const pinnedStartEdge = layout.pins.reduce((edge, pin, i) => (pin === "start" ? edge + at(layout.widths, i) : edge), layout.markerWidth);
  return (
    <div role="rowgroup" style={layerStyle} className={className} data-grid-header-layer="">
      {Array.from({ length: headerRowCount }, (_, level) => (
        <div key={level} role="row" aria-rowindex={level + 1} style={{ display: "contents" }}>
          {level === 0 && marker}
          {level < headerRows.length &&
            renderedSegments(at(headerRows, level), renderedColumns).map((segment) => {
              const group = columnGroupModel?.groups.get(segment.groupId);
              if (!group) return null;
              return (
                <DataGridGroupHeaderCell
                  key={`${segment.groupId}:${segment.start}`}
                  segment={segment}
                  endsAtFrame={endsAtFrame(segment.end - 1)}
                  group={group.def}
                  gridColOffset={markerColOffset}
                  width={at(layout.trackRights, segment.end - 1) - at(layout.trackLefts, segment.start)}
                  trackLeft={at(layout.trackLefts, segment.start)}
                  pinnedStartEdge={pinnedStartEdge}
                  headerClickBehavior={headerClickBehavior}
                  onSelect={interaction.onGroupHeaderPointerDown}
                  reorder={{ enabled: enableColumnReorder, draggingId: dragState?.draggingId ?? null, onPointerDown: onHeaderDragPointerDown }}
                />
              );
            })}
          {renderedColumns.filter(({ column }) => groupPathOf(columnGroupModel, column.id).length === level).map((rendered) => renderLeaf(rendered, level + 1))}
          {level === 0 && headerEnd}
          {level === headerRowCount - 1 && indicator}
        </div>
      ))}
    </div>
  );
}

/** The segments that touch at least one rendered column. Rendered indices ascend, so each segment needs one binary search. */
function renderedSegments(segments: readonly HeaderSegment[], rendered: readonly { index: number }[]): HeaderSegment[] {
  return segments.filter(({ start, end }) => {
    let lo = 0;
    let hi = rendered.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (at(rendered, mid).index < start) lo = mid + 1;
      else hi = mid;
    }
    return lo < rendered.length && at(rendered, lo).index < end;
  });
}
