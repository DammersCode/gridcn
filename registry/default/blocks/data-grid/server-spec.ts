import type { FilterJoinOperator, FilterNode, SortSpec } from "./types";
import { activeFilters } from "./sort-filter/filter-tree";
import { isLiteralWord } from "./sort-filter/find-search-matches";

/** A half-open row range: `start` is included, `end` is excluded. */
export type RowRange = { start: number; end: number };

/** The sorts, filters, filter join, quick-search text, and search mode of a server request, plus the grouping while grouped, handed to `fetchRows` so a request carries its own spec. */
export type ServerSpec = {
  sorts: readonly SortSpec[];
  filters: readonly FilterNode[];
  /** How the top-level `filters` combine. Present only as `"or"`; absent means `"and"`. */
  filterJoin?: "or" | undefined;
  searchText: string;
  /** Present only as `false`, when the grid searches `searchText` as one phrase, as the find and replace panel does, and the phrase splits into other words. Absent means one word for each space. */
  searchByWord?: false | undefined;
  /** Group column ids, outermost first. Present only while the grid is grouped. */
  groupBy?: readonly string[] | undefined;
  /** The reducers of the group rows, one per column. Present only while the grid is grouped and a column has an aggregate. */
  aggregates?: readonly ServerAggregate[] | undefined;
  /** Present only under pivot. Needs `groupBy` and `aggregates`; the values are `aggregates`. Takes 1 column id. `useDataGridServerRows` sends it only with 1 `groupBy` column and never on an ungrouped request. */
  pivot?: { columnIds: readonly string[] } | undefined;
};

/** One reducer the server computes for a column of every group row. */
export type ServerAggregate = { columnId: string; reducer: "sum" | "avg" | "min" | "max" | "count" };

/** A server spec with no sort, no filter, and no search. */
export const EMPTY_SERVER_SPEC: ServerSpec = { sorts: [], filters: [], searchText: "" };

/** The spec of a grid state: blank filters left out, `filterJoin` set only for `"or"`, `searchByWord` only for `false`. */
export function serverSpecOf(state: { sortState: readonly SortSpec[]; filterState: readonly FilterNode[]; filterJoin?: FilterJoinOperator | undefined; searchText: string; searchOptions?: { byWord?: boolean | undefined } | undefined }): ServerSpec {
  return { sorts: state.sortState, filters: activeFilters(state.filterState), ...(state.filterJoin === "or" ? { filterJoin: "or" as const } : null), searchText: state.searchText, ...(state.searchOptions?.byWord === false && !isLiteralWord(state.searchText) && state.searchText.trim() !== "" ? { searchByWord: false as const } : null) };
}

const isEmptyGroupField = (key: string, value: unknown) => (key === "groupBy" || key === "aggregates") && Array.isArray(value) && value.length === 0;

/** A spec compared by content: the generated `filterId`s change when the same filters are re-created, an empty `groupBy` or `aggregates` equals none, a filter with a blank operand changes no row, and the `requiresValue` mark counts only through that blank test. */
export function serverSpecKey(spec: ServerSpec): string {
  const keyed = { ...spec, filters: activeFilters(spec.filters) };
  return JSON.stringify(keyed, (key, value: unknown) => (key === "filterId" || key === "requiresValue" || (key === "not" && value === false) || isEmptyGroupField(key, value) ? undefined : value));
}
