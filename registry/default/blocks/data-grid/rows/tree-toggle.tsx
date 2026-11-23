"use client";

import type { ReactNode } from "react";
import { useDataGridActions, useDataGridLabels, type AnyColumnDef } from "../store";
import { treeRowText } from "../store/tree-label";
import type { CellType } from "../types";
import { ExpandToggle } from "./group-toggle";
import type { TreeCellMeta } from "./tree-cell-meta";

/** Indent steps a deep row shows; deeper rows keep their true `aria-level`. */
const MAX_INDENT_STEPS = 31;

export type DataGridTreeLeadProps = { rowId: string; tree: TreeCellMeta; value: unknown; column: AnyColumnDef; cellType: CellType | undefined };

/** The indent and the open/close button in front of a tree column cell; a leaf gets a spacer so its text aligns with a parent's. */
export function DataGridTreeLead({ rowId, tree, value, column, cellType }: DataGridTreeLeadProps): ReactNode {
  const actions = useDataGridActions();
  const labels = useDataGridLabels();
  const { expanded } = tree;
  const label = expanded === null ? "" : treeRowText(value, column, cellType, labels.grouping.empty);
  return (
    <span
      data-grid-tree-lead=""
      className="me-1 flex shrink-0 items-center"
      style={{ paddingInlineStart: `calc(var(--grid-group-indent, 1rem) * ${Math.min(Math.max(tree.level - 1, 0), MAX_INDENT_STEPS)})` }}
    >
      {expanded === null ? (
        // Same box as the Button size "icon-xs".
        <span aria-hidden className="size-6" />
      ) : (
        <ExpandToggle
          data-grid-tree-toggle=""
          expanded={expanded}
          disabled={tree.held}
          label={tree.status === "failed" ? labels.grouping.retryLoad(label) : expanded ? labels.grouping.collapse(label) : labels.grouping.expand(label)}
          onToggle={() => actions.toggleGroup(rowId)}
        />
      )}
    </span>
  );
}
