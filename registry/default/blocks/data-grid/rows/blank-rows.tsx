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
import { draftRowOf, layoutGeometryOf } from "../store/spare-row-view";
import type { AnyColumnDef } from "../store/types";
import { exceedsBrowserCap } from "../virtualization/row-geometry";
import { getElementStore } from "../virtualization/use-scroll-snapshot";
import { markerContent } from "./marker-width";

/** Asks the store for more blank rows while the user scrolls to their end, and gives them back once the scroll rests above. */
function useBlankRowGrowth(scrollRef: RefObject<HTMLElement | null>, { dataRowTop, bottomInset }: { dataRowTop: number; bottomInset: number }): void {
  const storeApi = useDataGridRawStore();
  useEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    const elementStore = getElementStore(element);
    const fit = () => {
      const state = storeApi.getState();
      if (state.spareRow !== "grow") return;
      const geometry = layoutGeometryOf(state);
      // a scaled scroll range answers its end for every new height, so growth there would never stop
      if (exceedsBrowserCap(geometry.total)) return;
      const { scrollTop, clientHeight, isScrolling } = elementStore.getSnapshot();
      const bottomRow = geometry.indexAt(scrollTop + clientHeight - dataRowTop - bottomInset);
      getInternalActions(storeApi)._fitBlankRows(bottomRow - state.viewIndex.length, !isScrolling);
    };
    fit();
    return elementStore.subscribe(fit);
  }, [scrollRef, storeApi, dataRowTop, bottomInset]);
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

type ActiveBlankCellProps = { row: number; column: AnyColumnDef; index: number; colOffset: number };

/** The one blank cell that is an element: it holds the focus and the editor. */
function ActiveBlankCell({ row, column, index, colOffset }: ActiveBlankCellProps): ReactNode {
  const cellRef = useRef<HTMLDivElement | null>(null);
  const editing = useDataGridStore((s) => (s.editing !== null && s.spareDraft !== null && s.editing.rowId === s.spareDraft.rowId && draftRowOf(s) === row ? s.editing : null));
  useCellFocus(cellRef, { isActive: true, isEditing: editing !== null, errorMessage: null });
  const draft = useDataGridStore((s) => s.spareDraft);
  const editingError = useDataGridStore((s) => s.editingError);
  const editingRejectionCount = useDataGridStore((s) => s.editingRejectionCount);
  if (editing !== null && draft !== null && editing.columnId === column.id) {
    return (
      <DataGridCell
        row={draft.row}
        rowId={draft.rowId}
        viewRowIndex={row}
        column={column}
        viewColumnIndex={index}
        gridColOffset={colOffset}
        isActive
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
  const active = useDataGridStore((s) => (s.activeCell !== null && s.activeCell.row >= s.viewIndex.length ? s.activeCell : null));
  useBlankRowGrowth(scrollRef, { dataRowTop: headerHeight + pinnedTopHeight, bottomInset: pinnedBottomHeight });
  const colOffset = layout.markerWidth > 0 ? 2 : 1;
  const rows = Array.from({ length: Math.max(0, end - start) }, (_, i) => start + i);
  const lines = { rows, firstRow, rowHeight };
  const activeColumn = active === null ? undefined : renderedColumns.find(({ index }) => index === active.col);
  const layer: CSSProperties = { position: "absolute", top, insetInlineStart: 0, display: "grid", gridTemplateColumns: template, gridTemplateRows: `${count * rowHeight}px` };
  return (
    <div data-grid-blank-rows="" style={layer} className="cursor-cell" onClick={interaction.onBlankClick} onDoubleClick={interaction.onBlankDoubleClick}>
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
      {active !== null && activeColumn !== undefined && (
        <div
          role="row"
          aria-rowindex={ariaRowIndex + active.row - firstRow}
          data-blank-row=""
          style={{ position: "absolute", top: (active.row - firstRow) * rowHeight, insetInlineStart: 0, display: "grid", gridTemplateColumns: template, gridTemplateRows: `${rowHeight}px` }}
        >
          <ActiveBlankCell key={`${active.row}-${activeColumn.column.id}`} row={active.row} column={activeColumn.column} index={activeColumn.index} colOffset={colOffset} />
        </div>
      )}
    </div>
  );
}
