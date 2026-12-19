"use client";

import { createContext, use, useEffect, useRef, type ReactNode } from "react";
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { DEFAULT_LABELS, type DataGridPaginationLabels } from "@/registry/default/blocks/data-grid/data-grid";
import { GRID_ATTR, mergeLabelLayers, useDataGridSelector, useOptionalDataGridLabels } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import type { DataGridPaginationControls } from "./use-data-grid-pagination";
import { useDataGridPager } from "./use-data-grid-pager";
import { useDataGridStashedPager } from "./pager-stash";
import { DEFAULT_PAGE_SIZES, pageWindow } from "./pagination-math";
// file-local declaration, so the literal below typechecks in consumers without @types/node
declare const process: { env: { NODE_ENV?: string | undefined } };

/** Default window size for {@link DataGridPaginationPages} when its `windowSize` prop is omitted. */
const DEFAULT_PAGE_WINDOW_SIZE = 5;

type PaginationBarContextValue = {
  controls: DataGridPaginationControls;
  labels: DataGridPaginationLabels;
};

const PaginationBarContext = createContext<PaginationBarContextValue | null>(null);

/** Resolves the enclosing bar's context, throwing with a clear message outside {@link DataGridPaginationBar}. */
function usePaginationBarContext(part: string): PaginationBarContextValue {
  const ctx = use(PaginationBarContext);
  if (!ctx) {
    throw new Error(`[data-grid-pagination] <${part} /> must be used inside a <DataGridPaginationBar>.`);
  }
  return ctx;
}

/** The props of `DataGridPaginationBar`: every pager control, or none to read them from the grid. */
export type DataGridPaginationBarProps = (Omit<DataGridPaginationControls, "pageSizeOptions"> | { [K in Exclude<keyof DataGridPaginationControls, "pageSizeOptions">]?: never }) & {
  /** Page sizes the select offers. Default: the controls' own list (10, 25, 50, 100 inside a provider). */
  pageSizeOptions?: readonly number[] | undefined;
  className?: string | undefined;
  /**
   * i18n override for this footer's strings, merged key by key over the enclosing grid's
   * `labels.pagination` (the built-in defaults outside a `DataGridProvider`).
   */
  labels?: { [K in keyof DataGridPaginationLabels]?: DataGridPaginationLabels[K] | undefined } | undefined;
  /** How many numbered page buttons the default layout shows at once (forwarded to `DataGridPaginationPages`; ignored with `children`). Default 5. */
  windowSize?: number | undefined;
  /** Custom composition of parts; omit to render the default layout (range, page-size, first/prev/pages/next/last). */
  children?: ReactNode | undefined;
};

/**
 * Pagination footer bar: provides the shared `DataGridPaginationControls` + merged labels to its
 * children via context, shadcn-`Pagination` style. With no `children` it renders the default
 * layout so the common case stays a one-liner; pass `children` built from the parts below
 * (`DataGridPaginationRange`, `DataGridPaginationPageSize`, `DataGridPaginationFirst`,
 * `DataGridPaginationPrev`, `DataGridPaginationPages`, `DataGridPaginationNext`,
 * `DataGridPaginationLast`) for a custom arrangement.
 *
 * Works identically for every source: spread the `DataGridPaginationControls` of
 * `useDataGridPagination`, `useDataGridServerPager`, `useDataGridPager`, or `useDataGridServerRows`,
 * or pass no controls inside a `DataGridProvider` with `pageSize` to read the grid's own pager.
 * Inside a grid that spreads `useDataGridServerRows` `gridProps` (or `useDataGridServerPager` `gridProps`) a bar without controls reads that hook's pager.
 */
export function DataGridPaginationBar(props: DataGridPaginationBarProps): ReactNode {
  return props.page === undefined ? <ProviderPaginationBar {...props} /> : <PaginationBarView {...props} controls={{ ...props, pageSizeOptions: props.pageSizeOptions ?? DEFAULT_PAGE_SIZES }} />;
}

/** The bar of a grid without controls on the bar: the pager comes from the server hook of the enclosing `DataGridProvider`, else from the grid's own paging. */
function ProviderPaginationBar(props: DataGridPaginationBarProps): ReactNode {
  const { pager: viewPager } = useDataGridPager(props.pageSizeOptions ? { pageSizeOptions: props.pageSizeOptions } : {});
  const { pager: stashed } = useDataGridStashedPager();
  const controls = stashed ? { ...stashed, pageSizeOptions: stashed.pageSizeOptions.length > 0 ? (props.pageSizeOptions ?? stashed.pageSizeOptions) : stashed.pageSizeOptions } : viewPager;
  const serverRows = useDataGridSelector<unknown, boolean>((s) => s.totalRowCount !== undefined && s.pageSize === null) && !stashed;
  const warned = useRef(false);
  useEffect(() => {
    if (!serverRows || warned.current || process.env.NODE_ENV === "production") return;
    // the server pager registers in the commit's effects; warn only if none has arrived by the next task
    const timer = setTimeout(() => {
      warned.current = true;
      warnServerBar();
    }, 0);
    return () => clearTimeout(timer);
  }, [serverRows]);
  return <PaginationBarView {...props} controls={controls} />;
}

const warnServerBar = () =>
  console.warn("[data-grid-pagination] this grid's rows come from a server; spread `pager.gridProps` (from `useDataGridServerPager`) onto DataGridProvider, or spread `pager` onto DataGridPaginationBar");

function PaginationBarView(props: DataGridPaginationBarProps & { controls: DataGridPaginationControls }): ReactNode {
  const { controls, className, labels: labelsOverride, windowSize, children } = props;
  const gridLabels = useOptionalDataGridLabels();
  const labels = mergeLabelLayers<DataGridPaginationLabels>(DEFAULT_LABELS.pagination, gridLabels?.pagination, labelsOverride);

  return (
    <PaginationBarContext value={{ controls, labels }}>
      <div {...{ [GRID_ATTR.pagination]: "" }} className={cn("flex flex-wrap items-center justify-between gap-2 border-t border-border bg-background px-2 py-1.5", className)}>
        {children ?? (
          <>
            <DataGridPaginationRange />
            <div className="flex flex-wrap items-center gap-3">
              <DataGridPaginationPageSize />
              <div className="flex items-center gap-1">
                <DataGridPaginationFirst />
                <DataGridPaginationPrev />
                <DataGridPaginationPages windowSize={windowSize} />
                <DataGridPaginationNext />
                <DataGridPaginationLast />
              </div>
            </div>
          </>
        )}
      </div>
    </PaginationBarContext>
  );
}

/** The "x–y of z" range label, {@link DataGridPaginationLabels.rangeEmpty} when `totalRowCount` is 0, or {@link DataGridPaginationLabels.rangeUnknown} ("Page 3") when `totalRowCount` is `null`. */
export function DataGridPaginationRange(): ReactNode {
  const { controls, labels } = usePaginationBarContext("DataGridPaginationRange");
  const { page, pageSize, totalRowCount, unit } = controls;
  if (totalRowCount === null) return <span className="text-xs tabular-nums text-muted-foreground">{labels.rangeUnknown(page)}</span>;
  const from = totalRowCount === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(page * pageSize, totalRowCount);

  return <span className="text-xs tabular-nums text-muted-foreground">{totalRowCount === 0 ? labels.rangeEmpty : (unit === "groups" ? labels.rangeGroups : unit === "roots" ? labels.rangeRoots : labels.range)(from, to, totalRowCount)}</span>;
}

/** The rows-per-page `Select`. */
export function DataGridPaginationPageSize(): ReactNode {
  const { controls, labels } = usePaginationBarContext("DataGridPaginationPageSize");
  const { pageSize, pageSizeOptions, onPageSizeChange, unit } = controls;
  if (pageSizeOptions.length === 0) return null;
  const pageSizeLabel = unit === "groups" ? labels.pageSizeGroupsAriaLabel : unit === "roots" ? labels.pageSizeRootsAriaLabel : labels.pageSizeAriaLabel;

  return (
    <Select value={String(pageSize)} onValueChange={(value) => onPageSizeChange(Number(value))}>
      <SelectTrigger className="h-8 w-fit data-[size=default]:h-8" aria-label={pageSizeLabel}>
        {/* explicit label lookup: SelectValue only resolves a mounted SelectItem's label, which the popup content isn't until first opened. */}
        <SelectValue>{(value: string) => labels.pageSizeOption(Number(value))}</SelectValue>
      </SelectTrigger>
      <SelectContent role="dialog" aria-label={pageSizeLabel}>
        {pageSizeOptions.map((size) => (
          <SelectItem key={size} value={String(size)}>
            {labels.pageSizeOption(size)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

// A focused edge button that turns disabled keeps the focus: a native disabled button drops it to the body.
const EDGE_BUTTON = { focusableWhenDisabled: true, className: "data-disabled:pointer-events-none data-disabled:opacity-50" } as const;

/** Jump to page 1; disabled on page 1. */
export function DataGridPaginationFirst(): ReactNode {
  const { controls, labels } = usePaginationBarContext("DataGridPaginationFirst");
  const { page, onPageChange } = controls;

  return (
    <Button type="button" variant="ghost" size="icon-sm" aria-label={labels.firstPage} {...EDGE_BUTTON} disabled={page <= 1} onClick={() => onPageChange(1)}>
      <ChevronsLeft className="rtl:rotate-180" />
    </Button>
  );
}

/** Page − 1; disabled on page 1. */
export function DataGridPaginationPrev(): ReactNode {
  const { controls, labels } = usePaginationBarContext("DataGridPaginationPrev");
  const { page, onPageChange } = controls;

  return (
    <Button type="button" variant="ghost" size="icon-sm" aria-label={labels.previousPage} {...EDGE_BUTTON} disabled={page <= 1} onClick={() => onPageChange(page - 1)}>
      <ChevronLeft className="rtl:rotate-180" />
    </Button>
  );
}

/** Props for {@link DataGridPaginationPages}. */
export type DataGridPaginationPagesProps = {
  /** How many numbered page buttons to show at once (see {@link pageWindow}). Default 5, at most 100. */
  windowSize?: number | undefined;
};

/** The sliding numbered page buttons — the only source of page numbers in the composable layout. */
export function DataGridPaginationPages(props: DataGridPaginationPagesProps): ReactNode {
  const { windowSize = DEFAULT_PAGE_WINDOW_SIZE } = props;
  const { controls, labels } = usePaginationBarContext("DataGridPaginationPages");
  const { page, pageCount, onPageChange } = controls;
  const pages = pageWindow(page, pageCount, windowSize);

  return (
    <>
      {pages.map((p) => (
        <Button
          key={p}
          type="button"
          variant={p === page ? "default" : "ghost"}
          size="icon-sm"
          aria-label={labels.pageAriaLabel(p)}
          aria-current={p === page ? "page" : undefined}
          onClick={() => onPageChange(p)}
        >
          {labels.pageNumber(p)}
        </Button>
      ))}
    </>
  );
}

/** Page + 1; disabled when no next page exists. */
export function DataGridPaginationNext(): ReactNode {
  const { controls, labels } = usePaginationBarContext("DataGridPaginationNext");
  const { page, hasMore, onPageChange } = controls;

  return (
    <Button type="button" variant="ghost" size="icon-sm" aria-label={labels.nextPage} {...EDGE_BUTTON} disabled={!hasMore} onClick={() => onPageChange(page + 1)}>
      <ChevronRight className="rtl:rotate-180" />
    </Button>
  );
}

/** Jump to the last page; disabled on the last page and while the count is unknown. */
export function DataGridPaginationLast(): ReactNode {
  const { controls, labels } = usePaginationBarContext("DataGridPaginationLast");
  const { page, pageCount, onPageChange } = controls;

  return (
    <Button type="button" variant="ghost" size="icon-sm" aria-label={labels.lastPage} {...EDGE_BUTTON} disabled={controls.totalRowCount === null || page >= pageCount} onClick={() => onPageChange(pageCount)}>
      <ChevronsRight className="rtl:rotate-180" />
    </Button>
  );
}
