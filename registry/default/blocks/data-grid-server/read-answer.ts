import type { RowRange, ServerSpec } from "@/registry/default/blocks/data-grid/data-grid";
import type { GroupPathSegment } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import type { ServerGroupsAnswer } from "./read-groups-answer";
import { hasBlankOperand, isRecord, pruneFilterSpecs } from "@/registry/default/blocks/data-grid/data-grid-sdk-shared";
// file-local declaration, so the literal below typechecks in consumers without @types/node
declare const process: { env: { NODE_ENV?: string | undefined } };

/** Largest row count the server contract accepts; a bigger count clamps to it. */
export const MAX_ROW_COUNT = 10_000_000;

/** Why a request runs: `"load"` for a window, page, or spec; `"refresh"` for `refresh()`, a timed refresh, or a reshape; `"save"` after a save settled; `"retry"` for `retry()`. */
export type FetchReason = "load" | "refresh" | "save" | "retry";

/** `spec` as `fetchRows` gets it: without the filters a blank operand leaves waiting, which the grid ignores too. */
export function activeRequestSpec(spec: ServerSpec): ServerSpec {
  const filters = pruneFilterSpecs(spec.filters, (filter) => !hasBlankOperand(filter));
  return filters === spec.filters ? spec : { ...spec, filters };
}

/** What `fetchRows` receives in every mode. */
export type ServerRowsRequest<TCursor = never> = {
  /** The sorts, filters, filter join, and search text of this request; while grouped also `groupBy`, `aggregates`, and `pivot`. */
  spec: ServerSpec;
  /** Index of the first requested row in the result. */
  start: number;
  /** One past the last requested row; `end - start` is the limit. */
  end: number;
  /** Cursor sources: the `nextCursor` of the block or page before; `undefined` for the first one and for every other source. */
  cursor: TCursor | undefined;
  /** Why this request runs. The hook sends it to nobody: read it to bypass a cache on a refresh. */
  reason: FetchReason;
  /** Aborted when a newer request replaces this one, when a scroll-mode block leaves the rendered rows by more than `overscan` plus one block, on a spec change, and on unmount. */
  signal: AbortSignal;
  /** Only while `spec.groupBy` is not empty: the group whose children this request reads, outermost first; `[]` is the top level. */
  groupPath?: readonly GroupPathSegment[] | undefined;
  /** Only while `spec.groupBy` is not empty: `"groups"` while `groupPath` is shorter than `groupBy`, else `"rows"`. */
  childKind?: "groups" | "rows" | undefined;
  /**
   * Only for a tree (`hasChildren` and `getParentId` set, `spec.groupBy` empty): the parent whose children this request reads;
   * `null` reads the roots. Answer with the rows of that one list and its row count. The grid sends at most 1,024 characters;
   * read the id with `parseTreeParent` on your server, which enforces that bound.
   */
  tree?: { parentId: string | null } | undefined;
};

/** Pages mode adds the page address; `start` is `(page - 1) * pageSize`. */
export type ServerRowsPageRequest<TCursor = never> = ServerRowsRequest<TCursor> & {
  /** 1-based page. */
  page: number;
  pageSize: number;
};

/** What `fetchRows` resolves with in every mode. */
export type ServerRowsAnswer<TData, TCursor = never> = {
  /** At most `end - start` rows, in order from `start`; extra rows are dropped with a development warning. A repeated row id keeps its first row; the later copy leaves its slot empty in random-access scroll mode (a skeleton row), and a sequential source and pages mode drop it. Make the sort total. */
  rows: TData[];
  /** Row count of the result. Omitted keeps the last known count; `null` declares it unknown. A value that is not a non-negative integer reads as `null` (dev-warned); a count above 10,000,000 clamps to it. */
  totalRowCount?: number | null | undefined;
  /** Rows exist after this block. Default: the block came back full. Random access and pages mode ignore it when a count is known; a sequential source ends on `false` also with a count. */
  hasMore?: boolean | undefined;
  /** Cursor sources: passed back as `cursor`. `null` ends the source. */
  nextCursor?: TCursor | null | undefined;
};

/** What `fetchRows` of a grouped scroll source resolves with: groups for `childKind: "groups"`, rows for `"rows"`. */
export type ServerFetchAnswer<TData, TCursor = never> = ServerRowsAnswer<TData, TCursor> | ServerGroupsAnswer;

/** An answer after validation. */
export type ReadAnswer<TData, TCursor = never> = {
  /** The answer's rows in order; a later copy of a repeated id is `undefined`, so the other rows keep their positions. */
  rows: (TData | undefined)[];
  /** `undefined` keeps the last known count. */
  totalRowCount: number | null | undefined;
  hasMore: boolean;
  /** The `hasMore` the answer carried, if any. */
  hasMoreSent: boolean | undefined;
  nextCursor: TCursor | null | undefined;
};

/**
 * Validates an untrusted answer: `rows` must be an array and is cut to the requested size, `totalRowCount` must be a
 * non-negative safe integer (else unknown) and clamps to {@link MAX_ROW_COUNT}. Throws when the answer has no rows array.
 */
export function readAnswer<TData, TCursor = never>(
  answer: unknown,
  range: RowRange,
  warn: (kind: string, message: string) => void,
  idOf?: (row: TData, index: number) => string,
): ReadAnswer<TData, TCursor> {
  const raw = isRecord(answer) ? answer : undefined;
  const sent: unknown = raw?.["rows"];
  if (raw === undefined || !Array.isArray(sent)) throw new TypeError("fetchRows of useDataGridServerRows must resolve with { rows: TData[] }");
  const limit = range.end - range.start;
  // the rows are the app's own TData; the grid reads them only through getRowId and the columns
  let answered = sent as TData[];
  if (answered.length > limit) {
    if (process.env.NODE_ENV !== "production") warn("long", `fetchRows returned ${answered.length} rows for a request of ${limit}; only the first ${limit} are used`);
    answered = answered.slice(0, limit);
  }
  if (("total" in raw && !("totalRowCount" in raw)) || "hasNextPage" in raw) {
    if (process.env.NODE_ENV !== "production") warn("legacy", "the answer of fetchRows uses `total` or `hasNextPage`; rename them to `totalRowCount` and `hasMore`");
  }
  const count = raw["totalRowCount"];
  let totalRowCount: number | null | undefined;
  if (count === undefined) totalRowCount = undefined;
  else if (count === null) totalRowCount = null;
  else if (typeof count === "number" && Number.isSafeInteger(count) && count >= 0) {
    totalRowCount = Math.min(count, MAX_ROW_COUNT);
    if (process.env.NODE_ENV !== "production" && totalRowCount !== count) warn("count", `totalRowCount ${count} is above ${MAX_ROW_COUNT}; using ${MAX_ROW_COUNT}`);
  } else {
    totalRowCount = null;
    if (process.env.NODE_ENV !== "production") warn("count", "totalRowCount must be a non-negative integer or null; treating the count as unknown");
  }
  const full = answered.length === limit;
  const rows: (TData | undefined)[] = idOf ? firstCopies(answered, idOf, range.start, warn) : answered;
  const hasMore = raw["hasMore"];
  return {
    rows,
    totalRowCount,
    hasMore: typeof hasMore === "boolean" ? hasMore : full,
    hasMoreSent: typeof hasMore === "boolean" ? hasMore : undefined,
    // the cursor is the app's own TCursor, sent back unread
    nextCursor: raw["nextCursor"] as TCursor | null | undefined,
  };
}

/** Keeps the first row of each id and blanks the later copies, so one answer never puts the same id twice into the grid. */
function firstCopies<TData>(rows: TData[], idOf: (row: TData, index: number) => string, start: number, warn: (kind: string, message: string) => void): (TData | undefined)[] {
  const seen = new Set<string>();
  let repeated = false;
  const kept = rows.map((row, index) => {
    const id = idOf(row, start + index);
    if (seen.has(id)) {
      repeated = true;
      return undefined;
    }
    seen.add(id);
    return row;
  });
  if (process.env.NODE_ENV !== "production" && repeated) warn("duplicate", "fetchRows returned a duplicate row id; only the first row of each id is used, so make the sort total (add the row id as a last sort key)");
  return kept;
}

/** Options after the hook filled in the default `getRowId`. */
export type WithRowId<TOptions, TData> = TOptions & { getRowId: (row: TData, index: number) => string };
