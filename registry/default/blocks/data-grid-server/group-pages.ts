"use client";

import { useDataGridServerPager, type DataGridPaginationControls } from "@/registry/default/blocks/data-grid-pagination/data-grid-pagination";
import { DEFAULT_PAGE_SIZES } from "@/registry/default/blocks/data-grid-pagination/pagination-math";
import type { ServerAggregate } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { createGroupStore, landGroups, landPivotGroups, listFor, type GroupStore, type PivotHold } from "./group-lists";
import { readGroupsAnswer, type ServerGroupsAnswer } from "./read-groups-answer";
import { isRecord } from "@/registry/default/blocks/data-grid/data-grid-sdk-shared";

/** Pages mode of the group engine: the top level is one page of groups, and a block of any list holds `pageSize` entries. */
export type GroupPagesConfig = {
  page: number;
  pageSize: number;
  pageSizeOptions?: readonly number[] | undefined;
  onPageChange: (page: number) => void;
  onPageSizeChange: (pageSize: number) => void;
};

export const pageWindowOf = (pages: GroupPagesConfig | undefined) => (pages ? { start: (pages.page - 1) * pages.pageSize, end: pages.page * pages.pageSize } : undefined);

export function isGroupsAnswer(answer: unknown): answer is ServerGroupsAnswer {
  return isRecord(answer) && Array.isArray(answer["groups"]);
}

/**
 * A store whose top level holds the `initialAnswer` as block `block`; `null` when the answer is not a usable groups answer.
 * With `pivot`, the answer also sets the held set; an equal `hold` from an earlier seed keeps its identity.
 */
export function seedGroupStore<TData>(answer: unknown, groupBy: readonly string[], blockSize: number, block: number, aggregates: readonly ServerAggregate[], pivot?: string, hold?: PivotHold, warn: (kind: string, message: string) => void = () => {}): GroupStore<TData> | null {
  if (!isGroupsAnswer(answer)) return null;
  try {
    const start = block * blockSize;
    const read = readGroupsAnswer(answer, { start, end: start + blockSize }, { topLevel: true, aggregates }, warn);
    const store = createGroupStore<TData>(groupBy, blockSize, pivot !== undefined);
    if (store.pivot && hold) store.pivot = { ...hold, pending: true };
    const top = listFor(store, [], null);
    if (pivot === undefined) {
      if (landGroups(store, top, block, read.groups, read.groupCount, 0) === "failed") return null;
    } else if (landPivotGroups(store, top, block, answer, read, { columnId: pivot, values: aggregates }, 0, warn) === "failed") return null;
    if (read.totalRowCount !== undefined) store.leafCount = read.totalRowCount;
    return store;
  } catch {
    return null;
  }
}

/** The pager of a grouped pages source: a page counts top-level groups, or the roots of a tree. Inert (no count) without `pages`. */
export function useGroupPager(pages: GroupPagesConfig | undefined, groupCount: number | null, unit: "groups" | "roots" = "groups"): { pager: DataGridPaginationControls; plugins: ReturnType<typeof useDataGridServerPager>["gridProps"]["plugins"] } {
  const { pager, gridProps } = useDataGridServerPager({
    page: pages?.page ?? 1,
    pageSize: pages?.pageSize ?? 1,
    pageSizeOptions: pages?.pageSizeOptions ?? DEFAULT_PAGE_SIZES,
    totalRowCount: pages ? groupCount : null,
    unit,
    onPageChange: pages?.onPageChange ?? noop,
    onPageSizeChange: pages?.onPageSizeChange,
  });
  return { pager, plugins: gridProps.plugins };
}

function noop() {}
