import type { StoreApi } from "zustand/vanilla";
import { freezeForSpec } from "./checked-rows";
import { computeSearchMatches } from "./compute";
import { narrowedSearchView } from "./search-narrow";
import { emitAfterWrites, type DataWriteContext } from "./data-write-core";
import { clearStaleRows } from "./server-stale";
import { endAllMatching } from "./sync-helpers";
import type { SyncMemory } from "./sync-props";
import type { DataGridActions, DataGridStoreState } from "./types";
import { viewFiltersOf } from "./view-filters";

type Deps = {
  set: StoreApi<DataGridStoreState>["setState"];
  get: StoreApi<DataGridStoreState>["getState"];
  dataWrite: DataWriteContext;
  memory: SyncMemory;
  rebuildSpecView: (s2: DataGridStoreState, next: Partial<DataGridStoreState>, followFrom: DataGridStoreState, viewIndex?: number[]) => Partial<DataGridStoreState>;
};

export function createSearchActions({ set, get, dataWrite, memory, rebuildSpecView }: Deps): Pick<DataGridActions, "setSearch"> {
  return {
    setSearch(text, options) {
      const s = get();
      const searchOptions = options ? { matchCase: options.matchCase ?? s.searchOptions.matchCase, wholeCell: options.wholeCell ?? s.searchOptions.wholeCell } : s.searchOptions;
      const optionsChanged = searchOptions.matchCase !== s.searchOptions.matchCase || searchOptions.wholeCell !== s.searchOptions.wholeCell;
      const applies = !s.searchControlled || optionsChanged;
      const nextText = s.searchControlled ? s.searchText : text;
      // The old list first: the memo keeps one list per filters array, and the sync baseline must hold the new one.
      const prevFilters = viewFiltersOf(s);
      const nextFilters = viewFiltersOf({ ...s, searchText: nextText, searchOptions });
      // Under searchMode="filter" the view changes with the search, as with a filter change.
      const narrows = applies && nextFilters !== prevFilters;
      const resetPage = narrows && s.pageSize !== null && s.page !== 1;
      if (applies) {
        // The sync baseline follows, so a data echo keeps the view through a write as under a column filter.
        memory.lastSyncInputs = { ...memory.lastSyncInputs, searchText: nextText, filterState: nextFilters };
        set((s2) => {
          const page = resetPage && !s2.pageControlled ? 1 : s2.page;
          const next = { ...s2, searchText: nextText, searchOptions, page };
          const textChanged = nextText !== s2.searchText;
          const frozen = textChanged ? freezeForSpec(s2) : s2;
          // Read before the stale rows clear below: they rule the narrowing out.
          const narrowed = narrows ? narrowedSearchView(s2, next) : null;
          return {
            searchText: nextText,
            searchOptions,
            ...(textChanged && dataWrite.staleRows.size > 0 ? clearStaleRows(dataWrite) : {}),
            ...(narrows ? { page, ...rebuildSpecView(next, {}, frozen, narrowed ?? undefined) } : { ...computeSearchMatches(next), ...(frozen !== s2 ? { treeChecks: frozen.treeChecks } : {}) }),
            ...(s2.allMatching && textChanged ? endAllMatching(s2.selection) : {}),
          };
        });
      }
      if (text !== s.searchText || resetPage) {
        emitAfterWrites(dataWrite, ["onSearchTextChange", () => text !== s.searchText && s.onSearchTextChange?.(text)], ["onPageChange", () => resetPage && s.onPageChange?.(1)]);
      }
    },
  };
}
