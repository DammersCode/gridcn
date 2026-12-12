import type { StoreApi } from "zustand/vanilla";
import { freezeForSpec } from "./checked-rows";
import { computeSearchMatches, fullViewOf, viewWindowOf, windowView } from "./compute";
import { MAX_SPEC_SEARCH_LENGTH } from "../sort-filter/filter-tree";
import { narrowedSearchView } from "./search-narrow";
import { isSettledPlainView, recallSearchView, rememberSearchView } from "./search-view-cache";
import { emitAfterWrites, type DataWriteContext } from "./data-write-core";
import { clearStaleRows, serverSpecChanged } from "./server-stale";
import { endAllMatching } from "./sync-helpers";
import { specPageReset } from "./page-reset";
import type { SyncMemory } from "./sync-props";
import type { DataGridActions, DataGridStoreState } from "./types";
import { viewFiltersOf } from "./view-filters";

type Deps = {
  set: StoreApi<DataGridStoreState>["setState"];
  get: StoreApi<DataGridStoreState>["getState"];
  dataWrite: DataWriteContext;
  memory: SyncMemory;
  pageReset: { armed: boolean };
  rebuildSpecView: (s2: DataGridStoreState, next: Partial<DataGridStoreState>, followFrom: DataGridStoreState, viewIndex?: number[]) => Partial<DataGridStoreState>;
};

export function createSearchActions({ set, get, dataWrite, memory, pageReset, rebuildSpecView }: Deps): Pick<DataGridActions, "setSearchText"> {
  return {
    setSearchText(fullText, options) {
      const text = fullText.slice(0, MAX_SPEC_SEARCH_LENGTH);
      const s = get();
      // `byWord` holds for one call only, so the find panel that turns it off leaves the toolbar search by word.
      const wanted = { ...s.searchOptions, matchCase: options?.matchCase ?? s.searchOptions.matchCase, wholeCell: options?.wholeCell ?? s.searchOptions.wholeCell, byWord: options?.byWord };
      const optionsChanged = wanted.matchCase !== s.searchOptions.matchCase || wanted.wholeCell !== s.searchOptions.wholeCell || wanted.byWord !== s.searchOptions.byWord;
      const searchOptions = optionsChanged ? wanted : s.searchOptions;
      const applies = !s.searchControlled || optionsChanged;
      const nextText = s.searchControlled ? s.searchText : text;
      // The old list first: the memo keeps one list per filters array, and the sync baseline must hold the new one.
      const prevFilters = viewFiltersOf(s);
      const nextFilters = viewFiltersOf({ ...s, searchText: nextText, searchOptions });
      // Under searchMode="filter" the view changes with the search, as with a filter change.
      const narrows = applies && nextFilters !== prevFilters;
      const pages = specPageReset(pageReset, s, narrows);
      if (applies) {
        // The sync baseline follows, so a data echo keeps the view through a write as under a column filter.
        memory.lastSyncInputs = { ...memory.lastSyncInputs, searchText: nextText, filterState: nextFilters };
        set((s2) => {
          const page = pages.pageOf(s2);
          const next = { ...s2, searchText: nextText, searchOptions, page };
          const specChanged = nextText !== s2.searchText || serverSpecChanged(s2, next);
          const frozen = specChanged ? freezeForSpec(s2) : s2;
          // Read before the stale rows clear below: they rule the narrowing out.
          if (narrows && isSettledPlainView(s2)) rememberSearchView(dataWrite, s2, fullViewOf(s2.viewIndex));
          const recalled = narrows ? recallSearchView(dataWrite, next) : null;
          const narrowed = recalled ? windowView(recalled, viewWindowOf(next), s2.viewIndex) : narrows ? narrowedSearchView(s2, next) : null;
          const rebuilt = narrows ? rebuildSpecView(next, {}, frozen, narrowed ?? undefined) : null;
          if (rebuilt?.viewIndex) rememberSearchView(dataWrite, { ...next, viewIndex: rebuilt.viewIndex }, fullViewOf(rebuilt.viewIndex));
          return {
            searchText: nextText,
            searchOptions,
            ...(specChanged && dataWrite.staleRows.size > 0 ? clearStaleRows(dataWrite) : {}),
            ...(rebuilt ? { page, ...rebuilt } : { ...computeSearchMatches(next), ...(frozen !== s2 ? { treeChecks: frozen.treeChecks } : {}) }),
            ...(s2.allMatching && specChanged ? endAllMatching(s2.selection) : {}),
          };
        });
      }
      if (text !== s.searchText || pages.reset) {
        emitAfterWrites(dataWrite, ["onSearchTextChange", () => text !== s.searchText && s.onSearchTextChange?.(text)], pages.emit);
      }
    },
  };
}
