import type { Emit } from "./data-write-core";
import type { DataGridStoreState } from "./types";

/**
 * The page reset of one spec action (sort, filter, join, search, group, pivot): a paged grid goes
 * back to page 1 and reports it, unless the provider holds the reset off while its mount effects
 * restore a URL or saved view. A spec prop resets through `reportPageOne` in sync-recompute.ts.
 */
export function specPageReset(pageReset: { armed: boolean }, s: DataGridStoreState, changed = true) {
  const reset = changed && pageReset.armed && s.pageSize !== null && s.page !== 1;
  return {
    reset,
    pageOf: (s2: DataGridStoreState): number => (reset && !s2.pageControlled ? 1 : s2.page),
    emit: ["onPageChange", () => reset && s.onPageChange?.(1)] satisfies Emit,
  };
}
