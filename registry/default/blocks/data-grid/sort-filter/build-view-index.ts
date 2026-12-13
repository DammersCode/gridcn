import type { FilterJoinOperator, FilterNode, FilterSpec, SortSpec } from "../types";
import { forEachFilterSpec, groupChildren, hasBlankOperand, isFilterGroup, withRootJoin } from "./filter-tree";
import { sortCollator } from "./sort-collator";
import { createFilterMatcher, createNumberMatcher, isBuiltInOperator, type FilterMatcherOptions, type ScopedFilterMatcherOptions } from "./matches-filter";
import { KEYED_SORT_MIN_ROWS, sortByKeys, type SortKeyCache, type SortKeyReader } from "./keyed-sort";
import { at } from "../lib/typed";
// file-local declaration, so the literal below typechecks in consumers without @types/node
declare const process: { env: { NODE_ENV?: string | undefined } };

/**
 * Read-only accessor the view-index builder uses to reach cell data without
 * knowing the row type. `compare` supplies a custom row-index comparator for a
 * column (a column `sortCompare` or its cell type's `compare`). Without one, the
 * full build compares `getText` keys with a shared collator (empty last in both
 * directions); the incremental update uses `defaultCompareText`.
 *
 * A `compare` a caller returns MUST be deterministic and depend only on the two
 * rows' current values — {@link updateViewIndex} reuses the untouched rows'
 * order under it instead of re-deriving it.
 */
export type CellAccessor = {
  /** The raw text the filter matcher, the empty check, and the default sort read. */
  getText(rowIndex: number, columnId: string): string;
  /** The quick-search text; defaults to `getText`. */
  getSearchText?: ((rowIndex: number, columnId: string) => string) | undefined;
  /** The rows of `rows`, in order, whose quick-search text in any of `columnIds` passes `test`; same rows as reading `getSearchText` per cell. */
  searchRows?: ((columnIds: readonly string[], test: (text: string) => boolean, rows: readonly number[]) => number[]) | undefined;
  compare?(columnId: string): ((a: number, b: number) => number) | undefined;
  /** Whether a row's cell in `columnId` is empty for sort placement; defaults to `getText() === ""`. */
  isEmpty?(rowIndex: number, columnId: string): boolean;
  /** The column's raw (un-stringified) cell value; only needed by a column's `filter.match`. */
  getValue?(rowIndex: number, columnId: string): unknown;
  /**
   * Opts a column into the keyed sort when its comparator is exactly a built-in one (see
   * {@link SortKeyReader}); the result must order rows exactly as `compare` and `isEmpty` do. A column
   * without it sorts through `compare`.
   */
  sortKeys?(columnId: string): SortKeyReader | undefined;
  /** Keeps each sorted column's keys between sorts, so a direction change or a new filter orders the rows without reading them again. */
  sortKeyCache?: SortKeyCache | undefined;
  /** The column's `filter.match` predicate for `operator`, if one evaluates it; a throw of `filter.match` must fail the row inside it. */
  filterMatch?(columnId: string, operator: FilterSpec["operator"]): ((value: unknown, filter: FilterSpec) => boolean) | undefined;
  /** The column's `filter.compare`, ordering text against a filter bound. */
  filterCompare?(columnId: string): ((text: string, bound: string) => number) | undefined;
  /** Whether the column's built-in text and set operators respect letter case. */
  filterMatchCase?(columnId: string): boolean;
  /** Whether the text filters of a column ignore the accent marks U+0300 to U+036F; the grid marks its own filter specs instead. */
  filterIgnoreDiacritics?(columnId: string): boolean;
  /** The `match` of the custom operator `operator` registered on the column, if any. */
  customFilterMatch?(columnId: string, operator: string): ((text: string, filter: FilterSpec) => boolean) | undefined;
  /** Reads a row's value in `columnId` and tells whether the read threw, such as a throwing `accessorFn`; `undefined` for a column whose read cannot throw. */
  readThrows?(columnId: string): ((rowIndex: number) => boolean) | undefined;
  /** The grid a throwing column function reports once for, per column; without it, once per function. */
  errorScope?: object | undefined;
};

/**
 * The read checks of the filter columns whose read can throw. A row whose read throws in a filter column
 * fails the filters, also under `not` and whatever the filter tests read, so it never widens a filtered scope.
 */
export function readThrowChecks(accessor: CellAccessor, filters: readonly FilterNode[]): ((row: number) => boolean)[] {
  if (!accessor.readThrows) return [];
  const columnIds = new Set<string>();
  forEachFilterSpec(filters, (spec) => hasBlankOperand(spec) || columnIds.add(spec.columnId));
  const checks: ((row: number) => boolean)[] = [];
  for (const columnId of columnIds) {
    const check = accessor.readThrows(columnId);
    if (check) checks.push(check);
  }
  return checks;
}

/** Keys the quick-search test of an internal filter spec; the view narrows by it under `searchMode="filter"`. */
export const SEARCH_TEST: unique symbol = Symbol("searchTest");

/** A filter spec that tests a row's quick-search text in one column. */
export type SearchFilterSpec = FilterSpec & { readonly [SEARCH_TEST]: (text: string) => boolean };

const isSearchFilter = (filter: FilterSpec): filter is SearchFilterSpec => SEARCH_TEST in filter;

/** Marks an internal filter spec that ignores the accent marks U+0300 to U+036F, under the grid's `ignoreDiacritics`. */
export const IGNORE_DIACRITICS: unique symbol = Symbol("ignoreDiacritics");

const ignoresDiacritics = (filter: FilterSpec): boolean => IGNORE_DIACRITICS in filter;

const MAX_WARNED_OPERATORS = 100;
const warnedUnwiredOperators = new Set<string>();

/**
 * One filter's per-row test: the column's `filter.match` (raw value) when the accessor provides
 * both the predicate and raw values and the operator is built in, else the text matcher with the
 * column's `filter.compare` and the custom operator's `match`. Both the rebuild and the
 * incremental path build through this so a custom predicate can never desync between them.
 */
export function makeFilterTest(accessor: CellAccessor, filter: FilterSpec): (row: number) => boolean {
  const searchTest = isSearchFilter(filter) ? filter[SEARCH_TEST] : undefined;
  if (searchTest) {
    const readSearchText = searchTextReader(accessor);
    return (row: number) => searchTest(readSearchText(row, filter.columnId));
  }
  if (hasBlankOperand(filter)) return () => true;
  const custom = accessor.filterMatch?.(filter.columnId, filter.operator);
  const getValue = accessor.getValue;
  if (custom && getValue && isBuiltInOperator(filter.operator)) return (row: number) => custom(getValue(row, filter.columnId), filter);
  const compare = accessor.filterCompare?.(filter.columnId);
  const customMatch = accessor.customFilterMatch?.(filter.columnId, filter.operator);
  if (!customMatch && !isBuiltInOperator(filter.operator) && process.env.NODE_ENV !== "production") {
    const key = `${filter.columnId}:${filter.operator}`;
    if (!warnedUnwiredOperators.has(key) && warnedUnwiredOperators.size < MAX_WARNED_OPERATORS) {
      warnedUnwiredOperators.add(key);
      console.warn(
        `[data-grid] the filter operator "${filter.operator}" on column "${filter.columnId}" has no \`match\`, so the grid does not narrow rows with it. Give it a \`match\` in the column's \`filter.operators\`, or use filterMode="server".`,
      );
    }
  }
  // custom matchers and accessors are stored row-erased at the row-generic boundary
  const test = createFilterMatcher(filter, { compare, custom: customMatch, matchCase: accessor.filterMatchCase?.(filter.columnId), ignoreDiacritics: ignoresDiacritics(filter) || accessor.filterIgnoreDiacritics?.(filter.columnId) === true, errorScope: accessor.errorScope } as ScopedFilterMatcherOptions);
  const numberTest = !compare && getValue ? createNumberMatcher(filter) : null;
  if (numberTest && getValue) {
    return (row: number) => {
      const value = getValue(row, filter.columnId);
      return typeof value === "number" && value === value ? numberTest(value) : test(accessor.getText(row, filter.columnId));
    };
  }
  return (row: number) => test(accessor.getText(row, filter.columnId));
}

/** The quick-search group `withSearch` builds: an `or` of search specs that share one text test. */
function searchGroupOf(node: FilterNode): { columnIds: string[]; test: (text: string) => boolean } | null {
  if (!isFilterGroup(node) || node.join !== "or" || node.not) return null;
  const children = groupChildren(node);
  const first = children[0];
  if (!first || isFilterGroup(first) || !isSearchFilter(first)) return null;
  const test = first[SEARCH_TEST];
  const columnIds: string[] = [];
  for (const child of children) {
    if (isFilterGroup(child) || !isSearchFilter(child) || child[SEARCH_TEST] !== test) return null;
    columnIds.push(child.columnId);
  }
  return { columnIds, test };
}

/** The rows of `rows` that pass `node`; a quick-search group goes through the accessor's one scan per column. */
export function filterRows(accessor: CellAccessor, node: FilterNode, rows: number[]): number[] {
  const search = accessor.searchRows ? searchGroupOf(node) : null;
  if (search && accessor.searchRows) return accessor.searchRows(search.columnIds, search.test, rows);
  const test = makeFilterNodeTest(accessor, node);
  return rows.filter((row) => test(row));
}

/**
 * One node's per-row test. A group compiles to one closure over its children's tests: `every` for
 * `"and"`, `some` for `"or"`; any join other than `"or"` evaluates as `"and"`, and an empty group
 * matches every row. `not: true` negates a non-empty group. A filter with a blank operand counts as absent.
 */
export function makeFilterNodeTest(accessor: CellAccessor, node: FilterNode): (row: number) => boolean {
  if (!isFilterGroup(node)) return makeFilterTest(accessor, node);
  return makeGroupTest(accessor, groupChildren(node), node.join, node.not === true);
}

/** A filter with a blank operand, or a group of only such filters: the tree evaluates as if it were absent. */
const isBlankNode = (node: FilterNode): boolean => (isFilterGroup(node) ? groupChildren(node).length > 0 && groupChildren(node).every(isBlankNode) : hasBlankOperand(node));

function makeGroupTest(accessor: CellAccessor, children: readonly FilterNode[], join: FilterJoinOperator, not: boolean): (row: number) => boolean {
  // A test that passed every row in place of a blank node would decide an `or` group.
  const tests = children.flatMap((child) => (isBlankNode(child) ? [] : [makeFilterNodeTest(accessor, child)]));
  if (tests.length === 0) return () => true;
  const match = tests.length === 1 ? at(tests, 0) : join === "or" ? (row: number) => tests.some((test) => test(row)) : (row: number) => tests.every((test) => test(row));
  return not ? (row) => !match(row) : match;
}

/** What {@link createFilterTreeMatcher} reads: the cell text of a row, and the matcher options of a column. */
export type FilterTreeMatcherOptions<T> = {
  getText: (row: T, columnId: string) => string;
  optionsOf?: ((columnId: string) => FilterMatcherOptions | undefined) | undefined;
};

/**
 * One test over a whole `FilterNode[]` tree for rows you hold, built through {@link makeFilterNodeTest}.
 * The roots combine with `"and"`; a top-level `filterJoin: "or"` must be passed as one `{ join: "or", filters }` group.
 */
export function createFilterTreeMatcher<T>(filters: readonly FilterNode[], { getText, optionsOf }: FilterTreeMatcherOptions<T>): (row: T) => boolean {
  let current: T;
  const accessor: CellAccessor = {
    getText: (_, columnId) => getText(current, columnId),
    filterCompare: (columnId) => optionsOf?.(columnId)?.compare,
    customFilterMatch: (columnId) => optionsOf?.(columnId)?.custom,
    filterMatchCase: (columnId) => optionsOf?.(columnId)?.matchCase === true,
    filterIgnoreDiacritics: (columnId) => optionsOf?.(columnId)?.ignoreDiacritics === true,
  };
  const test = makeGroupTest(accessor, Array.isArray(filters) ? filters : [], "and", false);
  return (row) => {
    current = row;
    return test(0);
  };
}

/** The accessor's quick-search reader: `getSearchText` when present, else `getText`. */
export function searchTextReader(accessor: CellAccessor): (rowIndex: number, columnId: string) => string {
  return accessor.getSearchText ?? ((rowIndex, columnId) => accessor.getText(rowIndex, columnId));
}

/** Whether `row`'s cell in `columnId` counts as empty for sort placement — empty sorts last in BOTH directions. */
export function isEmptyCell(accessor: CellAccessor, rowIndex: number, columnId: string): boolean {
  return accessor.isEmpty ? accessor.isEmpty(rowIndex, columnId) : accessor.getText(rowIndex, columnId) === "";
}

/**
 * Options for {@link buildViewIndex}. `searchColumnIds` is only consulted
 * when `search` is set; if omitted in that case, the search filter is
 * skipped (no rows are excluded) rather than matching against zero columns.
 */
export type ViewIndexOptions = {
  sorts: SortSpec[];
  filters: readonly FilterNode[];
  /** How the top-level `filters` combine. Default: `"and"`. */
  filterJoin?: FilterJoinOperator | undefined;
  search?: string | undefined;
  searchColumnIds?: string[] | undefined;
};

/**
 * Computes the row-index view: filter, then search, then a stable
 * multi-column sort. `sorts[0]` is primary; each subsequent sort only
 * breaks ties left by the ones before it. No sorts leaves filtered/searched
 * rows in their original order.
 */
export function buildViewIndex(
  rowCount: number,
  accessor: CellAccessor,
  opts: ViewIndexOptions,
): number[] {
  let indices: number[] = [];
  for (let i = 0; i < rowCount; i++) indices.push(i);

  const filters = withRootJoin(opts.filters, opts.filterJoin);
  if (filters.length > 0) {
    // One test per top-level node, built once outside the per-row loop: a numeric bound is parsed here, not per row.
    // Narrowing node by node keeps a flat list on the short-circuiting path it always had.
    for (const node of filters) {
      indices = filterRows(accessor, node, indices);
    }
    const readThrows = readThrowChecks(accessor, filters);
    if (readThrows.length > 0) indices = indices.filter((row) => !readThrows.some((check) => check(row)));
  }

  const search = opts.search?.trim();
  if (search && opts.searchColumnIds) {
    const needle = search.toLowerCase();
    const columnIds = opts.searchColumnIds;
    const readSearchText = searchTextReader(accessor);
    indices = indices.filter((row) =>
      columnIds.some((columnId) => readSearchText(row, columnId).toLowerCase().includes(needle)),
    );
  }

  return opts.sorts.length === 0 ? indices : sortRows(indices, rowCount, accessor, opts.sorts);
}

/** The stable multi-column sort of {@link buildViewIndex}, over `indices` (ascending data indices below `rowCount`, no repeats). */
export function sortRows(indices: readonly number[], rowCount: number, accessor: CellAccessor, sorts: readonly SortSpec[]): number[] {
  if (indices.length >= KEYED_SORT_MIN_ROWS) {
    const keyed = sortByKeys(indices, accessor, sorts, rowCount);
    if (keyed) return keyed;
  }

  // One collator amortized across every default-compare column and every pairwise
  // comparison in this call, instead of a lookup per comparison.
  const collator = sortCollator();

  const comparators = sorts.map((sort) => {
    const custom = accessor.compare?.(sort.columnId);
    const dir = sort.direction === "asc" ? 1 : -1;

    if (custom) {
      const empties = new Uint8Array(rowCount);
      for (const row of indices) empties[row] = isEmptyCell(accessor, row, sort.columnId) ? 1 : 0;
      // Same empty-last-in-both-directions rule as the default path, so a typed column's blanks
      // don't flip sides on a direction change while a text column's stay put.
      return (a: number, b: number) => {
        const emptyA = empties[a] === 1;
        const emptyB = empties[b] === 1;
        if (emptyA && emptyB) return 0;
        if (emptyA) return 1;
        if (emptyB) return -1;
        return dir * custom(a, b);
      };
    }

    // Each row's text key is read once (O(n)) into a dense array, not on every comparison.
    const keys = new Array<string>(rowCount);
    for (const row of indices) keys[row] = accessor.getText(row, sort.columnId);

    // Empty sorts last in both directions; only the non-empty order flips.
    return (a: number, b: number) => {
      // every compared row has a key; `?? ""` only answers noUncheckedIndexedAccess in this per-comparison path
      const textA = keys[a] ?? "";
      const textB = keys[b] ?? "";
      if (textA === "") return textB === "" ? 0 : 1;
      if (textB === "") return -1;
      return dir * collator.compare(textA, textB);
    };
  });

  // Decorate-sort-undecorate keeps the sort stable across the composed comparators.
  const decorated = indices.map((row, position) => ({ row, position }));
  decorated.sort((a, b) => {
    for (const cmp of comparators) {
      const result = cmp(a.row, b.row);
      if (result !== 0) return result;
    }
    return a.position - b.position;
  });

  return decorated.map((d) => d.row);
}
