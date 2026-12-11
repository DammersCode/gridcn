import { effectivePage, fullViewOf, nextDirection, toggleSortAdditive, withFilterIds } from "./compute";
import { emitAfterWrites } from "./data-write";
import { freezeForSpec } from "./checked-rows";
import { withMatchCase } from "./filter-match-case";
import { warnRenamed } from "./renamed-names";
import type { StoreKit } from "./store-kit";
import { endAllMatching, filterSpecKey, sortSpecKey } from "./sync-props";
import { activeFilterSpecKey } from "./sync-helpers";
import type { DataGridActions, DataGridStoreState } from "./types";
import type { FilterNode } from "../types";
import { pageUnitsOf } from "./view-paging";

function commitSorts({ set, dataWrite, dropUnknownSorts, rebuildSpecView, pageReset }: StoreKit, s: DataGridStoreState, requested: DataGridStoreState["sortState"]): void {
  const sorts = dropUnknownSorts(requested, s.columns);
  const changed = sortSpecKey(sorts) !== sortSpecKey(s.sortState);
  if (!s.viewStale && !changed) return;
  // Controlled: _syncProps writes the consumer's next `sortState` prop and resets the page then.
  if (s.sortControlled) return void emitAfterWrites(dataWrite, ["onSortStateChange", () => s.onSortStateChange?.(sorts)]);
  const resetPage = changed && pageReset.armed && s.pageSize !== null && s.page !== 1;
  set((s2) => {
    const page = resetPage && !s2.pageControlled ? 1 : s2.page;
    return { page, sortState: sorts, ...rebuildSpecView(s2, { page, sortState: sorts }) };
  });
  emitAfterWrites(dataWrite, ["onSortStateChange", () => s.onSortStateChange?.(sorts)], ["onPageChange", () => resetPage && s.onPageChange?.(1)]);
}

function showAllRows({ set, get, dataWrite, rebuildPageView }: StoreKit): void {
  const s = get();
  if (s.pageSize === null) return;
  if (!s.pageSizeControlled || !s.pageControlled) {
    set((s2) => rebuildPageView(s2, s2.pageControlled ? s2.page : 1, s2.pageSizeControlled ? s2.pageSize : null));
  }
  emitAfterWrites(dataWrite, ["onPageSizeChange", () => s.onPageSizeChange?.(null)], ["onPageChange", () => s.page !== 1 && s.onPageChange?.(1)]);
}

function setPageSizeImpl(kit: StoreKit, pageSize: number | null): void {
  if (pageSize === null) return showAllRows(kit);
  const { set, get, dataWrite, rebuildPageView } = kit;
  const s = get();
  if (!Number.isFinite(pageSize) || pageSize < 1) return;
  const size = Math.floor(pageSize);
  if (size === s.pageSize) return;
  const firstRow = s.pageSize === null ? 0 : (effectivePage(s.page, pageUnitsOf(fullViewOf(s.viewIndex)), s.pageSize) - 1) * s.pageSize;
  const page = Math.floor(firstRow / size) + 1;
  if (!s.pageSizeControlled || !s.pageControlled) {
    set((s2) => rebuildPageView(s2, s2.pageControlled ? s2.page : page, s2.pageSizeControlled ? s2.pageSize : size));
  }
  emitAfterWrites(dataWrite, ["onPageSizeChange", () => s.onPageSizeChange?.(size)], ["onPageChange", () => page !== s.page && s.onPageChange?.(page)]);
}

function setFiltersImpl({ set, get, dataWrite, warnStoreOnce, dropUnknownFilters, rebuildSpecView, pageReset }: StoreKit, filters: FilterNode[]): void {
  const s = get();
  // backfills a filterId for any row the caller added without one (e.g. hand-built controlled updates).
  const withIds = withMatchCase(withFilterIds(dropUnknownFilters(filters, s.columns), warnStoreOnce), s.columns, s.cellTypes);
  if (!s.viewStale && filterSpecKey(withIds) === filterSpecKey(s.filterState)) return;
  const narrows = activeFilterSpecKey(withIds) !== activeFilterSpecKey(s.filterState);
  const resetPage = pageReset.armed && s.pageSize !== null && s.page !== 1 && narrows;
  if (!s.filterControlled) {
    set((s2) => {
      const page = resetPage && !s2.pageControlled ? 1 : s2.page;
      const changed = activeFilterSpecKey(withIds) !== activeFilterSpecKey(s2.filterState);
      return {
        page,
        filterState: withIds,
        ...rebuildSpecView(s2, { page, filterState: withIds }, changed ? freezeForSpec(s2) : s2),
        ...(s2.allMatching && changed ? endAllMatching(s2.selection) : {}),
      };
    });
  }
  emitAfterWrites(dataWrite, ["onFilterStateChange", () => s.onFilterStateChange?.(withIds)], ["onPageChange", () => resetPage && s.onPageChange?.(1)]);
}

type SpecActions = Pick<DataGridActions, "toggleSort" | "setSortState" | "setSorts" | "setPage" | "setPageSize" | "setFilterState" | "setFilters" | "setFilterJoin">;

/** The actions that sort, filter, and page the rows. */
export function createSpecActions(kit: StoreKit): SpecActions {
  const { set, get, dataWrite } = kit;
  return {
    toggleSort(columnId, { additive = false } = {}) {
      const s = get();
      const direction = nextDirection(s.sortState.find((sort) => sort.columnId === columnId)?.direction, s.columns.find((column) => column.id === columnId)?.sortingOrder);
      const single = direction === null ? [] : [{ columnId, direction }];
      commitSorts(kit, s, additive ? toggleSortAdditive(s.sortState, columnId, direction) : single);
    },
    setSortState: (sorts) => commitSorts(kit, get(), [...sorts]),
    setSorts(sorts) {
      warnRenamed(kit.warnStoreOnce, "setSorts", "setSortState");
      commitSorts(kit, get(), [...sorts]);
    },
    setPage(page) {
      const s = get();
      if (s.pageSize === null || !Number.isFinite(page)) return;
      const next = Math.max(1, Math.floor(page));
      if (next === s.page) return;
      if (!s.pageControlled) set((s2) => kit.rebuildPageView(s2, next, s2.pageSize));
      emitAfterWrites(dataWrite, ["onPageChange", () => s.onPageChange?.(next)]);
    },
    setPageSize: (pageSize) => setPageSizeImpl(kit, pageSize),
    setFilterState: (filters) => setFiltersImpl(kit, [...filters]),
    setFilters(filters) {
      warnRenamed(kit.warnStoreOnce, "setFilters", "setFilterState");
      setFiltersImpl(kit, [...filters]);
    },
    setFilterJoin(join) {
      const s = get();
      const next = join === "or" ? "or" : "and";
      if (next === s.filterJoin) return;
      const resetPage = kit.pageReset.armed && s.pageSize !== null && s.page !== 1;
      if (!s.filterJoinControlled) {
        set((s2) => {
          const page = resetPage && !s2.pageControlled ? 1 : s2.page;
          return { page, filterJoin: next, ...kit.rebuildSpecView(s2, { page, filterJoin: next }, freezeForSpec(s2)), ...(s2.allMatching ? endAllMatching(s2.selection) : {}) };
        });
      }
      emitAfterWrites(dataWrite, ["onFilterJoinChange", () => s.onFilterJoinChange?.(next)], ["onPageChange", () => resetPage && s.onPageChange?.(1)]);
    },
  };
}
