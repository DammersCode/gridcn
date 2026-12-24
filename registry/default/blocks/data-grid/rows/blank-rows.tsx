"use client";

import { Fragment, useEffect, useRef, type CSSProperties, type MouseEvent, type ReactNode, type RefObject } from "react";
import { cn } from "@/lib/utils";
import { DataGridCell, useCellFocus } from "../cell";
import { COLUMN_BORDER } from "../columns/column-border";
import { pinnedInsetStyle } from "../columns/pinned-inset-style";
import { cellLayer, GRID_LAYER } from "../layers";
import { isCellEditorEvent } from "../interaction/portaled-events";
import { useDataGridRootContext } from "../layout-context";
import { useDataGridLabels, useDataGridRowMarkers } from "../store/hooks";
import { getInternalActions } from "../store/internal-actions";
import { useDataGridRawStore, useDataGridStore } from "../store/provider";
import { canGrowBlankRows, editsSpareDraft, layoutGeometryOf } from "../store/spare-row-view";
import type { AnyColumnDef } from "../store/types";
import { getElementStore } from "../virtualization/use-scroll-snapshot";
import { markerContent } from "./marker-width";

/** Asks the store for more blank rows while the user scrolls to their end, and gives them back once the scroll rests with data rows in view. */
function useBlankRowGrowth(scrollRef: RefObject<HTMLElement | null>, { dataRowTop, bottomInset }: { dataRowTop: number; bottomInset: number }): void {
  const storeApi = useDataGridRawStore();
  useEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    const elementStore = getElementStore(element);
    const fit = () => {
      const state = storeApi.getState();
      if (!canGrowBlankRows(state)) return;
      const { scrollTop, clientHeight, isScrolling } = elementStore.getSnapshot();
      // a grid without a bounded height is as tall as its rows, so filling it never ends
      if (!isScrolling && clientHeight > window.innerHeight) return;
      const geometry = layoutGeometryOf(state);
      const bottomRow = geometry.indexAt(scrollTop + clientHeight - dataRowTop - bottomInset);
      const dataInView = geometry.indexAt(scrollTop) < state.viewIndex.length;
      getInternalActions(storeApi)._fitBlankRows(bottomRow - state.viewIndex.length, !isScrolling && dataInView);
    };
    fit();
    return elementStore.subscribe(fit);
  }, [scrollRef, storeApi, dataRowTop, bottomInset]);
}

/** The press already focused the blank cell; the default action moves the focus on to the grid root. */
function keepCellFocus(event: MouseEvent<HTMLElement>): void {
  if (!isCellEditorEvent(event)) event.preventDefault();
}

type RowLinesProps = { rows: readonly number[]; firstRow: number; rowHeight: number; numberOf?: ((row: number) => string) | undefined };

/** The bottom border of each blank row, and its number in the marker column. */
function RowLines({ rows, firstRow, rowHeight, numberOf }: RowLinesProps): ReactNode {
  return rows.map((row) => (
    <div key={row} className="pointer-events-none absolute inset-x-0 flex items-center justify-center border-b border-border text-xs tabular-nums text-muted-foreground" style={{ top: (row - firstRow) * rowHeight, height: rowHeight }}>
      {numberOf?.(row)}
    </div>
  ));
}

type BlankCellProps = { column: AnyColumnDef; index: number; colOffset: number };

/** The editor of the open draft; it stays mounted while the cursor is elsewhere, so its blur can commit. */
function BlankCellEditor({ column, index, colOffset }: BlankCellProps): ReactNode {
  const editing = useDataGridStore((s) => s.editing);
  const draft = useDataGridStore((s) => s.spareDraft);
  const isActive = useDataGridStore((s) => s.activeCell !== null && s.activeCell.row === s.editing?.coord.row && s.activeCell.col === index);
  const editingError = useDataGridStore((s) => s.editingError);
  const editingRejectionCount = useDataGridStore((s) => s.editingRejectionCount);
  if (editing === null || draft === null) return null;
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

/** The active blank cell: it holds the focus and the ring. */
function ActiveBlankCell({ column, index, colOffset }: BlankCellProps): ReactNode {
  const cellRef = useRef<HTMLDivElement | null>(null);
  useCellFocus(cellRef, { isActive: true, isEditing: false, errorMessage: null });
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
      className="outline-none ring-2 ring-inset ring-primary forced-colors:outline-2 forced-colors:-outline-offset-2 forced-colors:outline-[Highlight]"
      style={{ gridColumnStart: index + colOffset, ...pinnedInsetStyle(column.pin, index), zIndex: cellLayer(Boolean(column.pin), true) }}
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
  /** The top of `firstRow` inside the canvas. */
  top: number;
  /** `aria-rowindex` of `firstRow`. */
  ariaRowIndex: number;
};

/** The blank area after the last row. Its rows and columns are lines, not cells: a scroll mounts one element per row. */
export function DataGridBlankRows({ firstRow, start, end, count, top, ariaRowIndex }: DataGridBlankRowsProps): ReactNode {
  const { scrollRef, renderedColumns, layout, template, rowHeight, headerHeight, pinnedTopHeight, pinnedBottomHeight, interaction } = useDataGridRootContext();
  const labels = useDataGridLabels();
  const content = markerContent(useDataGridRowMarkers());
  const edited = useDataGridStore((s) => (s.editing !== null && editsSpareDraft(s, s.editing) ? s.editing : null));
  const active = useDataGridStore((s) => (s.activeCell !== null && s.activeCell.row >= s.viewIndex.length ? s.activeCell : null));
  useBlankRowGrowth(scrollRef, { dataRowTop: headerHeight + pinnedTopHeight, bottomInset: pinnedBottomHeight });
  const colOffset = layout.markerWidth > 0 ? 2 : 1;
  const rows = Array.from({ length: Math.max(0, end - start) }, (_, i) => start + i);
  const lines = { rows, firstRow, rowHeight };
  const rowOf = (row: number, children: ReactNode) => (
    <div
      role="row"
      aria-rowindex={ariaRowIndex + row - firstRow}
      data-blank-row=""
      style={{ position: "absolute", top: (row - firstRow) * rowHeight, insetInlineStart: 0, display: "grid", gridTemplateColumns: template, gridTemplateRows: `${rowHeight}px` }}
    >
      {children}
    </div>
  );
  const cellAt = (col: number | undefined) => renderedColumns.find(({ index }) => index === col);
  const editedCell = cellAt(edited?.coord.col);
  const activeCell = active !== null && active.row === edited?.coord.row && active.col === edited.coord.col ? undefined : cellAt(active?.col);
  const layer: CSSProperties = { position: "absolute", top, insetInlineStart: 0, display: "grid", gridTemplateColumns: template, gridTemplateRows: `${count * rowHeight}px` };
  return (
    <div data-grid-blank-rows="" style={layer} className="cursor-cell" onPointerDown={interaction.onBlankPointerDown} onMouseDown={keepCellFocus} onClick={interaction.onBlankClick} onDoubleClick={interaction.onBlankDoubleClick}>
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
          <RowLines {...lines} numberOf={content === "number" || content === "both" ? (row) => labels.grid.number(row + 1) : undefined} />
        </div>
      )}
      {renderedColumns.map(({ column, index }) => (
        <div
          key={column.id}
          aria-hidden="true"
          data-pinned={column.pin || undefined}
          className={cn(COLUMN_BORDER, column.pin && "bg-background")}
          style={{ gridColumnStart: index + colOffset, gridRow: 1, ...pinnedInsetStyle(column.pin, index), zIndex: cellLayer(Boolean(column.pin), false) }}
        >
          {column.pin && <RowLines {...lines} />}
        </div>
      ))}
      {active !== null && activeCell && <Fragment key={`${active.row}-${activeCell.column.id}`}>{rowOf(active.row, <ActiveBlankCell {...activeCell} colOffset={colOffset} />)}</Fragment>}
      {edited !== null && editedCell && <Fragment key={edited.session}>{rowOf(edited.coord.row, <BlankCellEditor {...editedCell} colOffset={colOffset} />)}</Fragment>}
    </div>
  );
}
