"use client";

import { useEffect, useMemo, useRef } from "react";
import type { DataGridPlugin } from "@/registry/default/blocks/data-grid/data-grid";
import { callIsolated } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { usePagerStashPlugin } from "./pager-stash";
import { clampPage, DEFAULT_PAGE_SIZES, pageCount } from "./pagination-math";
import type { DataGridPaginationControls } from "./use-data-grid-pagination";

/**
 * Options of {@link useDataGridServerPager}: you own `page` and `pageSize` and fetch each page's rows. The hook computes the page window
 * and the pager. `totalRowCount` is `null` when the server does not count rows; `hasMore` then says whether another page exists.
 * A `page` outside `[1, pageCount]` calls `onPageChange` once with the clamped page, never while `totalRowCount` is 0.
 * With a `null` count only a page below 1 is lifted. For a source that fetches, sorts, and filters for you, use `useDataGridServerRows`.
 */
export type UseDataGridServerPagerOptions = {
  page: number;
  pageSize: number;
  totalRowCount: number | null;
  /** Read only when `totalRowCount` is `null`. Default `false`. */
  hasMore?: boolean | undefined;
  onPageChange: (page: number) => void;
  pageSizeOptions?: readonly number[] | undefined;
  onPageSizeChange?: ((pageSize: number) => void) | undefined;
  /** What a page counts. Default `"rows"`. */
  unit?: "rows" | "groups" | "roots" | undefined;
};

/** @deprecated Use {@link UseDataGridServerPagerOptions}, which adds `unit`. */
export type UseDataGridPaginationServerOptions = Omit<UseDataGridServerPagerOptions, "unit">;

const NO_PAGE_SIZE_OPTIONS: readonly number[] = [];
const noop = () => {};

/** Result of {@link useDataGridServerPager}. */
export type UseDataGridServerPagerResult = {
  pager: DataGridPaginationControls;
  /**
   * Spread onto `DataGridProvider`: `totalRowCount` puts sort and filter in server mode, and `plugins` lets a `DataGridPaginationBar` without props
   * read this pager. A `plugins` prop after the spread replaces it; add your plugins to `gridProps.plugins` instead.
   */
  gridProps: { totalRowCount: number | null; plugins: readonly DataGridPlugin[] };
};

/** The pager for rows your own data layer fetches page by page. Spread `pager` onto `DataGridPaginationBar`, or `gridProps` onto `DataGridProvider` for a bar without props. Without `onPageSizeChange` the bar hides the page-size select. */
export function useDataGridServerPager(options: UseDataGridServerPagerOptions): UseDataGridServerPagerResult {
  const { page, pageSize, totalRowCount, onPageChange, pageSizeOptions = DEFAULT_PAGE_SIZES, onPageSizeChange, unit } = options;
  const clampedPage = clampPage(page, totalRowCount, pageSize);
  const lastPage = totalRowCount === null ? null : pageCount(totalRowCount, pageSize);
  const hasMore = lastPage === null ? options.hasMore === true : clampedPage < lastPage;

  // The ref keeps the reconcile fire to one per (page, clamped) pair — no re-fire when the consumer
  // ignores the callback or passes an unstable onPageChange.
  const firedRef = useRef<{ page: number; clamped: number } | null>(null);
  useEffect(() => {
    if (totalRowCount !== null && totalRowCount <= 0) return;
    const clamped = clampPage(page, totalRowCount, pageSize);
    if (clamped === page) {
      firedRef.current = null;
      return;
    }
    const fired = firedRef.current;
    if (fired && fired.page === page && fired.clamped === clamped) return;
    firedRef.current = { page, clamped };
    callIsolated("onPageChange threw:", () => onPageChange(clamped), "[data-grid-pagination]");
  }, [page, totalRowCount, pageSize, onPageChange]);

  const pager: DataGridPaginationControls = {
    page: clampedPage,
    pageCount: lastPage ?? clampedPage + (hasMore ? 1 : 0),
    pageSize,
    pageSizeOptions: onPageSizeChange ? pageSizeOptions : NO_PAGE_SIZE_OPTIONS,
    totalRowCount,
    hasMore,
    ...(unit === "groups" || unit === "roots" ? { unit } : {}),
    onPageChange,
    onPageSizeChange: onPageSizeChange ?? noop,
  };
  const stash = usePagerStashPlugin(pager);
  const gridProps = useMemo(() => ({ totalRowCount, plugins: [stash] }), [totalRowCount, stash]);
  return { pager, gridProps };
}
