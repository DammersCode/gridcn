"use client";

import { ChevronsDownUp, ChevronsUpDown } from "lucide-react";
import { useDataGridActions } from "@/registry/default/blocks/data-grid/data-grid";
import { rowAtViewRow, rowIdAtViewRow, treeRowLabel, useDataGridStoreApi, useDataGridTreeCellMeta } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { useContextMenuLabels } from "./context-menu-labels";
import type { GridMenuItemSpec } from "./menu-items";

/** A separator, the open or close item, and expand all and collapse all of a tree parent's cell menu; empty on any other row. */
export function useTreeRowMenuItems(row: number, rowId: string | undefined): GridMenuItemSpec[] {
  const actions = useDataGridActions();
  const labels = useContextMenuLabels();
  const storeApi = useDataGridStoreApi();
  const tree = useDataGridTreeCellMeta(row);
  if (!tree || tree.expanded === null) return [];
  const state = storeApi.getState();
  const id = rowId ?? rowIdAtViewRow(state, row);
  if (id === undefined) return [];
  const name = treeRowLabel(state, rowAtViewRow(state, row));
  return [
    { id: "sep-tree", separator: true },
    {
      id: "toggle-tree-row",
      label: tree.expanded ? labels.grouping.collapse(name) : labels.grouping.expand(name),
      icon: tree.expanded ? <ChevronsDownUp className="size-4 text-muted-foreground" /> : <ChevronsUpDown className="size-4 text-muted-foreground" />,
      disabled: tree.held,
      tooltip: tree.held ? labels.grouping.heldOpen : undefined,
      onClick: () => actions.toggleGroup(id),
    },
    ...(state.groupMode === "client" ? [{ id: "expand-all", label: labels.grouping.expandAllRows, icon: <ChevronsUpDown className="size-4 text-muted-foreground" />, onClick: () => void actions.expandAll() }] : []),
    { id: "collapse-all", label: labels.grouping.collapseAllRows, icon: <ChevronsDownUp className="size-4 text-muted-foreground" />, onClick: () => void actions.collapseAll() },
  ];
}
