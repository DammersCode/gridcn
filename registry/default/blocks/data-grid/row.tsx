"use client";

import { memo, useState, type PointerEvent as ReactPointerEvent, type Ref } from "react";
import { cn } from "@/lib/utils";
import { CLEAR_BOTTOM_LINE, NO_BOTTOM_LINE } from "./columns/column-border";
import { useShallow } from "zustand/react/shallow";
import { useDataGridRowCellState, useDataGridStore, useDataGridRawStore } from "./store";
import { dataIndexAt } from "./store/view-rows";
import { isDataRowSelectable } from "./store/selectable-rows";
import { isRowChanged } from "./store/changed-rows";
import { GRID_ATTR } from "./data-attributes";
import { markerContent } from "./rows/marker-width";
import { colRangesContain } from "./selection/selected-col-ranges-for-row";
import { DataGridCell } from "./cell";
import { DataGridMarkerCell } from "./rows/marker-cell";
import { useDataGridTreeCellMeta, type TreeCellMeta } from "./rows/tree-cell-meta";
import { useDataGridDetailCellMeta, type DetailCellMeta } from "./rows/detail-cell-meta";
import type { MarkerCellRenderer, RenderedColumn } from "./layout-context";
import type { RowMarkersMode } from "./types";
import { dataHeightOf } from "./virtualization/row-geometry";
import type { CellClassNameReader, RowClassNameReader } from "./rows/use-class-name-revision";
import { AutoRowHeight } from "./rows/auto-row-height";
import type { HandleMoveBlock } from "./store/row-moves";

export type DataGridRowProps = {
  viewRowIndex: number;
  /** The row's `getRowId()` value (a hole's placeholder id); `undefined` only for a view index past the end. */
  rowId: string | undefined;
  renderedColumns: readonly RenderedColumn[];
  markerWidth: number;
  readOnly?: boolean | undefined;
  /** 'none' renders no marker cell for this row. */
  rowMarkers: RowMarkersMode;
  onMarkerPointerDown: (viewRowIndex: number, event: ReactPointerEvent<HTMLElement>) => void;
  /** Attach to the marker's checkbox pointerdown ('checkbox'/'both' modes). */
  onMarkerCheckboxPointerDown: (viewRowIndex: number, event: ReactPointerEvent<HTMLElement>) => void;
  /** Attach to the marker cell's reorder-drag pointerdown. Stable identity (body's hook instance). */
  onMarkerReorderPointerDown: (viewRowIndex: number, event: ReactPointerEvent<HTMLElement>) => void;
  /** Custom marker renderer; passed down so the memoized marker cell never reads the column-window-sensitive root context. */
  renderMarker?: MarkerCellRenderer | undefined;
  /** The report scope of a `renderMarker` throw; undefined lets it reach the app. */
  cellErrorScope?: object | undefined;
  /** True while this row is the reorder-drag source (dims the marker cell). Flips at most twice per gesture. */
  isRowReorderDragging: boolean;
  /** Why a row move does nothing now; the drag handle shows it disabled. One value for every row. */
  moveBlock?: HandleMoveBlock | null | undefined;
  /** Forwarded to the row's own root div — body.tsx uses it to write `gridRowStart` imperatively (see below). */
  rowRef: Ref<HTMLDivElement>;
  /** Stable lookup of the grid line a mounting row starts on, so its cells' layout effects already see it placed. */
  getGridLine: (viewRowIndex: number) => number;
  /** Rows above the data rows beyond the first header row (extra header rows plus the pinned-top band) — shifts `aria-rowindex`; 0 with one header row and no band. */
  ariaRowIndexOffset: number;
  /** Row class hook; a stable function (it reads the consumer's latest callback), so this memoized row's props stay shallow-equal across ticks. */
  getRowClassName?: RowClassNameReader | undefined;
  /** Changes when the class hooks return different classes for the rendered rows; re-renders the row and its cells. */
  classNameRevision?: number | undefined;
  /** Forwarded to each cell; see {@link DataGridRowProps.getRowClassName}. */
  getCellClassName?: CellClassNameReader | undefined;
  /** Set only while the view has a row hierarchy: the level, 1-based position, and size of this row inside its parent (`aria-level`, `aria-posinset`, `aria-setsize`; the position also numbers the row marker). Plain numbers keep the memoized row stable. */
  groupLevel?: number | undefined;
  groupPosInSet?: number | undefined;
  groupSetSize?: number | undefined;
  /** The tree cell meta of this row; {@link DataGridTreeRow} sets it, so a flat grid pays no subscription for it. */
  tree?: TreeCellMeta | null | undefined;
  /** The detail cell meta of this row; set only in a grid with `renderDetail`. */
  detail?: DetailCellMeta | undefined;
  /** The grid row height while the rows can have their own heights: rows whose `getRowHeight` returns "auto" measure their cells. */
  autoMinHeight?: number | undefined;
  /** The last row touches the frame of the grid or a bottom band, which draws its bottom line. */
  noBottomLine?: boolean | undefined;
};

/**
 * One data row, a direct subgrid child of the canvas (a positioning wrapper would break the subgrid
 * column tracks). body.tsx writes `gridRowStart` imperatively from the trailing grid origin through
 * `rowRef`, so the row's position stays out of its memo props.
 */
export const DataGridRow = memo(function DataGridRow({
  viewRowIndex,
  rowId,
  renderedColumns,
  markerWidth,
  readOnly,
  rowMarkers,
  onMarkerPointerDown,
  onMarkerCheckboxPointerDown,
  onMarkerReorderPointerDown,
  renderMarker,
  cellErrorScope,
  isRowReorderDragging,
  moveBlock,
  rowRef,
  getGridLine,
  ariaRowIndexOffset,
  getRowClassName,
  getCellClassName,
  classNameRevision,
  groupLevel,
  groupPosInSet,
  groupSetSize,
  tree,
  detail,
  autoMinHeight,
  noBottomLine,
}: DataGridRowProps) {
  const [initialGridLine] = useState(() => getGridLine(viewRowIndex));
  // One subscription for the row and its data index; the index counts only with a row class hook or a custom marker, so a grid without one never re-renders a row for an index shift.
  const { row, dataRowIndex, selectable } = useDataGridStore(
    useShallow((s) => {
      const index = dataIndexAt(s, viewRowIndex);
      return { row: index === undefined ? undefined : s.data[index], dataRowIndex: getRowClassName === undefined && renderMarker === undefined ? -1 : (index ?? -1), selectable: index === undefined || isDataRowSelectable(s, index) };
    }),
  );
  // context only, no store subscription: the mark changes with the row object, which already re-renders the row
  const storeApi = useDataGridRawStore();
  // Mount-time data part of a shared detail track, so the server HTML has it; body.tsx rewrites it imperatively.
  const [initialDataHeight] = useState(() => {
    const geometry = storeApi.getState().rowGeometry;
    return geometry.detailOf(viewRowIndex) > 0 ? dataHeightOf(geometry, viewRowIndex) : 0;
  });
  // One subscription for the row's interactive cell state, stable across ticks that do not touch this row.
  const cellState = useDataGridRowCellState(viewRowIndex);
  // marker column occupies grid track 1 when present, so every data column shifts one track right
  const markerColOffset = markerWidth > 0 ? 2 : 1;
  // A hole in `data` (lazy loading) renders skeleton cells; its load re-renders the row like any other row change.
  const isSkeleton = row === undefined;
  const markerKind = markerContent(rowMarkers);
  const hasCheckboxMarker = markerKind === "checkbox" || markerKind === "both";
  // Only a view index past the end has no id; a lazy hole has a placeholder id.
  if (rowId === undefined) return null;
  return (
    <div
      ref={rowRef}
      role="row"
      aria-rowindex={viewRowIndex + 2 + ariaRowIndexOffset}
      aria-level={groupLevel}
      aria-posinset={groupPosInSet}
      aria-setsize={groupSetSize}
      data-grid-row-index={viewRowIndex}
      aria-busy={isSkeleton || cellState.saveStatus === "saving" || undefined}
      {...(cellState.saveStatus === undefined ? undefined : { [GRID_ATTR.saveStatus]: cellState.saveStatus })}
      {...(cellState.stale ? { [GRID_ATTR.rowStale]: "" } : undefined)}
      {...(isRowChanged(storeApi.getState().actions, row) ? { [GRID_ATTR.rowChanged]: "" } : undefined)}
      aria-selected={cellState.checked ? true : hasCheckboxMarker ? false : undefined}
      // Named group: pinned and marker cells follow the row hover via CSS only, never React state.
      className={cn("group/row data-hovered:bg-muted/50 data-[save-status=saving]:text-muted-foreground data-[save-status=failed]:bg-destructive/10", noBottomLine && (autoMinHeight === undefined ? NO_BOTTOM_LINE : CLEAR_BOTTOM_LINE), row === undefined ? undefined : getRowClassName?.({ row, rowId, viewRowIndex, dataRowIndex }, classNameRevision ?? 0))}
      style={{
        display: "grid",
        gridTemplateColumns: "subgrid",
        gridColumn: "1 / -1",
        // Mount-time line only; body.tsx rewrites it imperatively.
        gridRowStart: initialGridLine,
        ...(initialDataHeight > 0 && { height: initialDataHeight, alignSelf: "start" }),
      }}
    >
      {rowMarkers !== "none" && (
        // marker column still shows the row number for a skeleton row — it's index-derived, not read from `row`.
        <DataGridMarkerCell
          mode={rowMarkers}
          viewRowIndex={viewRowIndex}
          rowId={rowId}
          onPointerDown={onMarkerPointerDown}
          onCheckboxPointerDown={onMarkerCheckboxPointerDown}
          onReorderPointerDown={onMarkerReorderPointerDown}
          renderMarker={renderMarker}
          // the built-in marker reads neither, so a row edit or an index shift does not re-render it
          row={renderMarker === undefined ? undefined : row}
          dataRowIndex={renderMarker === undefined ? -1 : dataRowIndex}
          cellErrorScope={cellErrorScope}
          isReorderDragging={isRowReorderDragging}
          moveBlock={moveBlock}
          rowNumber={groupPosInSet}
          selectable={selectable}
          checked={cellState.checked}
          mixed={cellState.mixed}
          inCellRange={cellState.inCellRange}
          cellSelected={cellState.cellSelected}
        />
      )}
      {/* before the cells: the last child of a row is its last cell, which drops its line at the frame */}
      {autoMinHeight !== undefined && !isSkeleton && <AutoRowHeight row={row} rowId={rowId} viewRowIndex={viewRowIndex} minHeight={autoMinHeight} />}
      {renderedColumns.map(({ column, index }) => {
        const isActive = cellState.activeCol === index;
        const isEditing = cellState.editingCol === index;
        return (
          <DataGridCell
            key={column.id}
            row={row}
            rowId={rowId}
            viewRowIndex={viewRowIndex}
            column={column}
            viewColumnIndex={index}
            gridColOffset={markerColOffset}
            gridReadOnly={readOnly}
            getCellClassName={getCellClassName}
            classNameRevision={classNameRevision}
            isActive={isActive}
            isEditing={isEditing}
            initialText={isEditing ? cellState.editingInitialText : undefined}
            editSession={isEditing ? cellState.editingSession : undefined}
            editingError={isEditing ? cellState.editingError : null}
            editingRejectionCount={isEditing ? cellState.editingRejectionCount : 0}
            isSearchMatch={cellState.searchMatchCols?.has(index) ?? false}
            isSelected={column.selectable !== false && (isActive || colRangesContain(cellState.selectedColRanges, index))}
            isSkeleton={isSkeleton}
            isFlashing={cellState.flashingCols?.has(index) ?? false}
            cellError={cellState.errorCols?.get(index) ?? null}
            tree={tree?.col === index ? tree : undefined}
            detail={detail?.col === index ? detail : undefined}
          />
        );
      })}
    </div>
  );
});

/** A {@link DataGridRow} of a view with a row hierarchy: it adds the one subscription the tree column cell reads. */
export const DataGridTreeRow = memo(function DataGridTreeRow(props: Omit<DataGridRowProps, "tree">) {
  return <DataGridRow {...props} tree={useDataGridTreeCellMeta(props.viewRowIndex)} />;
});

/** A {@link DataGridRow} of a grid with `renderDetail`: it adds the one subscription the detail toggle cell reads. */
export const DataGridDetailToggleRow = memo(function DataGridDetailToggleRow(props: Omit<DataGridRowProps, "detail">) {
  return <DataGridRow {...props} detail={useDataGridDetailCellMeta(props.viewRowIndex)} />;
});

/** A {@link DataGridTreeRow} of a grid with `renderDetail`. */
export const DataGridDetailToggleTreeRow = memo(function DataGridDetailToggleTreeRow(props: Omit<DataGridRowProps, "tree" | "detail">) {
  return <DataGridRow {...props} tree={useDataGridTreeCellMeta(props.viewRowIndex)} detail={useDataGridDetailCellMeta(props.viewRowIndex)} />;
});
