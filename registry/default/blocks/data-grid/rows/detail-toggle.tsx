"use client";

import type { ReactNode } from "react";
import { useShallow } from "zustand/react/shallow";
import { useDataGridActions, useDataGridInstanceId, useDataGridInternalActions, useDataGridLabels, type AnyColumnDef } from "../store";
import { useDataGridStore } from "../store/provider";
import { treeColumnIndex } from "../interaction/event-ownership";
import { treeRowText } from "../store/tree-label";
import { rowAtViewRow } from "../store/view-rows";
import type { CellType } from "../types";
import { ExpandToggle } from "./group-toggle";

/** What the detail toggle cell of one view row shows. */
export type DetailCellMeta = {
  /** The visible column index of the toggle column. */
  col: number;
  /** False for a row whose `hasDetail` is false and for an unloaded row: a spacer takes the place of the toggle. */
  has: boolean;
  open: boolean;
};

/** The detail cell meta of a view row; one subscription per row that re-renders only when this row's meta changes. */
export function useDataGridDetailCellMeta(viewRow: number): DetailCellMeta {
  const { _hasDetail } = useDataGridInternalActions();
  return useDataGridStore(
    useShallow((s) => ({
      col: treeColumnIndex({ treeColumn: s.detailToggleColumn, visibleColumns: s.visibleColumns }),
      // shortcut: a new hasDetail that flips a row without a store write shows at the next write; upgrade when the store tracks hasDetail.
      has: _hasDetail(rowAtViewRow(s, viewRow)),
      open: s.rowGeometry.detailOf(viewRow) > 0,
    })),
  );
}

/** The id of the detail cell of `rowId`, which its toggle controls. */
export const detailCellId = (instanceId: string, rowId: string): string => `${instanceId}-detail-${encodeURIComponent(rowId)}`;

export type DataGridDetailToggleProps = { rowId: string; detail: DetailCellMeta; value: unknown; column: AnyColumnDef; cellType: CellType | undefined };

/** The open/close button of a detail row, in front of the toggle column's cell content; the cell carries `aria-expanded`. */
export function DataGridDetailToggle({ rowId, detail, value, column, cellType }: DataGridDetailToggleProps): ReactNode {
  const actions = useDataGridActions();
  const labels = useDataGridLabels();
  const instanceId = useDataGridInstanceId();
  if (!detail.has) return <span aria-hidden className="size-6 shrink-0" />;
  const label = treeRowText(value, column, cellType, labels.grouping.empty);
  return (
    <ExpandToggle
      data-grid-detail-toggle=""
      expanded={detail.open}
      aria-controls={detail.open ? detailCellId(instanceId, rowId) : undefined}
      label={detail.open ? labels.detail.collapse(label) : labels.detail.expand(label)}
      onToggle={() => actions.toggleDetail(rowId)}
    />
  );
}
