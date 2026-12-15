import type { FocusEvent, ReactNode } from "react";
import { cn } from "@/lib/utils";
import { useDataGridLabels, type DataGridToolbarLabels, type DeepPartialLabels } from "@/registry/default/blocks/data-grid/data-grid";
import { useDataGridInstanceId, GRID_ATTR } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { ToolbarLabelsContext } from "./toolbar-labels";

/** Props for {@link DataGridToolbar}. */
export type DataGridToolbarProps = {
  /** Accessible name of the toolbar; defaults to `labels.toolbar.toolbarAriaLabel`. */
  "aria-label"?: string | undefined;
  className?: string | undefined;
  children?: ReactNode | undefined;
  /** Overrides the strings of the toolbar and of the search, filter menu, and columns menu inside it. A key set to `undefined` keeps its default. The header filter takes its own `labels`. The grid `labels` alone set `filterValueTrue` and `filterValueFalse` where the grid shows a checkbox as text: in group rows, tree labels, the header filter list, and display export. */
  labels?: DeepPartialLabels<DataGridToolbarLabels> | undefined;
};

/** Scrolls a keyboard-focused control past the scroll padding of a sideways scroller, clear of its edge fade; WebKit's own focus scroll ignores the padding. */
export function revealFocusVisible(event: FocusEvent<HTMLElement>): void {
  // React bubbles focus out of portaled lists, which this scroller does not hold
  if (event.currentTarget.contains(event.target) && event.target.matches(":focus-visible")) event.target.scrollIntoView({ block: "nearest", inline: "nearest" });
}

/**
 * Flex frame for the grid's toolbar slots (search, filter menu, columns menu, custom buttons).
 * Consumers place it above `<DataGridRoot>`, inside the same `<DataGridProvider>`, so its children
 * share the grid's store.
 */
export function DataGridToolbar(props: DataGridToolbarProps): ReactNode {
  const { className, children, labels } = props;
  const instanceId = useDataGridInstanceId();
  const gridLabels = useDataGridLabels();
  return (
    <div
      role="group"
      aria-label={props["aria-label"] ?? labels?.toolbarAriaLabel ?? gridLabels.toolbar.toolbarAriaLabel}
      {...{ [GRID_ATTR.instance]: instanceId }}
      data-grid-toolbar=""
      onFocus={revealFocusVisible}
      className={cn("flex items-center gap-2 overflow-x-auto supports-[animation-timeline:scroll()]:scroll-fade-x scroll-fade-6 scroll-px-7 border-b border-border bg-background px-2 py-1.5", className)}
    >
      <ToolbarLabelsContext value={labels}>{children}</ToolbarLabelsContext>
    </div>
  );
}
