"use client";

import type { ReactNode } from "react";
import { useDataGridActions, useDataGridInstanceId, useDataGridLabels, type AnyColumnDef } from "../store";
import { treeRowText } from "../store/tree-label";
import type { CellType } from "../types";
import { ExpandToggle } from "./expand-toggle";
import { detailCellId, type DetailCellMeta } from "./detail-cell-meta";

/** The props of the toggle that opens and closes a row's detail. */
export type DataGridDetailToggleProps = { rowId: string; detail: DetailCellMeta; value: unknown; column: AnyColumnDef; cellType: CellType | undefined };

/** The open/close button of a detail row, in front of the toggle column's cell content; the cell carries `aria-expanded`. */
export function DataGridDetailToggle({ rowId, detail, value, column, cellType }: DataGridDetailToggleProps): ReactNode {
  const actions = useDataGridActions();
  const labels = useDataGridLabels();
  const instanceId = useDataGridInstanceId();
  if (!detail.hasDetail) return <span aria-hidden className="size-6 shrink-0" />;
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
