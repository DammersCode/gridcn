/** Server-safe part of `data-grid-sdk` for add-on code that runs on the server. No module it imports carries "use client". */
export { MAX_FILTER_GROUP_DEPTH, MAX_SPEC_SEARCH_LENGTH, MAX_SPEC_SORTS, hasBlankOperand, pruneFilterSpecs } from "./sort-filter/filter-tree";
export { filterOperatorInput } from "./cell-types/capabilities";
export { isBuiltInOperator } from "./sort-filter/matches-filter";
export { searchWords } from "./sort-filter/find-search-matches";
export { allSync, at, fieldOf, getOrThrow, invariant, isDefined, isRecord } from "./lib/typed";
