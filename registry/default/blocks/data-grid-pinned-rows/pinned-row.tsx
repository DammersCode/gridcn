"use client";

import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { DataGridCell } from "@/registry/default/blocks/data-grid/data-grid";
import type { GridColumnLayout, RenderedColumn } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { isPivotColumn, useDataGridSelector, viewShapeOf, type DataGridStoreState } from "@/registry/default/blocks/data-grid/data-grid-sdk";

const columnIndexOf = (columns: DataGridStoreState["visibleColumns"], id: string | undefined): number => (id === undefined ? 0 : Math.max(0, columns.findIndex((column) => column.id === id)));
// A leaf tree lead and a detail toggle without a detail draw only their spacers, so the band text lines up with the data rows.
const BAND_TREE_LEAD = { level: 1, expanded: null, held: false } as const;
const BAND_DETAIL_TOGGLE = { hasDetail: false, open: false } as const;

export type DataGridPinnedRowProps = {
  /** The band this row belongs to; part of the fallback row id. */
  position: "top" | "bottom";
  /** The consumer-supplied pinned row object (from `useDataGridPinnedRows`'s `topRows`/`bottomRows` options — never a member of `data`). */
  row: unknown;
  /** Position within its own band, 0-based — the `data-grid-pinned-row-index` marker and the `getRowId` index argument of the row's resolved id; never `ViewCoord`/`aria-colindex` (pinned rows aren't in the data index space). */
  bandIndex: number;
  renderedColumns: readonly RenderedColumn[];
  layout: GridColumnLayout;
  gridRowStart: number;
  /** Root's aria index layout: header rows, pinned-top next, then data rows, pinned-bottom last. */
  ariaRowIndex: number;
  /** Read each cell from `row[column.id]` instead of the column's accessor. Default `false`. */
  byColumnId?: boolean | undefined;
  className?: string | undefined;
};

const byIdColumns = new WeakMap<object, RenderedColumn["column"]>();

function readByColumnId(column: RenderedColumn["column"]): RenderedColumn["column"] {
  let derived = byIdColumns.get(column);
  if (!derived) {
    derived = { ...column, accessorKey: column.id, accessorFn: undefined };
    byIdColumns.set(column, derived);
  }
  return derived;
}

function resolvePinnedRowId(getRowId: DataGridStoreState["getRowId"], row: unknown, bandIndex: number, position: "top" | "bottom"): string {
  let id: unknown;
  try {
    id = getRowId(row, bandIndex);
  } catch {
    id = undefined;
  }
  return typeof id === "string" && id !== "" ? id : `__pinned-${position}-${bandIndex}`;
}

/**
 * A pinned top/bottom band row: reuses
  * `DataGridCell` in its `pinnedRow` mode for identical cell-type rendering/alignment/column tracks as
 * data rows, but bypasses `DataGridRow`'s `useDataGridRow(viewRowIndex)` store lookup entirely —
 * pinned rows are a separate array the consumer supplies to `useDataGridPinnedRows`, not indices
 * into `data`/`viewIndex`, so they never sort, filter, or participate in range selection or the
 * rows-channel (documented v1 scope). Not memoized like `DataGridRow`: pinned bands are always
 * fully rendered (never virtualized — a handful of totals/frozen rows, not tens of
 * thousands), so there's no window-shift-driven re-render pressure to protect against.
 */
export function DataGridPinnedRow(props: DataGridPinnedRowProps): ReactNode {
  const { position, row, bandIndex, renderedColumns, layout, gridRowStart, ariaRowIndex, byColumnId = false, className } = props;
  const getRowId = useDataGridSelector((s) => s.getRowId);
  // Pinned rows such as aggregates often carry no id, so a throwing or empty getRowId falls back to a band id.
  const rowId = resolvePinnedRowId(getRowId, row, bandIndex, position);
  const markerColOffset = layout.markerWidth > 0 ? 2 : 1;
  const treeCol = useDataGridSelector((s) => (s.groupLayout === null && viewShapeOf(s) !== null ? columnIndexOf(s.visibleColumns, s.treeToggleColumn) : -1));
  const detailCol = useDataGridSelector((s) => (s.renderDetail !== undefined && s.pivot === null ? columnIndexOf(s.visibleColumns, s.detailToggleColumn) : -1));
  return (
    <div
      role="row"
      aria-rowindex={ariaRowIndex}
      data-grid-pinned-row-index={bandIndex}
      className={cn("group/row", className)}
      style={{
        display: "grid",
        gridTemplateColumns: "subgrid",
        gridColumn: "1 / -1",
        gridRowStart,
      }}
    >
      {renderedColumns.map(({ column, index }) => (
        <DataGridCell
          key={column.id}
          row={row}
          rowId={rowId}
          viewRowIndex={bandIndex}
          // A generated pivot column has no accessor, so a plain row reads it by id.
          column={byColumnId || isPivotColumn(column) ? readByColumnId(column) : column}
          viewColumnIndex={index}
          gridColOffset={markerColOffset}
          pinnedRow
          tree={index === treeCol ? { col: index, ...BAND_TREE_LEAD } : undefined}
          detail={index === detailCol ? { col: index, ...BAND_DETAIL_TOGGLE } : undefined}
        />
      ))}
      {(layout.trackRights.at(-1) ?? 0) < layout.totalWidth && <div aria-hidden="true" data-grid-pinned-end-cell="" className="border-e border-b border-border border-e-[color:var(--grid-column-border,var(--color-border))] bg-background" style={{ gridColumn: "-2 / -1" }} />}
    </div>
  );
}
