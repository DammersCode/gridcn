/** Domain barrel — sort/filter/search: compare fns, filter matching, view-index, search matches. */
export { defaultCompareText } from "./default-compare-text";
export { matchesFilter, createFilterMatcher, isBuiltInOperator, type FilterMatcherOptions } from "./matches-filter";
export { buildViewIndex, isEmptyCell, createFilterTreeMatcher, makeFilterNodeTest, makeFilterTest, searchTextReader, SEARCH_TEST, type CellAccessor, type SearchFilterSpec, type FilterTreeMatcherOptions, type ViewIndexOptions } from "./build-view-index";
export { createTextMatcher, createWordMatchers, searchWords, matchedColumns, findSearchMatches, type SearchMatch } from "./find-search-matches";
export {
  updateViewIndex,
  makeViewComparator,
  makeFilterPredicate,
  lowerBound,
  INCREMENTAL_PATCH_LIMIT,
  type IncrementalBailReason,
  type IncrementalViewIndexResult,
} from "./incremental-view-index";
export {
  MAX_FILTER_GROUP_DEPTH,
  countFilterSpecs,
  forEachFilterSpec,
  groupChildren,
  hasFilterOnColumn,
  isFilterGroup,
  pruneFilterSpecs,
} from "./filter-tree";
