"use client";

import { useEffect, useRef, type CSSProperties, type ReactNode, type RefObject } from "react";
import { cn } from "@/lib/utils";
import { DataGridCell, useCellFocus } from "../cell";
import { COLUMN_BORDER } from "../columns/column-border";
import { pinnedInsetStyle } from "../columns/pinned-inset-style";
import { cellLayer, GRID_LAYER } from "../layers";
import { useDataGridRootContext } from "../layout-context";
import { useDataGridLabels, useDataGridRowMarkers } from "../store/hooks";
import { getInternalActions } from "../store/internal-actions";
import { useDataGridRawStore, useDataGridStore } from "../store/provider";
import { canGrowBlankRows, editsSpareDraft, layoutGeometryOf } from "../store/spare-row-view";
import type { AnyColumnDef, DataGridStoreState } from "../store/types";
import { getElementStore } from "../virtualization/use-scroll-snapshot";
import { ACTIVE_BLANK_PAINT, coversWrite, useLiveBlankCells } from "./live-blank-cells";
import { markerContent } from "./marker-width";

/** Asks the store for more blank rows while the user scrolls to their end, and gives them back once the scroll rests with data rows in view. */
function useBlankRowGrowth(scrollRef: RefObject<HTMLElement | null>, { dataRowTop, bottomInset }: { dataRowTop: number; bottomInset: number }): void {
  const storeApi = useDataGridRawStore();
  useEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    const elementStore = getElementStore(element);
    const fitRows = () => {
      const state = storeApi.getState();
      if (!canGrowBlankRows(state)) return;
      const { scrollTop, clientHeight, isScrolling } = elementStore.getSnapshot();
      if (clientHeight === 0) return;
      const geometry = layoutGeometryOf(state);
      const bottomRow = geometry.indexAt(scrollTop + clientHeight - dataRowTop - bottomInset);
      const dataInView = geometry.indexAt(scrollTop) < Math.max(1, state.viewIndex.length);
      // at rest, a grid without a bounded height is as tall as its rows, so filling it never ends
      const grow = isScrolling || clientHeight <= window.innerHeight;
      getInternalActions(storeApi)._fitBlankRows(bottomRow - state.viewIndex.length, { grow, shrink: !isScrolling && dataInView });
    };
    fitRows();
    return elementStore.subscribe(fitRows);
  }, [scrollRef, storeApi, dataRowTop, bottomInset]);
}

type RowLinesProps = { rows: readonly number[]; firstRow: number; rowHeight: number; numberOf?: ((row: number) => string) | undefined; activeRow?: number | undefined };

/** The bottom border of each blank row, and its number in the marker column. */
function RowLines({ rows, firstRow, rowHeight, numberOf, activeRow }: RowLinesProps): ReactNode {
  return rows.map((row) => (
    <div key={row} data-grid-blank-line={row} className="absolute inset-x-0 flex items-center justify-center border-b border-border text-xs tabular-nums text-muted-foreground data-hovered:bg-muted/50" style={{ top: (row - firstRow) * rowHeight, height: rowHeight }}>
      {row === activeRow && <div className="absolute inset-0 bg-primary/10" />}
      {numberOf?.(row)}
    </div>
  ));
}

type Editing = NonNullable<DataGridStoreState["editing"]>;
type BlankCellProps = { column: AnyColumnDef; index: number; colOffset: number; isActive: boolean; editing: Editing | null };

/** The active or edited blank cell. One component for both, so it knows whether the focus left the grid when the edit ended. */
function BlankCell({ column, index, colOffset, isActive, editing }: BlankCellProps): ReactNode {
  const cellRef = useRef<HTMLDivElement | null>(null);
  useCellFocus(cellRef, { isActive, isEditing: editing !== null, errorMessage: null });
  const draft = useDataGridStore((s) => s.spareDraft);
  const editingError = useDataGridStore((s) => s.editingError);
  const editingRejectionCount = useDataGridStore((s) => s.editingRejectionCount);
  if (editing !== null && draft !== null) {
    return (
      <DataGridCell
        row={draft.row}
        rowId={draft.rowId}
        viewRowIndex={editing.coord.row}
        column={column}
        viewColumnIndex={index}
        gridColOffset={colOffset}
        isActive={isActive}
        isEditing
        initialText={editing.initialText}
        editSession={editing.session}
        editingError={editingError}
        editingRejectionCount={editingRejectionCount}
      />
    );
  }
  return (
    <div
      ref={cellRef}
      role="gridcell"
      aria-colindex={index + 1}
      aria-selected
      tabIndex={0}
      data-column-id={column.id}
      data-pinned={column.pin || undefined}
      data-readonly={column.readOnly === true || undefined}
      data-active
      className={cn("border-b border-border outline-none", COLUMN_BORDER)}
      style={{ gridColumnStart: index + colOffset, gridRow: 1, ...pinnedInsetStyle(column.pin, index), zIndex: cellLayer(Boolean(column.pin), true) }}
    />
  );
}

export type DataGridBlankRowsProps = {
  /** The first blank row: the number of data rows in view. */
  firstRow: number;
  /** The blank rows in the row window, `[start, end)`. */
  start: number;
  end: number;
  count: number;
  rowHeight: number;
  /** The top of `firstRow` inside the canvas. */
  top: number;
  /** `aria-rowindex` of `firstRow`. */
  ariaRowIndex: number;
};

/** The blank area after the last row. Its rows and columns are lines, not cells: a scroll mounts one element per row. */
export function DataGridBlankRows({ firstRow, start, end, count, rowHeight, top, ariaRowIndex }: DataGridBlankRowsProps): ReactNode {
  const { scrollRef, renderedColumns, layout, template, headerHeight, pinnedTopHeight, pinnedBottomHeight, interaction } = useDataGridRootContext();
  const labels = useDataGridLabels();
  const content = markerContent(useDataGridRowMarkers());
  const editing = useDataGridStore((s) => (s.editing !== null && editsSpareDraft(s, s.editing) ? s.editing : null));
  const active = useDataGridStore((s) => (s.activeCell !== null && s.activeCell.row >= s.viewIndex.length ? s.activeCell : null));
  const liveCells = useLiveBlankCells(active, editing, firstRow);
  const writes = useDataGridStore((s) => s.blankWrites);
  useBlankRowGrowth(scrollRef, { dataRowTop: headerHeight + pinnedTopHeight, bottomInset: pinnedBottomHeight });
  const colOffset = layout.markerWidth > 0 ? 2 : 1;
  const rows = Array.from({ length: Math.max(0, end - start) }, (_, i) => start + i);
  const lines = { rows, firstRow, rowHeight };
  const layer: CSSProperties = { position: "absolute", top, insetInlineStart: 0, display: "grid", gridTemplateColumns: template, gridTemplateRows: `${count * rowHeight}px` };
  return (
    <div data-grid-blank-rows="" style={layer} className="cursor-cell" onPointerDown={interaction.onBlankPointerDown} onMouseDown={interaction.onBlankMouseDown} onDoubleClick={interaction.onBlankDoubleClick}>
      <div aria-hidden="true" className="relative" style={{ gridColumn: "1 / -1", gridRow: 1 }}>
        <RowLines {...lines} />
      </div>
      {layout.markerWidth > 0 && (
        <div
          aria-hidden="true"
          data-grid-blank-marker=""
          className={cn("bg-background", COLUMN_BORDER)}
          style={{ gridColumnStart: 1, gridRow: 1, position: "relative", insetInlineStart: "var(--grid-scroll-left, 0px)", zIndex: GRID_LAYER.markerCell }}
        >
          <RowLines {...lines} activeRow={active?.row} numberOf={content === "number" || content === "both" ? (row) => labels.grid.number(row + 1) : undefined} />
        </div>
      )}
      {renderedColumns.map(({ column, index }) => (
        <div
          key={column.id}
          aria-hidden="true"
          data-pinned={column.pin || undefined}
          className={cn(COLUMN_BORDER, column.pin ? "bg-background" : "pointer-events-none")}
          style={{ gridColumnStart: index + colOffset, gridRow: 1, ...pinnedInsetStyle(column.pin, index), zIndex: cellLayer(Boolean(column.pin), false) }}
        >
          {column.pin && <RowLines {...lines} />}
        </div>
      ))}
      {writes.map(({ id, rowId, coord, text }) => {
        const cell = rowId === null && !coversWrite(editing, coord) && renderedColumns.find(({ index }) => index === coord.col);
        return cell && (
          <div key={id} data-grid-blank-pending="" className="pointer-events-none flex items-center truncate px-2 text-muted-foreground" style={{ gridColumnStart: coord.col + colOffset, gridRow: 1, height: rowHeight, marginBlockStart: (coord.row - firstRow) * rowHeight, ...pinnedInsetStyle(cell.column.pin, coord.col), zIndex: cellLayer(Boolean(cell.column.pin), false) }}>
            {text}
          </div>
        );
      })}
      {liveCells.map(({ key, coord, isActive, edit }) => {
        const cell = renderedColumns.find(({ index }) => index === coord.col);
        return cell && (
          <div
            key={key}
            role="row"
            aria-rowindex={ariaRowIndex + coord.row - firstRow}
            data-blank-row=""
            data-grid-blank-line={coord.row}
            style={{ position: "absolute", top: (coord.row - firstRow) * rowHeight, insetInlineStart: 0, display: "grid", gridTemplateColumns: template, gridTemplateRows: `${rowHeight}px` }}
          >
            <BlankCell {...cell} colOffset={colOffset} isActive={isActive} editing={edit} />
            {isActive && (
              // a grid of its own: in the grid of the cell, it would push the editor into a second row
              <div aria-hidden="true" data-grid-blank-active="" className="pointer-events-none absolute inset-0" style={{ display: "grid", gridTemplateColumns: template }}>
                <div className="relative" style={{ gridColumnStart: coord.col + colOffset, ...pinnedInsetStyle(cell.column.pin, coord.col), zIndex: cellLayer(Boolean(cell.column.pin), true) }}>
                  <div className={ACTIVE_BLANK_PAINT} />
                </div>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
