"use client";

import { memo, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type Ref } from "react";
import { cn } from "@/lib/utils";
import { COLUMN_BORDER, NO_BOTTOM_LINE } from "../columns/column-border";
import { columnLabelText } from "../columns/column-format-helpers";
import { pinnedInsetStyle } from "../columns/pinned-inset-style";
import { keepsFocusOutsideGrid, SEARCH_MATCH_PAINT, useControlFocus } from "../cell";
import { GRID_ATTR, GRID_ROLE_SELECTOR } from "../data-attributes";
import type { GroupLabelCtx, GroupNode } from "../group-types";
import { cellLayer, GRID_LAYER } from "../layers";
import { useDataGridCellContext, type GroupLabelRenderer, type RenderedColumn } from "../layout-context";
import { colRangesContain } from "../selection/selected-col-ranges-for-row";
import {
  useDataGridGroupRow,
  useDataGridRowCellState,
  useDataGridSelector,
  useDataGridVisibleColumns,
  type AnyColumnDef,
} from "../store";
import { groupLabelSpan } from "../store/group-positions";
import { aggregateText, isPivotColumn, pivotCellOf } from "../store/pivot-view";
import type { RowMarkersMode } from "../types";
import { DataGridGroupToggle } from "./group-toggle";
import { DataGridGroupMarkerCell } from "./marker-cell";
import { RenderBoundary, RenderFunction } from "./render-boundary";

/** Props for {@link DataGridGroupRow}. */
export type DataGridGroupRowProps = {
  viewRowIndex: number;
  renderedColumns: readonly RenderedColumn[];
  markerWidth: number;
  rowMarkers: RowMarkersMode;
  /** Forwarded to the row's own root div; body.tsx writes `gridRowStart` through it. */
  rowRef: Ref<HTMLDivElement>;
  getGridLine: (viewRowIndex: number) => number;
  /** Rows above the data rows beyond the first header row; shifts `aria-rowindex`. */
  ariaRowIndexOffset: number;
  /** Replaces the default label content. */
  renderGroupLabel?: GroupLabelRenderer | undefined;
  /** The last row touches the frame of the grid or a bottom band, which draws its bottom line. */
  noBottomLine?: boolean | undefined;
};


// srgb mixes composite exactly like the translucent row tint and selection overlay they stand in for.
const GROUP_TINT = "bg-[color-mix(in_srgb,var(--color-muted)_40%,var(--color-background))] group-data-hovered/row:bg-[color-mix(in_srgb,var(--color-muted)_60%,var(--color-background))]";
// An opaque group cell above the selection overlay paints the overlay's tint itself.
const GROUP_SELECTED_TINT =
  "bg-[color-mix(in_srgb,var(--color-primary)_10%,color-mix(in_srgb,var(--color-muted)_40%,var(--color-background)))] group-data-hovered/row:bg-[color-mix(in_srgb,var(--color-primary)_10%,color-mix(in_srgb,var(--color-muted)_60%,var(--color-background)))]";

// The label draws its own ring: it spans its columns and scrolls like an unpinned cell while it ranks with pinned ones.
const LABEL_RING =
  "after:pointer-events-none after:absolute after:inset-0 after:ring-2 after:ring-inset after:ring-primary forced-colors:after:outline-2 forced-colors:after:-outline-offset-2 forced-colors:after:outline-[Highlight]";

const aggregateOf = (node: GroupNode, column: AnyColumnDef): unknown => (isPivotColumn(column) ? pivotCellOf(node, column) : node.aggregates[column.id]);

type GroupCellProps = {
  viewRowIndex: number;
  col: number;
  columnId: string;
  startTrack: number;
  span?: number | undefined;
  isActive: boolean;
  isSelected: boolean;
  isSearchMatch?: boolean | undefined;
  pin?: AnyColumnDef["pin"] | undefined;
  className?: string | undefined;
  children?: ReactNode | undefined;
};

/** How far the label follows the horizontal scroll: never so far that less than 4rem of it stays inside its cells. */
const LABEL_SCROLL_OFFSET = "max(0px, min(var(--grid-scroll-left, 0px), 100cqi - 4rem))";

/** A group row cell: navigable and selectable, never editable. */
function GroupCell({ viewRowIndex, col, columnId, startTrack, span, isActive, isSelected, isSearchMatch, pin, className, children }: GroupCellProps): ReactNode {
  const { interaction } = useDataGridCellContext();
  const ref = useRef<HTMLDivElement>(null);
  const coord = useMemo(() => ({ col, row: viewRowIndex }), [col, viewRowIndex]);
  const onControlFocus = useControlFocus(coord);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!isActive || !el) return;
    if (el.closest(GRID_ROLE_SELECTOR)?.hasAttribute(GRID_ATTR.settled) === false) return;
    if (!el.contains(el.ownerDocument.activeElement) && !keepsFocusOutsideGrid(el)) el.focus({ preventScroll: true });
  }, [isActive]);
  const style: CSSProperties = {
    gridColumn: span === undefined ? startTrack : `${startTrack} / span ${span}`,
    // The label ranks with pinned cells, never above them, so a pinned column scrolled over it covers it and its ring.
    zIndex: span === undefined ? cellLayer(pin !== undefined, isActive) : GRID_LAYER.pinnedCell,
    ...pinnedInsetStyle(pin, col),
    // the label reads its own width in cqi, so it follows the scroll only inside its cells
    ...(span === undefined ? null : { containerType: "inline-size" }),
  };
  return (
    <div
      ref={ref}
      role="gridcell"
      aria-colindex={col + 1}
      aria-colspan={span}
      aria-readonly="true"
      aria-selected={isSelected || undefined}
      tabIndex={isActive ? 0 : -1}
      data-column-id={columnId}
      data-pinned={pin}
      data-active={isActive || undefined}
      data-search-match={isSearchMatch || undefined}
      data-readonly=""
      className={cn("relative flex items-center border-b border-border px-2 outline-none", COLUMN_BORDER, span === undefined ? "overflow-hidden" : isActive && LABEL_RING, className)}
      style={style}
      onPointerDown={(event) => interaction.onCellPointerDown(coord, event)}
      onClick={(event) => interaction.onCellClick(coord, event)}
      onFocus={onControlFocus}
    >
      {children}
    </div>
  );
}

/**
 * The view row that heads a row group: toggle, label, and one aggregate cell per column. A direct subgrid child of the canvas, like
 * {@link DataGridRow}; body.tsx writes `gridRowStart` through `rowRef`.
 */
export const DataGridGroupRow = memo(function DataGridGroupRow({
  viewRowIndex,
  renderedColumns,
  markerWidth,
  rowMarkers,
  rowRef,
  getGridLine,
  ariaRowIndexOffset,
  renderGroupLabel,
  noBottomLine,
}: DataGridGroupRowProps): ReactNode {
  const [initialGridLine] = useState(() => getGridLine(viewRowIndex));
  const meta = useDataGridGroupRow(viewRowIndex);
  const cellState = useDataGridRowCellState(viewRowIndex);
  const { cellErrorScope, cellTypes, labels } = useDataGridCellContext();
  const locale = useDataGridSelector((s) => s.locale);
  const visibleColumns = useDataGridVisibleColumns();
  const pivot = useDataGridSelector((s) => s.pivot !== null);
  const columnHeader = useDataGridSelector((s) => {
    const column = s.columns.find((candidate) => candidate.id === meta?.node.columnId);
    return column ? columnLabelText(column) : (meta?.node.columnId ?? "");
  });
  if (!meta) return null;
  const { node, expanded, expandable } = meta;
  const markerColOffset = markerWidth > 0 ? 2 : 1;
  const span = Math.min(groupLabelSpan(visibleColumns), visibleColumns.length);
  const labelText = node.label || labels.grouping.empty;
  const ctx: GroupLabelCtx = { groupId: node.id, columnId: node.columnId, key: node.key, label: labelText, count: node.count, depth: node.depth, expanded };
  const labelActive = cellState.activeCol !== null && cellState.activeCol < span;
  const labelRangeSelected = cellState.selectedColRanges.some(([start]) => start < span);
  const labelSelected = labelActive || labelRangeSelected;
  const defaultLabel = labels.grouping.rowLabel(columnHeader, labelText, node.count);
  return (
    <div
      ref={rowRef}
      role="row"
      aria-rowindex={viewRowIndex + 2 + ariaRowIndexOffset}
      aria-level={meta.level}
      aria-expanded={expandable ? expanded : undefined}
      aria-posinset={meta.posInSet}
      aria-setsize={meta.setSize}
      data-grid-row-index={viewRowIndex}
      data-grid-group-row=""
      data-group-depth={node.depth}
      className={cn("group/row bg-muted/40 font-medium data-hovered:bg-muted/60", noBottomLine && NO_BOTTOM_LINE)}
      style={{ display: "grid", gridTemplateColumns: "subgrid", gridColumn: "1 / -1", gridRowStart: initialGridLine }}
    >
      {rowMarkers !== "none" && <DataGridGroupMarkerCell />}
      <GroupCell
        viewRowIndex={viewRowIndex}
        col={0}
        columnId={visibleColumns[0]?.id ?? node.columnId}
        startTrack={markerColOffset}
        span={span}
        isActive={labelActive}
        isSelected={labelSelected}
      >
        <span
          data-grid-group-label=""
          style={{ paddingInlineStart: `calc(var(--grid-group-indent, 1rem) * ${node.depth})`, insetInlineStart: LABEL_SCROLL_OFFSET, maxWidth: `calc(100cqi - ${LABEL_SCROLL_OFFSET})` }}
          className={cn("relative flex min-w-0 items-center gap-1", GROUP_TINT, labelRangeSelected && GROUP_SELECTED_TINT)}
        >
          {expandable && <DataGridGroupToggle groupId={node.id} label={labelText} expanded={expanded} />}
          <span className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap">
            {renderGroupLabel ? (
              <RenderBoundary scope={cellErrorScope} slot="renderGroupLabel" row={node} value={expanded} fallback={defaultLabel}>
                <RenderFunction render={renderGroupLabel} ctx={ctx} />
              </RenderBoundary>
            ) : (
              defaultLabel
            )}
          </span>
        </span>
      </GroupCell>
      {renderedColumns.map(({ column, index }) => {
        if (index < span) return null;
        const isActive = cellState.activeCol === index;
        const inRange = colRangesContain(cellState.selectedColRanges, index);
        const pinned = column.pin !== undefined;
        const isSearchMatch = pivot && !pinned && (cellState.searchMatchCols?.has(index) ?? false);
        return (
          <GroupCell
            key={column.id}
            viewRowIndex={viewRowIndex}
            col={index}
            columnId={column.id}
            startTrack={index + markerColOffset}
            isActive={isActive}
            isSelected={isActive || inRange}
            isSearchMatch={isSearchMatch}
            pin={column.pin}
            className={cn(
              cellTypes[column.type ?? "text"]?.numeric === true && "justify-end tabular-nums",
              pinned ? cn(GROUP_TINT, isActive && inRange && GROUP_SELECTED_TINT) : isSearchMatch && SEARCH_MATCH_PAINT,
            )}
          >
            <span className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap">{column.aggregate === undefined ? null : aggregateText(column, aggregateOf(node, column), cellTypes, locale)}</span>
          </GroupCell>
        );
      })}
    </div>
  );
});
