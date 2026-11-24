"use client";

import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent, ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useDataGridActions, useDataGridLabels } from "../store";

/** Props for {@link DataGridGroupToggle}. */
export type DataGridGroupToggleProps = {
  groupId: string;
  /** The label that names the group in the accessible name. */
  label: string;
  expanded: boolean;
};

type ExpandToggleProps = { expanded: boolean; label: string; disabled?: boolean; onToggle: () => void; "aria-controls"?: string } & { [attr: `data-${string}`]: string };

const keepFromCell = (event: ReactPointerEvent | ReactMouseEvent) => event.stopPropagation();

/** The open/close button of a group row or a tree parent. Out of the Tab order: the keys on the active cell are its keyboard path. */
export function ExpandToggle({ expanded, label, disabled, onToggle, ...data }: ExpandToggleProps): ReactNode {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-xs"
      tabIndex={-1}
      disabled={disabled}
      {...data}
      aria-label={label}
      onPointerDown={keepFromCell}
      // Two quick toggles would otherwise reach the cell as a double-click and open its editor.
      onDoubleClick={keepFromCell}
      onClick={(event) => {
        // A key press on the focused toggle clicks with detail 0; it keeps the cursor, so the focus stays on the toggle.
        if (event.detail === 0) event.stopPropagation();
        onToggle();
      }}
    >
      <ChevronRight className={cn("transition-transform", expanded ? "rotate-90" : "rtl:rotate-180")} />
    </Button>
  );
}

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
