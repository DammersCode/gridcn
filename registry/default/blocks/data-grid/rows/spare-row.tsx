"use client";

import { memo, useRef, type CSSProperties, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { Plus } from "lucide-react";
import { cn } from "@/lib/utils";
import { DataGridCell, useCellFocus } from "../cell";
import { COLUMN_BORDER, NO_BOTTOM_LINE, NO_LAST_END_LINE } from "../columns/column-border";
import { pinnedInsetStyle } from "../columns/pinned-inset-style";
import { cellLayer, GRID_LAYER } from "../layers";
import { useDataGridRootContext, type GridColumnLayout, type RenderedColumn } from "../layout-context";
import { useDataGridLabels } from "../store/hooks";
import { getInternalActions } from "../store/internal-actions";
import { useDataGridRawStore, useDataGridStore } from "../store/provider";
import { spareRowMode } from "../store/spare-row-view";
import type { AnyColumnDef } from "../store/types";

/** Where the spare row draws: stuck to the viewport bottom, or after the last row in the canvas. */
export type SpareRowPlacement = NonNullable<ReturnType<typeof spareRowMode>>;

/** The spare row's draw mode, or `null` while it does not show. */
export const useSpareRowMode = (): SpareRowPlacement | null => useDataGridStore(spareRowMode);

type SpareCellProps = { column: AnyColumnDef; index: number; colOffset: number; active: boolean; placeholder: ReactNode };

// the row adds on click, so a press never arms a range drag or selects a cell
const stopPress = (event: ReactPointerEvent<HTMLDivElement>) => event.stopPropagation();

function SpareCell({ column, index, colOffset, active, placeholder }: SpareCellProps): ReactNode {
  const cellRef = useRef<HTMLDivElement | null>(null);
  useCellFocus(cellRef, { isActive: active, isEditing: false, errorMessage: null });
  const style: CSSProperties = { gridColumnStart: index + colOffset, ...pinnedInsetStyle(column.pin, index), zIndex: cellLayer(Boolean(column.pin), active) };
  return (
    <div
      ref={cellRef}
      role="gridcell"
      aria-colindex={index + 1}
      aria-selected={active || undefined}
      tabIndex={active ? 0 : -1}
      data-column-id={column.id}
      data-pinned={column.pin || undefined}
      data-readonly={column.readOnly === true || undefined}
      data-active={active || undefined}
      className={cn(
        "relative flex cursor-pointer items-center border-b border-border px-2 outline-none",
        placeholder ? "overflow-visible" : "overflow-hidden",
        // the spare row draws no column lines, only a pinned band keeps its edge
        column.pin && ["bg-background", COLUMN_BORDER],
      )}
      style={style}
      onPointerDown={stopPress}
    >
      {placeholder}
    </div>
  );
}

type DataGridSpareRowProps = {
  placement: SpareRowPlacement;
  renderedColumns: readonly RenderedColumn[];
  layout: GridColumnLayout;
  template: string;
  rowHeight: number;
  /** The row's top inside its layer: a CSS length. */
  top: string;
  ariaRowIndex: number;
};

/** The empty row after the last row: a click adds an empty row, and typing, paste or fill into it creates a filled one, each through `createRow`. */
export const DataGridSpareRow = memo(function DataGridSpareRow({ placement, renderedColumns, layout, template, rowHeight, top, ariaRowIndex }: DataGridSpareRowProps): ReactNode {
  const storeApi = useDataGridRawStore();
  const labels = useDataGridLabels().spareRow;
  const activeCol = useDataGridStore((s) => (s.activeCell !== null && s.activeCell.row === s.viewIndex.length ? s.activeCell.col : -1));
  const editing = useDataGridStore((s) => (s.editing !== null && s.spareDraft !== null && s.editing.rowId === s.spareDraft.rowId ? s.editing : null));
  const draft = useDataGridStore((s) => s.spareDraft);
  const editingError = useDataGridStore((s) => s.editingError);
  const editingRejectionCount = useDataGridStore((s) => s.editingRejectionCount);
  const placeholderCol = useDataGridStore((s) => s.visibleColumns.findIndex((column) => column.readOnly !== true && column.selectable !== false));
  const colOffset = layout.markerWidth > 0 ? 2 : 1;
  const style: CSSProperties = {
    position: "absolute",
    insetInlineStart: 0,
    top,
    display: "grid",
    gridTemplateColumns: template,
    gridAutoRows: `${rowHeight}px`,
    height: rowHeight,
    ...(placement === "sticky" && {
      zIndex: GRID_LAYER.pinnedRowBand,
      // tracks the column canvas horizontally like the pinned row bands
      transform: "translate3d(calc(var(--grid-dir, -1) * var(--grid-scroll-left, 0px)), 0, 0)",
    }),
  };
  // a portaled editor popup bubbles its clicks through the React tree, not through this row
  const addRow = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (!(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return;
    getInternalActions(storeApi)._addSpareRow();
  };
  const fillsBottom = useDataGridRootContext().fillsBottom;
  const atBand = placement === "sticky" && fillsBottom;
  const plus = <Plus aria-hidden="true" className="size-3.5 shrink-0" />;
  return (
    <div role="rowgroup" data-grid-spare-row-layer={placement} style={style} className={cn(placement === "sticky" && "bg-background")}>
      <div role="row" aria-rowindex={ariaRowIndex} aria-label={labels.rowName} data-spare-row="" onClick={addRow} className={cn("group/row relative cursor-pointer text-muted-foreground", fillsBottom && NO_BOTTOM_LINE, atBand && "border-t border-border", layout.fillsEnd && NO_LAST_END_LINE)} style={{ display: "grid", gridTemplateColumns: "subgrid", gridColumn: "1 / -1", gridRowStart: 1 }}>
        {layout.markerWidth > 0 && (
          <div
            role="gridcell"
            data-grid-marker-cell=""
            className={cn("flex items-center justify-center border-b border-border bg-[color-mix(in_srgb,var(--color-muted)_40%,var(--color-background))]", COLUMN_BORDER)}
            style={{ gridColumnStart: 1, position: "relative", insetInlineStart: "var(--grid-scroll-left, 0px)", zIndex: GRID_LAYER.markerCell }}
          >
            <button type="button" tabIndex={-1} aria-label={labels.placeholder} className="flex size-full cursor-pointer items-center justify-center outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary">
              {plus}
            </button>
          </div>
        )}
        {activeCol !== -1 && editing === null && (
          <div
            aria-hidden="true"
            data-grid-spare-ring=""
            className="pointer-events-none absolute inset-0 ring-2 ring-inset ring-primary forced-colors:outline-2 forced-colors:-outline-offset-2 forced-colors:outline-[Highlight]"
            style={{ zIndex: GRID_LAYER.spareRowRing }}
          />
        )}
        {renderedColumns.map(({ column, index }) =>
          editing !== null && draft !== null && editing.columnId === column.id ? (
            <DataGridCell
              key={column.id}
              row={draft.row}
              rowId={draft.rowId}
              viewRowIndex={editing.coord.row}
              column={column}
              viewColumnIndex={index}
              gridColOffset={colOffset}
              isActive={index === activeCol}
              isEditing
              initialText={editing.initialText}
              editSession={editing.session}
              editingError={editingError}
              editingRejectionCount={editingRejectionCount}
            />
          ) : (
            <SpareCell
              key={column.id}
              column={column}
              index={index}
              colOffset={colOffset}
              active={index === activeCol}
              placeholder={
                index === placeholderCol && editing === null ? (
                  // runs on over the empty spare cells like spreadsheet overflow text, above their borders
                  <span className="pointer-events-none absolute inset-y-0 start-2 z-1 flex items-center gap-1.5 whitespace-nowrap bg-background pe-1">
                    {layout.markerWidth === 0 && plus}
                    {labels.placeholder}
                  </span>
                ) : null
              }
            />
          ),
        )}
        {(layout.trackRights.at(-1) ?? 0) < layout.totalWidth && <div aria-hidden="true" data-grid-spare-end-cell="" className={cn("border-b border-border", COLUMN_BORDER)} style={{ gridColumn: "-2 / -1" }} />}
      </div>
    </div>
  );
});
