"use client";

import { memo, useCallback, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { useDataGridActions, useDataGridInstanceId, useDataGridRow, useDataGridSelector, useDataGridStoreApi } from "../store";
import { GRID_ATTR } from "../data-attributes";
import { isExpanded } from "../store/group-state";
import { treeRowLabel } from "../store/tree-label";
import type { DataGridStoreState } from "../store/types";
import { detailCellId } from "./detail-toggle";

// The active cell ring of overlays.tsx, as an outline: it stays put while the panel content scrolls.
const FOCUS_RING = "group-focus-visible/detail:outline-2 group-focus-visible/detail:-outline-offset-2 group-focus-visible/detail:outline-primary forced-colors:group-focus-visible/detail:outline-[Highlight]";

type DetailRenderer = NonNullable<DataGridStoreState["renderDetail"]>;

export type DataGridDetailRowProps = {
  viewRowIndex: number;
  rowId: string;
  /** The grid line of its data row; the detail row shares the track and sits at its end. */
  gridLine: number;
  height: number;
  /** Set for a row parked below the window on a borrowed track: the detail then starts below this data height instead of ending at the track end, so it can never cover the rendered rows above. */
  belowDataHeight?: number;
  ariaRowIndex: number;
  /** `aria-level` in a view with a row hierarchy: one below its data row. */
  level?: number;
  /** The visible column count, which the one detail cell spans. */
  colSpan: number;
  renderDetail: DetailRenderer;
};

type DetailContentProps = { renderDetail: DetailRenderer; row: unknown; rowId: string; viewRowIndex: number; close: () => void };

/** The consumer content; memoized so a scroll, a line change, or a selection change never calls `renderDetail` again. */
const DetailContent = memo(function DetailContent({ renderDetail, row, rowId, viewRowIndex, close }: DetailContentProps): ReactNode {
  return renderDetail({ row, rowId, viewRowIndex, close });
});

/** An open detail row: a sibling `role="row"` on the grid line of its data row, with one cell that spans every column. */
export const DataGridDetailRow = memo(function DataGridDetailRow({ viewRowIndex, rowId, gridLine, height, belowDataHeight, ariaRowIndex, level, colSpan, renderDetail }: DataGridDetailRowProps): ReactNode {
  const instanceId = useDataGridInstanceId();
  const storeApi = useDataGridStoreApi();
  const actions = useDataGridActions();
  const row = useDataGridRow(viewRowIndex);
  const label = useDataGridSelector((s) => s.labels.detail.panel(treeRowLabel({ visibleColumns: s.visibleColumns, treeColumn: s.detailToggleColumn, cellTypes: s.cellTypes, labels: s.labels }, row)));
  const close = useCallback(() => {
    if (isExpanded(storeApi.getState().detailExpanded, rowId)) actions.toggleDetail(rowId);
  }, [storeApi, actions, rowId]);
  if (row === undefined) return null;
  return (
    <div
      role="row"
      aria-rowindex={ariaRowIndex}
      aria-level={level}
      {...{ [GRID_ATTR.detail]: instanceId }}
      // The data row keeps the start of the shared track at its own height.
      style={{ gridColumn: "1 / -1", gridRowStart: gridLine, alignSelf: belowDataHeight === undefined ? "end" : "start", marginBlockStart: belowDataHeight, height }}
    >
      <div id={detailCellId(instanceId, rowId)} role="gridcell" aria-colindex={1} aria-colspan={colSpan} tabIndex={-1} aria-label={label} className="group/detail h-full min-w-0 outline-none">
        <div
          data-grid-detail-panel=""
          className={cn("relative h-full overflow-auto overscroll-contain border-b border-border bg-background", FOCUS_RING)}
          // Sticky does not hold here: the canvas moves by transform, so the panel offsets by the scroll position instead.
          style={{ insetInlineStart: "var(--grid-scroll-left, 0px)", width: "var(--grid-viewport-width)" }}
        >
          <DetailContent renderDetail={renderDetail} row={row} rowId={rowId} viewRowIndex={viewRowIndex} close={close} />
        </div>
      </div>
    </div>
  );
});
