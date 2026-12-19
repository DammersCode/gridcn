import type { FilterJoinOperator, FilterNode } from "../types";
import { IGNORE_DIACRITICS, SEARCH_TEST, type SearchFilterSpec } from "../sort-filter/build-view-index";
import { activeFilters, withRootJoin } from "../sort-filter/filter-tree";
import { createWordMatchers } from "../sort-filter/find-search-matches";
import type { DataGridStoreState } from "./types";

const NO_FILTERS: FilterNode[] = [];

/** The quick search a client view narrows by: its text, its options, and the ids of the columns it reads. */
export type ViewSearch = { text: string; options: DataGridStoreState["searchOptions"]; columnIds: readonly string[] };

type ViewSearchSource = Pick<DataGridStoreState, "searchMode" | "filterMode" | "searchText" | "searchOptions" | "columns" | "hiddenColumns" | "groupBy" | "pivotColumnIds">;

/** Whether a client quick search narrows the view, as a column filter does. */
export const clientSearchNarrows = (s: Pick<DataGridStoreState, "searchMode" | "filterMode" | "searchText">): boolean => s.searchMode === "filter" && s.filterMode !== "server" && s.searchText.trim() !== "";

/** The ids of the columns the quick search reads; the full scan, the rescan after a write and the view filter must agree. */
export const searchedColumnIds = (columns: readonly { id: string; searchable?: boolean | undefined; selectable?: boolean | undefined }[]): string[] => columns.flatMap((column) => (column.searchable === false || column.selectable === false ? [] : [column.id]));

/** The search that narrows the view: only under `searchMode="filter"` with search text, client filtering, and no pivot. */
export function viewSearchOf(s: ViewSearchSource): ViewSearch | null {
  if (!clientSearchNarrows(s)) return null;
  if (s.groupBy.length > 0 && s.pivotColumnIds.length > 0) return null;
  const hidden = new Set(s.hiddenColumns);
  return { text: s.searchText, options: s.searchOptions, columnIds: searchedColumnIds(s.columns.filter((column) => !hidden.has(column.id))) };
}

const searchFilters = new WeakMap<readonly FilterNode[], { key: string; filters: FilterNode[] }>();

/** `filters` with an `or` group of one search spec per searched column; the list keeps its identity while the filters and the search stay equal. */
function withSearch(filters: FilterNode[], search: ViewSearch): FilterNode[] {
  const tests = createWordMatchers(search.text, search.options);
  if (!tests) return filters;
  const key = JSON.stringify([search.options.matchCase === true, search.options.wholeCell === true, search.options.byWord !== false, search.options.ignoreDiacritics === true, search.text, search.columnIds]);
  const cached = searchFilters.get(filters);
  if (cached?.key === key) return cached.filters;
  const groups = tests.map((test) => ({ join: "or" as const, filters: search.columnIds.map((columnId): SearchFilterSpec => ({ columnId, operator: "contains", value: search.text, [SEARCH_TEST]: test })) }));
  const next = [...filters, ...groups];
  searchFilters.set(filters, { key, filters: next });
  return next;
}

const accentFree = new WeakMap<readonly FilterNode[], FilterNode[]>();

const markSpecs = (nodes: readonly FilterNode[]): FilterNode[] =>
  nodes.map((node) => ("filters" in node ? { ...node, filters: markSpecs(node.filters) } : { ...node, [IGNORE_DIACRITICS]: true }));

/** `filters` with every spec marked to ignore the accent marks U+0300 to U+036F; the list keeps its identity while `filters` does. */
function withoutAccents(filters: FilterNode[]): FilterNode[] {
  if (filters.length === 0) return filters;
  let marked = accentFree.get(filters);
  if (!marked) accentFree.set(filters, (marked = markSpecs(filters)));
  return marked;
}

/** How {@link viewFilters} joins the filters, adds the quick search, and strips the accent marks U+0300 to U+036F. */
export type ViewFilterOptions = { join?: FilterJoinOperator | undefined; search?: ViewSearch | null | undefined; ignoreDiacritics?: boolean | undefined };

/** The filters a view rebuild applies: none in `"server"` mode, where the consumer's rows arrive pre-filtered, none with a blank operand, plus the quick search under `searchMode="filter"`. */
export function viewFilters(mode: "client" | "server", filters: FilterNode[], { join, search, ignoreDiacritics = false }: ViewFilterOptions = {}): FilterNode[] {
  if (mode === "server") return NO_FILTERS;
  const joined = withRootJoin(activeFilters(filters), join);
  const marked = ignoreDiacritics ? withoutAccents(joined) : joined;
  return search ? withSearch(marked, search) : marked;
}

/** {@link viewFilters} of the filters and the search of `s`. */
export function viewFiltersOf(s: ViewSearchSource & Pick<DataGridStoreState, "filterState" | "filterJoin">): FilterNode[] {
  return viewFilters(s.filterMode, s.filterState, { join: s.filterJoin, search: viewSearchOf(s), ignoreDiacritics: s.searchOptions.ignoreDiacritics });
}
