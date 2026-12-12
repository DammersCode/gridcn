/** Bounds `parseQuery` enforces on every request before it walks the filter tree. Every field is optional. */
export type QueryLimits = {
  /** Most nodes in the filter tree, groups included. Default 128. */
  maxFilterNodes?: number | undefined;
  /** Most filter rows in the tree. Default 64. */
  maxFilterLeaves?: number | undefined;
  /** Most sort keys. Default 64. */
  maxSorts?: number | undefined;
  /** Longest text of one filter value. Default 1000. */
  maxValueLength?: number | undefined;
  /** Longest number text, and most whole or fractional digits of an int or decimal value once its exponent expands. Default 40. */
  maxNumberLength?: number | undefined;
  /** Most entries of one `isAnyOf` or `isNoneOf` list. Default 1000. */
  maxListLength?: number | undefined;
  /** Most list entries in the whole tree. Default 5000. */
  maxTreeListValues?: number | undefined;
  /** Most UTF-8 bytes of string content in the whole tree. Default 262144. */
  maxTreeStringBytes?: number | undefined;
  /** Longest quick-search phrase. Default 500. */
  maxSearchLength?: number | undefined;
  /** Most different words of one quick search; later words are dropped. Default 32, which is also the most: the grid searches 32 words. */
  maxSearchWords?: number | undefined;
  /** Longest value-query text. Default 128. */
  maxValueQueryLength?: number | undefined;
  /** Most rows of one request. Default 1000. */
  maxPageSize?: number | undefined;
  /** Largest `start` a request can carry. Default: none. */
  maxOffset?: number | undefined;
  /** Most column ids of one aggregates request. Default 10000. */
  maxColumnIds?: number | undefined;
  /** Most rows `parseImportRows` reads from one import request. Default 10000. */
  maxImportRows?: number | undefined;
  /** Most operations `validateChange` reads from one change. Default 10000. */
  maxChangeOps?: number | undefined;
  /** Most body bytes `handleGridRequest` reads for a `save` route. Default 8388608 (8 MiB); a wide 10,000-row paste needs more. */
  maxChangeBytes?: number | undefined;
  /** Most group levels of one request. Default 4. */
  maxGroupLevels?: number | undefined;
  /** Longest group key of a `groupPath` entry. Default 1024. */
  maxGroupKeyLength?: number | undefined;
  /** Most aggregate columns of one grouped request. Default 32. */
  maxGroupAggregates?: number | undefined;
  /**
   * Most generated columns of one pivot answer, keys times values; keys past it are cut and count in `pivotOmitted`.
   * Default 200, which is also the most: the grid keeps 200 generated columns, so a larger value reads as 200.
   */
  maxPivotColumns?: number | undefined;
  /** Most entries of a selection's `ids` or `excludedIds`. Default 200000: the grid's 100,000 remembered rows plus 100,000 loaded ones. */
  maxSelectionIds?: number | undefined;
  /** Longest `cursor` text of a cursor request, checked before it decodes. Default 2048. */
  maxCursorBytes?: number | undefined;
};

/** The default of each query limit. */
export const DEFAULT_LIMITS = {
  maxFilterNodes: 128,
  maxFilterLeaves: 64,
  maxSorts: 64,
  maxValueLength: 1000,
  maxNumberLength: 40,
  maxListLength: 1000,
  maxTreeListValues: 5000,
  maxTreeStringBytes: 262_144,
  maxSearchLength: 500,
  maxSearchWords: 32,
  maxValueQueryLength: 128,
  maxPageSize: 1000,
  maxOffset: Number.MAX_SAFE_INTEGER,
  maxColumnIds: 10_000,
  maxImportRows: 10_000,
  maxChangeOps: 10_000,
  maxChangeBytes: 8 * 1024 * 1024,
  maxGroupLevels: 4,
  maxGroupKeyLength: 1024,
  maxGroupAggregates: 32,
  maxPivotColumns: 200,
  // The grid's remembered-row cap plus 100,000 loaded rows; `maxLoadedRows` has no hard maximum.
  maxSelectionIds: 200_000,
  maxCursorBytes: 2048,
} satisfies ResolvedQueryLimits;

/** The query limits with every default filled in. */
export type ResolvedQueryLimits = { [K in keyof QueryLimits]-?: Exclude<QueryLimits[K], undefined> };

/** Every query limit with a value, as `resolveLimits` returns them. */
export type ResolvedLimits = Readonly<ResolvedQueryLimits>;

const isLimitKey = (key: string): key is keyof QueryLimits => Object.hasOwn(DEFAULT_LIMITS, key);

/** Every query limit: a valid entry of `limits`, else the default. `maxPivotColumns` never exceeds its default. */
export function resolveLimits(limits: QueryLimits | undefined): ResolvedLimits {
  const resolved: ResolvedQueryLimits = { ...DEFAULT_LIMITS };
  if (limits) {
    for (const key of Object.keys(DEFAULT_LIMITS).filter(isLimitKey)) {
      const wanted = limits[key];
      if (typeof wanted === "number" && wanted >= 0) resolved[key] = wanted;
    }
    resolved.maxPivotColumns = Math.min(resolved.maxPivotColumns, DEFAULT_LIMITS.maxPivotColumns);
  }
  return Object.freeze(resolved);
}

/** Throws for a known entry that `resolveLimits` would swap for the default: a non-number, `NaN`, or a negative number. `Infinity` means no cap. `maxPageSize` also refuses 0. */
export function assertLimits(limits: QueryLimits | undefined): void {
  if (!limits) return;
  for (const key of Object.keys(DEFAULT_LIMITS).filter(isLimitKey)) {
    const wanted: unknown = limits[key];
    if (wanted === undefined) continue;
    if (typeof wanted !== "number" || Number.isNaN(wanted) || wanted < 0 || (key === "maxPageSize" && wanted === 0)) throw new Error(`createGridQuery: \`limits.${key}\` must be a number of 0 or more${key === "maxPageSize" ? ", and a page size above 0" : ""}`);
  }
}
