import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { useDataGridLabels } from "@/registry/default/blocks/data-grid/data-grid";
import { useDataGridInstanceId, GRID_ATTR } from "@/registry/default/blocks/data-grid/data-grid-sdk";

/** Props for {@link DataGridToolbar}. */
export type DataGridToolbarProps = {
  /** Accessible name of the toolbar; defaults to `labels.toolbar.toolbarAriaLabel`. */
  "aria-label"?: string | undefined;
  className?: string | undefined;
  children?: ReactNode | undefined;
};

/**
 * Flex frame for the grid's toolbar slots (search, filter menu, columns menu, custom buttons).
 * Consumers place it above `<DataGridRoot>`, inside the same `<DataGridProvider>`, so its children
 * share the grid's store.
 */
export function DataGridToolbar(props: DataGridToolbarProps): ReactNode {
  const { className, children } = props;
  const instanceId = useDataGridInstanceId();
  const labels = useDataGridLabels();
  return (
    <div
      role="group"
      aria-label={props["aria-label"] ?? labels.toolbar.toolbarAriaLabel}
      {...{ [GRID_ATTR.instance]: instanceId }}
      data-grid-toolbar=""
      className={cn("flex items-center gap-2 overflow-x-auto border-b border-border bg-background px-2 py-1.5", className)}
    >
      {children}
    </div>
  );
}
