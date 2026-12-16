"use client";

import { ChevronDown, ChevronUp } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import type { SortSpec } from "../types";
import { useOptionalDataGridStore } from "../store/provider";
import { useOptionalDataGridLabels } from "../store/hooks";
import { at } from "../lib/typed";

/** Props for {@link DataGridSortIndicator}. */
export type DataGridSortIndicatorProps = {
  columnId: string;
  /** The sort to read. Default: the grid's sort from the provider; outside a provider the indicator renders nothing. */
  sortState?: readonly SortSpec[] | undefined;
  className?: string | undefined;
};

/**
 * Sort direction arrow (muted, size-3.5) for a header, plus its multi-sort priority number when
 * more than one sort is active. Renders nothing when the column isn't sorted.
 * `<DataGridSortIndicator columnId="score" />` inside a node header reads the sort itself.
 */
export function DataGridSortIndicator(props: DataGridSortIndicatorProps): ReactNode {
  const { columnId, className } = props;
  const providerSortState = useOptionalDataGridStore((s) => s.sortState);
  const labels = useOptionalDataGridLabels();
  const sortState = props.sortState ?? providerSortState;
  if (!sortState) return null;
  const index = sortState.findIndex((s) => s.columnId === columnId);
  if (index === -1) return null;
  const { direction } = at(sortState, index);
  const Icon = direction === "asc" ? ChevronUp : ChevronDown;
  return (
    <span className={cn("ms-1 inline-flex items-center gap-0.5 text-muted-foreground", className)} data-grid-sort-indicator={direction}>
      <Icon className="size-3.5" />
      {sortState.length > 1 && <span className="text-xs leading-none tabular-nums">{labels ? labels.grid.number(index + 1) : index + 1}</span>}
    </span>
  );
}

/** Resolves a header's `aria-sort` attribute from the active multi-sort spec. */
export function ariaSortFor(columnId: string, sortState: readonly SortSpec[]): "ascending" | "descending" | "none" {
  const entry = sortState.find((s) => s.columnId === columnId);
  if (!entry) return "none";
  return entry.direction === "asc" ? "ascending" : "descending";
}
