"use client";

import type { ReactNode } from "react";
import { useDataGridActions, useDataGridLabels } from "../store";
import { ExpandToggle } from "./expand-toggle";

/** Props for {@link DataGridGroupToggle}. */
export type DataGridGroupToggleProps = {
  groupId: string;
  /** The label that names the group in the accessible name. */
  label: string;
  expanded: boolean;
};

/** The open/close button of a group row. */
export function DataGridGroupToggle({ groupId, label, expanded }: DataGridGroupToggleProps): ReactNode {
  const actions = useDataGridActions();
  const labels = useDataGridLabels();
  return (
    <ExpandToggle
      data-grid-group-toggle=""
      expanded={expanded}
      label={expanded ? labels.grouping.collapse(label) : labels.grouping.expand(label)}
      onToggle={() => actions.toggleGroup(groupId)}
    />
  );
}
