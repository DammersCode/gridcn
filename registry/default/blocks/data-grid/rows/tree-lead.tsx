"use client";

import type { ReactNode } from "react";
import { useDataGridActions, useDataGridLabels, useDataGridRawStore, type AnyColumnDef } from "../store";
import { fullViewOf } from "../store/compute";
import { treeRowText } from "../store/tree-label";
import { retryServerTreeParent, treeIndentSteps } from "../store/feature-slots";
import type { CellType } from "../types";
import { ExpandToggle } from "./expand-toggle";
import type { TreeCellMeta } from "./tree-cell-meta";

/** The props of the lead of a tree column cell: its indent and its toggle. */
export type DataGridTreeLeadProps = { rowId: string; tree: TreeCellMeta; value: unknown; column: AnyColumnDef; cellType: CellType | undefined };

/** The indent and the open/close button in front of a tree column cell; a leaf gets a spacer so its text aligns with a parent's. */
export function DataGridTreeLead({ rowId, tree, value, column, cellType }: DataGridTreeLeadProps): ReactNode {
  const actions = useDataGridActions();
  const storeApi = useDataGridRawStore();
  const labels = useDataGridLabels();
  const { expanded } = tree;
  const failed = tree.status === "failed";
  const label = expanded === null ? "" : treeRowText(value, column, cellType, labels.grouping.empty);
  return (
    <span
      data-grid-tree-lead=""
      className="me-1 flex shrink-0 items-center"
      style={{ paddingInlineStart: `calc(var(--grid-group-indent, 1rem) * ${treeIndentSteps(tree.level)})` }}
    >
      {expanded === null ? (
        // Same box as the Button size "icon-xs".
        <span aria-hidden className="size-6" />
      ) : (
        <ExpandToggle
          data-grid-tree-toggle=""
          expanded={expanded}
          disabled={tree.held}
          failed={failed}
          title={tree.held ? labels.grouping.heldOpen : failed ? labels.grouping.retryLoad(label) : undefined}
          label={failed ? labels.grouping.retryLoad(label) : expanded ? labels.grouping.collapse(label) : labels.grouping.expand(label)}
          onToggle={() => {
            if (!retryServerTreeParent(fullViewOf(storeApi.getState().viewIndex), rowId)) actions.toggleGroup(rowId);
          }}
        />
      )}
    </span>
  );
}
