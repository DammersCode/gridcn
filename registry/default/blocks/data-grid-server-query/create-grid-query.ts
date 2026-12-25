import { CHILD_COUNT, type ColumnMap, type PlanColumn, mapOf } from "./column-map";
import { QueryError } from "./errors";
import { assertLimits, type QueryLimits, type ResolvedLimits, resolveLimits } from "./limits";
import { isSubMillisecond } from "./operands";
import { assertCursorColumns, cursorAfter, cursorBytes, decodeCursor, keyTextAliases, planHash, resumePredicate } from "./cursor";
import { type Paging, type RowCountMode, parseQuery, pivotKeyTest } from "./parse-query";
import { treeKeyOperand } from "./parse-tree";
import { parseSelection, selectionBodyBytes } from "./parse-selection";
import type { AggregatesPlan, GroupsPlan, Operand, Predicate, RowsPlan, Test, TreePlan, ValuesPlan } from "./plan";
import { combine, leaf, treeWhere } from "./plan";
import { type RowScope, rowScopePredicate } from "./row-scope";
import { isWhole, serializeRow, serializeValue, significantDigits } from "./serialize-row";
import { toSafeText } from "./safe-text";
import { type SaveAnswer, type ValidatedChange, type WriteCounts, saveAnswer, scopeWrites, validateChange } from "./validate-change";
import { type ParsedImportRows, readImportRows } from "./parse-import-rows";
import { isRecord } from "./typed";
// file-local declaration, so the literal below typechecks in consumers without @types/node
declare const process: { env: { NODE_ENV?: string | undefined } };

/** Largest row count an answer carries; the grid clamps to the same bound. */
export const MAX_TOTAL_ROW_COUNT = 10_000_000;
const MAX_VALUES = 1000;
const MAX_VALUE_TEXT = 256;
const NO_CAPABILITY = "the adapter does not answer this request; with createSupabaseGridQuery, set `rpc` to the table's grid function";

/**
 * What an ORM adapter can do. The conformance suite reads it to choose expected results, and the factory refuses a request
 * that needs a missing capability with `unsupported` (or `unsupported-value`, `limit-exceeded`) before the executor runs.
 * An optional field left unset keeps the full behavior of the SQL renderers, except `pivot` and `treeFilter`, which stay off.
 */
export type AdapterCapabilities = {
  /** `"like-only"`: only LIKE leaves fold case (ASCII); case-insensitive equals, set filters, and excluded uuid ids are `unsupported`. */
  caseInsensitiveText: "native" | "ascii" | "collation" | "like-only";
  /** `false`: a `%` or `_` in a LIKE leaf, the quick search, or a value query is `unsupported-value`. */
  likeEscape: boolean;
  literalAsterisk: boolean;
  nullsLast: "native" | "emulated";
  aggregates: boolean;
  groupBy: boolean;
  localDayGrouping: boolean;
  /**
   * The adapter reads a `time` value exactly: the `keyText` of a cursor key in `selectRows`, and the group keys of
   * `selectGroups`, which `millisecondInstantKeys` cuts to the millisecond. Default `true`; `false` makes a cursor sort
   * on a `time` column, and grouping by one, `unsupported`.
   */
  exactInstantKeys?: boolean | undefined;
  /** `selectGroups` keys a `native` time column by its millisecond, so a group path keeps that whole millisecond. Default `false`: a group path compares the instant exactly. */
  millisecondInstantKeys?: boolean | undefined;
  /** A LIKE leaf can match case. Default `true`; `false` makes a case-sensitive contains, notContains, startsWith, or endsWith `unsupported`. */
  caseSensitiveLike?: boolean | undefined;
  /** LIKE matches a native enum or uuid column as text. Default `true`; `false` makes such a leaf, and a quick search over such a column, `unsupported`. */
  nativeLike?: boolean | undefined;
  /**
   * `selectValues` groups by an expression: the folded text of a column without `caseSensitive`, a `time` column, and the
   * text of a non-text column a value query matches. Default `true`; `false` makes those values requests `unsupported`.
   */
  expressionValues?: boolean | undefined;
  /** min, max, and count read a text `''` as blank. Default `true`; `false` makes them `unsupported` on text without `keepBlankText`. */
  blankTextAggregates?: boolean | undefined;
  /** The longest id list the adapter binds, a positive integer. A longer selection is `limit-exceeded`. Default: no limit. */
  maxBoundIds?: number | undefined;
  /**
   * The adapter answers `spec.pivot` through `selectPivotKeys` and the pivot cells of `selectGroups`. Default `false`: a pivot
   * is `unsupported`. A `time` pivot column is `unsupported` on every adapter, because the keys read at millisecond precision.
   */
  pivot?: boolean | undefined;
  /**
   * The adapter renders the `kept` test, a recursive walk from the matching rows up to their parents. Default `false`: a
   * `tree` request with a filter or a search is `unsupported`. Without them a tree needs `groupBy` only, which counts the children.
   */
  treeFilter?: boolean | undefined;
};

/**
 * One group row as the database returns it; `aggregates` is keyed by column id. Under `plan.pivot`, `pivotCells` holds
 * one value per key and aggregate, key-major: the cell of key `k` and aggregate `a` sits at `k * aggregates.length + a`.
 */
export type RawGroupRow = { key: unknown; count: unknown; childCount: unknown; aggregates: Record<string, unknown>; pivotCells?: readonly unknown[] | undefined };

/** The part of a query layer an ORM adapter supplies: it renders plans and runs them. */
export type QueryExecutor<TWhere, TOrder> = {
  capabilities: AdapterCapabilities;
  selectRows(plan: RowsPlan, page: { offset: number; limit: number; signal?: AbortSignal | undefined }): Promise<Record<string, unknown>[]>;
  countRows(plan: RowsPlan, signal?: AbortSignal): Promise<unknown>;
  selectValues(plan: ValuesPlan, options: { limit: number; signal?: AbortSignal | undefined }): Promise<{ value: unknown; count: unknown }[]>;
  aggregate(plan: AggregatesPlan, signal?: AbortSignal): Promise<Record<string, unknown>>;
  /** One page of the groups of `plan.level`, in key order with the empty key last; `childCount` is the row count, or the group count of the next level. */
  selectGroups(plan: GroupsPlan, page: { offset: number; limit: number; signal?: AbortSignal | undefined }): Promise<RawGroupRow[]>;
  countGroups(plan: GroupsPlan, signal?: AbortSignal): Promise<unknown>;
  /**
   * The first `limit` groups of `plan.level` in key order with the empty key last, in one query; each row's `total` is
   * the key count under the plan's scoped `where`, the group path included. `plan.aggregates` holds the values of each key. Required when `capabilities.pivot` is on.
   */
  selectPivotKeys?(plan: GroupsPlan, page: { limit: number; signal?: AbortSignal | undefined }): Promise<{ key: unknown; total: unknown }[]>;
  where(plan: { where: Predicate }): TWhere;
  orderBy(plan: RowsPlan): TOrder;
  /**
   * Turns one validated write value into the driver's value, such as a `BigInt` for int8 or a `Date` for a time. The
   * value is `null` or what `validateChange` checked: a number or digit text, a `YYYY-MM-DD` day, an ISO instant, text,
   * or a boolean. Without it the `values` of a validated change stay in those forms. It must be synchronous: a returned
   * promise becomes the written value.
   */
  nativeValue?(column: PlanColumn, value: unknown): unknown;
};

/** The options of one {@link GridQuery} call: `signal`, and `context` when the factory takes one. */
export type QueryCallOptions<TContext = never> = { signal?: AbortSignal | undefined } & ([TContext] extends [never] ? { context?: undefined } : { context: TContext });
/** The rest arguments of a query call: optional options without a context type, required options with one. */
export type GridQueryCallArgs<TContext> = [TContext] extends [never] ? [opts?: QueryCallOptions] : [opts: QueryCallOptions<TContext>];

/** The answer `useDataGridServerRows` reads. A cursor factory answers `nextCursor` and no `totalRowCount`. */
export type RowsAnswer<TRow, TCursor = never> = { rows: TRow[]; totalRowCount?: number | null | undefined; hasMore?: boolean | undefined } & ([TCursor] extends [never] ? unknown : { nextCursor?: TCursor | null | undefined });
/** The answer to a set-values request: the values of one column. `truncated` is `true` when the column holds more than the 1,000 values the answer lists. */
export type ValuesAnswer = { values: { value: string; label?: string | undefined; count?: number | undefined }[]; truncated?: true | undefined };
/**
 * One value per column id. A number column answers a JavaScript number, or a decimal string for a value that is not a safe integer and has more than 15 significant digits.
 * `min` and `max` of a text or date column answer text; `count` answers an integer.
 */
export type AggregatesAnswer = Record<string, number | string | null>;
/** The answer to a groups request: one page of the child groups of one level. */
export type GroupsAnswer = {
  /** Under `spec.pivot`, `pivotCells` holds one number or `null` per entry of `pivotColumns`; a decimal beyond 15 significant digits loses precision. */
  groups: { key: string | number | boolean | null; childCount: number; totalRowCount: number; aggregates?: AggregatesAnswer | undefined; pivotCells?: (number | null)[] | undefined }[];
  groupCount: number;
  /** The top level: the row count of the whole result. */
  totalRowCount?: number | undefined;
  /** Under `spec.pivot`: the generated columns, key-major; `valueIndex` indexes `spec.aggregates`. */
  pivotColumns?: { path: (string | number | boolean | null)[]; valueIndex: number }[] | undefined;
  /** Under `spec.pivot`: the generated columns cut past `maxPivotColumns`, plus those of a stored key without an exact test (a native enum value outside `choices`, a number over `maxNumberLength`). */
  pivotOmitted?: number | undefined;
};
/** The answer of `selection`: the count of the selected rows, and with `include` one page of their ids or rows. */
export type SelectionAnswer<TRow> = { count: number; ids?: string[] | undefined; rows?: TRow[] | undefined; hasMore?: boolean | undefined };

/** Sets an own data property, so a column id such as `__proto__` stays a plain key. */
const own = (target: object, key: string, value: unknown): void => {
  Object.defineProperty(target, key, { value, enumerable: true, writable: true, configurable: true });
};

/**
 * Runs the writes of a validated change and answers how many rows each write matched ({@link WriteCounts}). Requirements:
 * run every write in one transaction, so a throw writes none; throw when an insert fails; filter each write by its
 * `where` alone, never by `rowId`, which carries no `rowScope`; write all writes of one row id or none of them, because
 * a count of 0 for any of them refuses the whole row. A throw or a miscount answers a 500 for the whole change.
 *
 * @example
 * const applyUserWrites: ApplyChange<SQL, Session> = async (change) =>
 *   db.transaction((tx) => {
 *     if (change.moves.length > 0) throw new Error("users have no row order");
 *     for (const insert of change.inserts) tx.insert(users).values(insert.values).run();
 *     return {
 *       updates: change.updates.map((write) => tx.update(users).set(write.values).where(write.where).run().changes),
 *       deletes: change.deletes.map((write) => tx.delete(users).where(write.where).run().changes),
 *       moves: [],
 *     };
 *   });
 */
export type ApplyChange<TWhere, TContext = never> = (change: ValidatedChange<TWhere>, opts: QueryCallOptions<TContext>) => Promise<WriteCounts>;

/** The query of one table that `createGridQuery` and the adapter factories return. */
export interface GridQuery<TRow, TContext = never, TWhere = unknown, TOrder = unknown, TCursor = never> {
  /**
   * A request with `childKind: "groups"` answers a {@link GroupsAnswer}, every other request a {@link RowsAnswer}. A cursor
   * factory answers `{ rows, hasMore, nextCursor }`: a request with `cursor` resumes after that cursor's row, one without
   * reads from `start`; a cursor of another filter or order is `bad-cursor`, and a grouped or tree request `unsupported`.
   *
   * A request with `tree: { parentId }` reads one list of the tree that `parentKey` of the column map sets: the children of
   * that row, or the top-level rows for `null`. A filter or a search keeps the rows that match or hold a match below them.
   * Each row also carries `childCount`, the number of its children under the same filter, so `TRow` holds `childCount: number`.
   */
  fetchRows(input: unknown, ...opts: GridQueryCallArgs<TContext>): Promise<RowsAnswer<TRow, TCursor> | GroupsAnswer>;
  filterValues(input: unknown, ...opts: GridQueryCallArgs<TContext>): Promise<ValuesAnswer>;
  aggregates(input: unknown, ...opts: GridQueryCallArgs<TContext>): Promise<AggregatesAnswer>;
  parse(input: unknown, ...opts: GridQueryCallArgs<TContext>): RowsPlan;
  /** The filter of a plan from `parse`, with `rowScope` applied, in the ORM's own type. */
  where(plan: RowsPlan): TWhere;
  /** The order of a plan from `parse`, in the ORM's own type. */
  orderBy(plan: RowsPlan): TOrder;
  /** Applies the column map and `rowScope` to the `DataChange` of `onSave`; each `where` is in the ORM's own type. */
  validateChange(input: unknown, ...opts: GridQueryCallArgs<TContext>): ValidatedChange<TWhere>;
  /**
   * The save route of `onSave`: validates the `DataChange`, hands the writes to `apply`, and answers the refusals; a row id
   * with a write that matched no row answers one `not-found` in place of its other refusals. `apply` runs even when every
   * operation is refused. The `limit-exceeded` of the grid's 10,000-refusal bound throws before `apply` runs.
   * `maxBodyBytes` is `maxChangeBytes` (8 MiB).
   *
   * @example
   * export const POST = async (req: Request) => handleGridRequest(req, usersQuery.save(applyUserWrites), { context: await session(req) });
   */
  save(apply: ApplyChange<TWhere, TContext>): ((input: unknown, ...opts: GridQueryCallArgs<TContext>) => Promise<SaveAnswer>) & { readonly maxBodyBytes: number };
  /**
   * Counts the rows of the grid's `DataGridSelectedRows` within `rowScope`; `include` also answers one page of their ids or rows.
   * `maxBodyBytes` (40 bytes per `maxSelectionIds` entry plus three times `maxTreeStringBytes`, about 8.4 MiB) is the body cap `handleGridRequest` reads when the route passes none.
   */
  selection: ((input: unknown, ...opts: GridQueryCallArgs<TContext>) => Promise<SelectionAnswer<TRow>>) & { readonly maxBodyBytes: number };
  /** The plan of a selection with `rowScope` applied, for `where` and `orderBy`: the filter of a bulk write over the selected rows. */
  selectionPlan(input: unknown, ...opts: GridQueryCallArgs<TContext>): RowsPlan;
  /**
   * `parseImportRows` with the factory's columns, `limits`, and `rowScope`, for an import route. `rows` are keyed by field like the
   * inserts of `validateChange`, hold each value in the form the ORM writes (a `Date` for a Drizzle `timestamp` column), and carry
   * the `rowScope` values. A client value for the primary key or a scoped field, or for an alias id of either, is skipped, so the
   * database assigns the key. With `rowScope`, a call without `context` throws.
   */
  parseImportRows(input: unknown, ...opts: GridQueryCallArgs<TContext>): ParsedImportRows;
  capabilities: AdapterCapabilities;
}

/** The options of `createGridQuery`. */
export type CreateGridQueryOptions<TContext, TWhere, TOrder> = {
  columns: ColumnMap;
  executor: QueryExecutor<TWhere, TOrder>;
  /** Equalities on mapped columns that every query ANDs in. Needs `context` on every call. */
  rowScope?: RowScope<TContext> | undefined;
  /** When a rows request also counts the result. Default `"firstBlock"`. */
  rowCount?: RowCountMode | undefined;
  limits?: QueryLimits | undefined;
  /** IANA zone or fixed offset of day filters on `time` columns. Default `"UTC"`. */
  timeZone?: string | undefined;
  /** `"cursor"` pages `fetchRows` by keyset cursors and never counts; every sortable text column then needs `maxLength`. Default `"offset"`. */
  paging?: Paging | undefined;
};

function cloneValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(cloneValue);
  if (!isRecord(value) || isColumn(value)) return value;
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) out[key] = cloneValue(item);
  return out;
}

function clone<T>(value: T): T {
  // a structural deep copy has the shape of its input
  return cloneValue(value) as T;
}

function isColumn(value: object): boolean {
  return "operators" in value && "serverOnly" in value;
}

function deepFreeze<T>(value: T): T {
  // arrays freeze too, so this checks objects, not records
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    const items: readonly unknown[] = Object.values(value);
    for (const item of items) deepFreeze(item);
  }
  return value;
}

function countOf(raw: unknown): number | null {
  const n = typeof raw === "bigint" ? Number(raw) : typeof raw === "string" ? Number(raw) : raw;
  return typeof n === "number" && Number.isSafeInteger(n) && n >= 0 ? Math.min(n, MAX_TOTAL_ROW_COUNT) : null;
}

function valueText(value: unknown): string {
  if (value === null || value === undefined) return "";
  return typeof value === "string" ? value : toSafeText(value);
}

type CallScope<TContext> = { context?: TContext | undefined } | undefined;
type CallOptions<TContext> = { signal?: AbortSignal | undefined; context?: TContext | undefined };

const alive = (signal: AbortSignal | undefined): void => signal?.throwIfAborted();

/** The row scope of every call, and the plans this query made, so `where` and `orderBy` take only those. */
function createQueryScope<TContext, TWhere, TOrder>(options: CreateGridQueryOptions<TContext, TWhere, TOrder>) {
  const { columns, executor, rowScope, rowCount, limits, timeZone } = options;
  const { capabilities } = executor;
  const internal = new WeakMap<object, RowsPlan>();

  const scoped = (callOptions: CallScope<TContext>): Predicate | undefined => {
    if (!rowScope) return undefined;
    if (callOptions?.context === undefined) throw new Error("rowScope: the call has no `context`; pass `{ context }` to every call of a query that sets rowScope");
    return rowScopePredicate(columns, rowScope(callOptions.context), resolveLimits(limits).maxNumberLength);
  };
  const withScope = <P extends { where: Predicate; tree?: TreePlan | undefined }>(plan: P, callOptions: CallScope<TContext>): P => {
    const scope = scoped(callOptions);
    if (!scope) return plan;
    if (!plan.tree) return { ...plan, where: combine("and", [plan.where, scope]) };
    const tree = { ...plan.tree, scope };
    return { ...plan, tree, where: treeWhere(tree, tree.list) };
  };
  const register = (plan: RowsPlan): RowsPlan => {
    internal.set(plan, deepFreeze(clone(plan)));
    return plan;
  };
  const parse = (input: unknown, callOptions?: { context?: TContext | undefined }): RowsPlan =>
    register(deepFreeze(withScope(parseQuery(input, { columns, request: "rows", rowCount, limits, timeZone, capabilities }), callOptions)));
  const parseSelected = (input: unknown, callOptions: CallScope<TContext>) => {
    const parsed = parseSelection(input, { columns, limits, timeZone, capabilities });
    return { include: parsed.include, plan: deepFreeze(withScope(parsed.plan, callOptions)) };
  };
  const trusted = (plan: RowsPlan): RowsPlan => {
    const known = internal.get(plan);
    if (!known) throw new Error("gridcn query layer: this plan was not made by this query's `parse`; pass `where` and `orderBy` the plan that `parse` of the same query returned");
    return known;
  };
  return { scoped, withScope, register, parse, parseSelected, trusted };
}

type QueryScope<TContext> = ReturnType<typeof createQueryScope<TContext, unknown, unknown>>;

function pivotCellsOf(entry: RawGroupRow, plan: GroupsPlan, keyCount: number): (number | null)[] {
  const cells = entry.pivotCells;
  const expected = keyCount * plan.aggregates.length;
  if (!Array.isArray(cells) || cells.length !== expected) throw new Error(`gridcn query layer: the executor answered ${Array.isArray(cells) ? cells.length : "no"} pivot cells for ${expected} generated columns`);
  const out: (number | null)[] = [];
  for (let start = 0; start < cells.length; start += plan.aggregates.length) {
    for (const [offset, { column, reducer }] of plan.aggregates.entries()) {
      const value = aggregateValue(cells[start + offset], column, reducer);
      out.push(typeof value === "number" ? value : column.kind === "number" && typeof value === "string" ? Number(value) : null);
    }
  }
  return out;
}

/** The groups request of `fetchRows`: one level of groups, with their pivot cells when the plan pivots. */
function createGroupFetch<TWhere, TOrder>(executor: QueryExecutor<TWhere, TOrder>, limits: QueryLimits | undefined) {
  // The grid rejects a group key longer than 1,024 characters, so no limit above that lets one through.
  const resolvedLimits = resolveLimits(limits);
  const groupKeyCap = Math.min(resolvedLimits.maxGroupKeyLength, 1024);

  /** Phase 1 of a pivot: the kept keys in one query over the page's scoped `where`, each with the test that keeps its rows. */
  const withPivotKeys = async (plan: GroupsPlan, pivot: NonNullable<GroupsPlan["pivot"]>, signal: AbortSignal | undefined): Promise<GroupsPlan> => {
    const kept = Math.floor(resolvedLimits.maxPivotColumns / plan.aggregates.length);
    const keysPlan: GroupsPlan = { ...plan, level: pivot.column, nextLevel: undefined, direction: pivot.direction, rowRange: { start: 0, end: kept }, countRows: false, pivot: undefined };
    if (!executor.selectPivotKeys) throw new QueryError("unsupported", ["spec"], NO_CAPABILITY);
    const found = (await executor.selectPivotKeys(keysPlan, { limit: kept, signal })).slice(0, kept);
    // A stored key without an exact test drops, and the omitted count includes it.
    const keys = found.flatMap((entry) => {
      const key = groupKeyValue(entry.key, pivot.column);
      if (typeof key === "string" && key.length > groupKeyCap) throw new QueryError("limit-exceeded", ["spec", "pivot", "columnIds", 0]);
      const test = pivotKeyTest(pivot.column, key, resolvedLimits);
      return test === null ? [] : [{ key, test }];
    });
    const [first] = found;
    const total = first === undefined ? 0 : (countOf(first.total) ?? 0);
    return { ...plan, pivot: { ...pivot, keys, omitted: Math.max(0, total - keys.length) * plan.aggregates.length } };
  };

  const fetchGroups = async (plan: GroupsPlan, signal: AbortSignal | undefined): Promise<GroupsAnswer> => {
    if (!executor.capabilities.groupBy) throw new QueryError("unsupported", ["spec", "groupBy"], NO_CAPABILITY);
    if (plan.pivot && !executor.capabilities.pivot) throw new QueryError("unsupported", ["spec"], NO_CAPABILITY);
    alive(signal);
    const size = plan.rowRange.end - plan.rowRange.start;
    const topLevelRows: RowsPlan = { kind: "rows", where: plan.where, orderBy: [], rowRange: plan.rowRange, runCount: true, projection: [] };
    const page = { offset: plan.rowRange.start, limit: size, signal };
    // The keys query runs alone first, so its failure starts no count.
    const paged = plan.pivot ? await withPivotKeys(plan, plan.pivot, signal) : plan;
    alive(signal);
    // `selectGroups` runs first and synchronously, so its synchronous refusal starts no count.
    const [found, groupCount, rowCount] = await Promise.all([
      executor.selectGroups(paged, page),
      executor.countGroups(plan, signal),
      plan.countRows ? executor.countRows(topLevelRows, signal) : Promise.resolve(undefined),
    ]);
    const pivot = paged.pivot;
    const groups = found.slice(0, size).map((entry) => {
      const count = countOf(entry.count) ?? 0;
      // A stored text instant past the millisecond would answer a key that matches none of its rows.
      if (plan.level.time && typeof entry.key === "string" && isSubMillisecond(entry.key.trim())) throw new QueryError("unsupported", ["spec", "groupBy", plan.level.id], "a stored text time has finer than millisecond precision; store the column as a timestamp, or group by another column");
      const key = groupKeyValue(entry.key, plan.level);
      if (typeof key === "string" && key.length > groupKeyCap) throw new QueryError("limit-exceeded", ["spec", "groupBy", plan.level.id]);
      const group: GroupsAnswer["groups"][number] = { key, childCount: plan.nextLevel ? (countOf(entry.childCount) ?? 0) : count, totalRowCount: count };
      if (plan.aggregates.length > 0) {
        group.aggregates = {};
        for (const { column, reducer } of plan.aggregates) own(group.aggregates, column.id, aggregateValue(Object.hasOwn(entry.aggregates, column.id) ? entry.aggregates[column.id] : null, column, reducer));
      }
      if (pivot) group.pivotCells = pivotCellsOf(entry, plan, pivot.keys.length);
      return group;
    });
    const answer: GroupsAnswer = { groups, groupCount: countOf(groupCount) ?? 0 };
    if (plan.countRows) answer.totalRowCount = countOf(rowCount) ?? 0;
    if (pivot) {
      answer.pivotColumns = pivot.keys.flatMap(({ key }) => plan.aggregates.map((_, valueIndex) => ({ path: [key], valueIndex })));
      answer.pivotOmitted = pivot.omitted;
    }
    return answer;
  };
  return fetchGroups;
}

/** The number of children under the filter and the scope of `tree`, for each of `rows`. */
async function childCounts<TWhere, TOrder>(executor: QueryExecutor<TWhere, TOrder>, tree: TreePlan, rows: readonly Record<string, unknown>[], limits: ResolvedLimits, signal: AbortSignal | undefined): Promise<number[]> {
  const { key, parent } = tree;
  // The operand is one form of an id for both columns, where a decimal key can read `1` and its parent key `1.00`.
  const idOf = (raw: unknown, column: PlanColumn): Operand | null => treeKeyOperand(column, toSafeText(serializeValue(raw, column) ?? ""), limits);
  const ids = rows.map((row) => idOf(row[key.id], key));
  const values = ids.flatMap((id) => (id ? [id] : []));
  // A SQLite TEXT column can hold one decimal id in two forms, `2` and `2.0`, each a group of its own.
  const groupsPerId = parent.numeric === "decimal" ? 2 : 1;
  // Half of the bound, so the values of `rowScope` fit next to the ids, and no more groups than a page holds rows.
  const size = Math.max(1, Math.floor(Math.min((executor.capabilities.maxBoundIds ?? Infinity) / 2, limits.maxPageSize / groupsPerId, values.length)));
  const counts = new Map<string, number>();
  for (let start = 0; start < values.length; start += size) {
    alive(signal);
    const part = values.slice(start, start + size);
    const groupLimit = part.length * groupsPerId;
    const plan: GroupsPlan = { kind: "groups", where: treeWhere(tree, leaf(parent, { k: "ids", values: part, negate: false })), level: parent, direction: "asc", rowRange: { start: 0, end: groupLimit }, countRows: false, aggregates: [] };
    for (const group of await executor.selectGroups(plan, { offset: 0, limit: groupLimit, signal })) {
      const id = idOf(group.key, parent);
      if (id) counts.set(String(id.v), (counts.get(String(id.v)) ?? 0) + (countOf(group.count) ?? 0));
    }
  }
  return ids.map((id) => (id && counts.get(String(id.v))) ?? 0);
}

/** `fetchRows` by offset, which also answers groups, and by keyset cursor. */
function createRowFetch<TRow, TContext, TWhere, TOrder>(options: CreateGridQueryOptions<TContext, TWhere, TOrder>, withScope: QueryScope<TContext>["withScope"]) {
  const { columns, executor, rowCount, limits, timeZone } = options;
  const { capabilities } = executor;
  const keyTextAlias = keyTextAliases(columns);
  const resolvedLimits = resolveLimits(limits);
  // `required` refuses blank writes and promises no NOT NULL, so only the primary key drops the NULL branch.
  const nonNull = (column: PlanColumn): boolean => column.primaryKey;
  const fetchGroups = createGroupFetch(executor, limits);
  // TRow is the row shape the caller declares for the projected columns
  const toRow = (row: Record<string, unknown>, projection: readonly PlanColumn[]): TRow => serializeRow(row, projection) as TRow;

  const fetchRows = async (input: unknown, callOptions?: CallOptions<TContext>): Promise<RowsAnswer<TRow> | GroupsAnswer> => {
    const planned = deepFreeze(withScope(parseQuery(input, { columns, request: "page", rowCount, limits, timeZone, capabilities }), callOptions));
    if (planned.kind === "groups") return fetchGroups(planned, callOptions?.signal);
    const plan = planned;
    alive(callOptions?.signal);
    const size = plan.rowRange.end - plan.rowRange.start;
    const signal = callOptions?.signal;
    // `selectRows` runs first and synchronously, so its synchronous refusal starts no count.
    const selected = executor.selectRows(plan, { offset: plan.rowRange.start, limit: plan.runCount ? size : size + 1, signal });
    const readPage = async (): Promise<{ page: TRow[]; hasMore: boolean }> => {
      const rows = await selected;
      const found = rows.slice(0, size);
      const page = found.map((row) => toRow(row, plan.projection));
      const hasMore = rows.length > size;
      if (!plan.tree) return { page, hasMore };
      const counts = await childCounts(executor, plan.tree, found, resolvedLimits, signal);
      return { page: page.map((row, index) => ({ ...row, [CHILD_COUNT]: counts[index] })), hasMore };
    };
    const [{ page, hasMore }, count] = await Promise.all([readPage(), plan.runCount ? executor.countRows(plan, signal) : Promise.resolve(undefined)]);
    return plan.runCount ? { rows: page, totalRowCount: countOf(count) } : { rows: page, hasMore };
  };

  const fetchCursorPage = async (input: unknown, callOptions?: CallOptions<TContext>): Promise<RowsAnswer<TRow, string>> => {
    const parsed = parseQuery(input, { columns, request: "rows", limits, timeZone, paging: "cursor", capabilities });
    const terms = parsed.orderBy;
    const keyText = terms.flatMap(({ column }) => {
      const as = keyTextAlias.get(column);
      return as === undefined ? [] : [{ column, as }];
    });
    if (keyText.length > 0 && capabilities.exactInstantKeys === false) throw new QueryError("unsupported", ["spec", "sorts"], "the adapter cannot sort a time column exactly; sort by another column, or use an adapter with exactInstantKeys");
    if ((cursorBytes(terms.map((term) => term.column), resolvedLimits) ?? Infinity) > resolvedLimits.maxCursorBytes) throw new QueryError("limit-exceeded", ["spec", "sorts"]);
    const ctx = { terms, hash: planHash(parsed), limits: resolvedLimits, nonNull };
    const sent = isRecord(input) && Object.hasOwn(input, "cursor") ? input["cursor"] : undefined;
    const keys = sent === undefined || sent === null ? null : decodeCursor(sent, ctx);
    const scoped = withScope(parsed, callOptions);
    const plan: RowsPlan = deepFreeze({
      ...scoped,
      where: keys ? combine("and", [scoped.where, resumePredicate(terms, keys, nonNull)]) : scoped.where,
      ...(keyText.length > 0 ? { keyText } : {}),
    });
    alive(callOptions?.signal);
    const size = plan.rowRange.end - plan.rowRange.start;
    const rows = await executor.selectRows(plan, { offset: keys ? 0 : plan.rowRange.start, limit: size + 1, signal: callOptions?.signal });
    const hasMore = rows.length > size;
    const last = hasMore && size > 0 ? rows[size - 1] : undefined;
    const nextCursor = last ? cursorAfter(last, keyTextAlias, ctx) : null;
    return { rows: rows.slice(0, size).map((row) => toRow(row, plan.projection)), hasMore, nextCursor };
  };
  return { fetchRows, fetchCursorPage, toRow };
}

/** The set values, aggregates, and selection requests. */
function createLookups<TRow, TContext, TWhere, TOrder>(options: CreateGridQueryOptions<TContext, TWhere, TOrder>, scope: QueryScope<TContext>, toRow: (row: Record<string, unknown>, projection: readonly PlanColumn[]) => TRow) {
  const { columns, executor, limits, timeZone } = options;
  const { capabilities } = executor;
  const { withScope, parseSelected } = scope;
  const map = mapOf(columns);

  const filterValues = async (input: unknown, callOptions?: CallOptions<TContext>): Promise<ValuesAnswer> => {
    const plan = withScope(parseQuery(input, { columns, request: "values", limits, timeZone, capabilities }), callOptions);
    alive(callOptions?.signal);
    if (plan.column.time && !executor.capabilities.localDayGrouping && (timeZone ?? "UTC") !== "UTC") throw new QueryError("unsupported", ["columnId"], 'the adapter lists set values of a time column by UTC day only; pass timeZone: "UTC"');
    const found = await executor.selectValues(plan, { limit: MAX_VALUES + 1, signal: callOptions?.signal });
    const merged = new Map<string, number>();
    for (const entry of found) {
      const text = valueText(plan.column.time ? entry.value : serializeValue(entry.value, plan.column));
      const count = countOf(entry.count) ?? 0;
      if (text.length > MAX_VALUE_TEXT) continue;
      merged.set(text, (merged.get(text) ?? 0) + count);
    }
    const values = [...merged].map(([value, count]) => ({ value, count })).sort((a, b) => b.count - a.count || (a.value < b.value ? -1 : a.value > b.value ? 1 : 0));
    return found.length > MAX_VALUES ? { values: values.slice(0, MAX_VALUES), truncated: true } : { values };
  };

  const aggregates = async (input: unknown, callOptions?: CallOptions<TContext>): Promise<AggregatesAnswer> => {
    const plan = withScope(parseQuery(input, { columns, request: "aggregates", limits, timeZone, capabilities }), callOptions);
    if (!executor.capabilities.aggregates) throw new QueryError("unsupported", [], NO_CAPABILITY);
    if (plan.columns.length === 0) return {};
    alive(callOptions?.signal);
    const raw = await executor.aggregate(plan, callOptions?.signal);
    const out: AggregatesAnswer = {};
    for (const { column, reducer } of plan.columns) {
      const value = Object.hasOwn(raw, column.id) ? raw[column.id] : null;
      own(out, column.id, aggregateValue(value, column, reducer));
    }
    return out;
  };

  const selection = async (input: unknown, callOptions?: CallOptions<TContext>): Promise<SelectionAnswer<TRow>> => {
    const { plan, include } = parseSelected(input, callOptions);
    const signal = callOptions?.signal;
    alive(signal);
    if (!include) return { count: countOf(await executor.countRows(plan, signal)) ?? 0 };
    const key = map.tieBreaker[0];
    const projection = include === "ids" ? [key] : plan.projection;
    const size = plan.rowRange.end - plan.rowRange.start;
    const [rows, count] = await Promise.all([
      executor.selectRows({ ...plan, projection }, { offset: plan.rowRange.start, limit: size + 1, signal }),
      executor.countRows(plan, signal),
    ]);
    const page = rows.slice(0, size);
    const answer: SelectionAnswer<TRow> = { count: countOf(count) ?? 0, hasMore: rows.length > size };
    if (include === "ids") answer.ids = page.map((row) => toSafeText(serializeValue(Object.hasOwn(row, key.id) ? row[key.id] : null, key)));
    else answer.rows = page.map((row) => toRow(row, projection));
    return answer;
  };
  return { filterValues, aggregates, selection };
}

/** Throws at creation for an executor whose capabilities promise what it cannot do. */
function assertCapabilities<TWhere, TOrder>(executor: QueryExecutor<TWhere, TOrder>): void {
  // A partial executor that only serves `validateChange` carries no capabilities.
  const declared: AdapterCapabilities | undefined = executor.capabilities;
  const maxBoundIds = declared?.maxBoundIds;
  if (maxBoundIds !== undefined && !(Number.isSafeInteger(maxBoundIds) && maxBoundIds > 0)) throw new Error("createGridQuery: `capabilities.maxBoundIds` must be a positive integer");
  if (declared?.pivot && !executor.selectPivotKeys) throw new Error("createGridQuery: `capabilities.pivot` needs the executor's `selectPivotKeys`");
}

/**
 * Builds the query methods of one table over an executor. Adapters call this; consumers call the adapter's factory.
 * The methods are own arrow properties, so `usersQuery.fetchRows` passes unbound.
 */
export function createGridQuery<TRow = Record<string, unknown>, TContext = never, TWhere = unknown, TOrder = unknown, TCursor = never>(
  options: CreateGridQueryOptions<TContext, TWhere, TOrder>,
): GridQuery<TRow, TContext, TWhere, TOrder, TCursor> {
  const { columns, executor, limits } = options;
  const map = mapOf(columns);
  assertCapabilities(executor);
  assertLimits(limits);
  const cursorPaging = options.paging === "cursor";
  if (cursorPaging) assertCursorColumns(columns, resolveLimits(limits));
  if (typeof process !== "undefined" && process.env.NODE_ENV !== "production" && !map.visible.some((column) => column.searchable)) {
    console.warn("gridcn query layer: no column sets `searchable`, so quick search matches every row.");
  }
  const scope = createQueryScope(options);
  const { scoped, register, parse, parseSelected, trusted } = scope;
  const { fetchRows, fetchCursorPage, toRow } = createRowFetch<TRow, TContext, TWhere, TOrder>(options, scope.withScope);
  const { filterValues, aggregates, selection } = createLookups(options, scope, toRow);

  const validate = (input: unknown, callOptions?: { context?: TContext | undefined }): ValidatedChange<TWhere> => {
    const change = validateChange(input, { columns, limits, scope: scoped(callOptions), nativeValue: executor.nativeValue?.bind(executor) });
    const where = (predicate: Predicate) => executor.where({ where: predicate });
    return {
      ...change,
      updates: change.updates.map((update) => ({ ...update, where: where(update.where) })),
      deletes: change.deletes.map((entry) => ({ ...entry, where: where(entry.where) })),
      moves: change.moves.map(({ beforeWhere, afterWhere, ...move }) => ({
        ...move,
        where: where(move.where),
        ...(beforeWhere === undefined ? {} : { beforeWhere: where(beforeWhere) }),
        ...(afterWhere === undefined ? {} : { afterWhere: where(afterWhere) }),
      })),
    };
  };

  const query: GridQuery<TRow, TContext, TWhere, TOrder, TCursor> = {
    fetchRows: cursorPaging ? fetchCursorPage : fetchRows,
    filterValues,
    aggregates,
    parse,
    where: (plan: RowsPlan) => executor.where(trusted(plan)),
    orderBy: (plan: RowsPlan) => executor.orderBy(trusted(plan)),
    validateChange: validate,
    save: (apply: ApplyChange<TWhere, TContext>) =>
      Object.assign(
        async (input: unknown, callOptions?: CallOptions<TContext>): Promise<SaveAnswer> => {
          const change = validate(input, callOptions);
          alive(callOptions?.signal);
          // the call arrived as GridQueryCallArgs<TContext>, whose deferred conditional TS cannot match to QueryCallOptions<TContext>
          return saveAnswer(change, await apply(change, (callOptions ?? {}) as QueryCallOptions<TContext>));
        },
        { maxBodyBytes: resolveLimits(limits).maxChangeBytes },
      ),
    selection: Object.assign(selection, { maxBodyBytes: selectionBodyBytes(resolveLimits(limits)) }),
    selectionPlan: (input: unknown, callOptions?: { context?: TContext | undefined }) => register(parseSelected(input, callOptions).plan),
    parseImportRows: (input: unknown, callOptions?: { context?: TContext | undefined }) => readImportRows(input, { columns, limits }, { nativeValue: executor.nativeValue?.bind(executor), scope: scopeWrites(scoped(callOptions)) }),
    capabilities: executor.capabilities,
  };
  return query;
}

function groupKeyValue(raw: unknown, column: PlanColumn): string | number | boolean | null {
  const key = serializeValue(raw, column);
  return key === "" ? null : key;
}

const DECIMAL_TEXT = /^-?\d+(?:\.\d+)?$/;
const MAX_AGGREGATE_TEXT = 1024;

function numberAggregate(raw: unknown): number | string | null {
  const text = typeof raw === "number" ? "" : toSafeText(raw).trim();
  const n = Number(raw);
  if (text.length <= MAX_AGGREGATE_TEXT && DECIMAL_TEXT.test(text) && significantDigits(text) > 15 && !isWhole(text, n)) return text;
  return Number.isFinite(n) ? n : null;
}

function aggregateValue(raw: unknown, column: PlanColumn, reducer: string): number | string | null {
  if (raw === null || raw === undefined) return reducer === "count" ? 0 : null;
  if (reducer === "count") return countOf(raw) ?? 0;
  if (reducer === "avg" || column.numeric === "float") {
    const n = Number(raw);
    return Number.isFinite(n) ? n : null;
  }
  if (column.kind === "number") return numberAggregate(raw);
  const value = serializeValue(raw, column);
  return typeof value === "number" || typeof value === "string" ? value : null;
}

/** Throws at creation when a column declares a custom operator that has no handler, or a handler names no declared operator. */
export function assertCustomOperatorHandlers(columns: ColumnMap, handlers: Readonly<Record<string, unknown>> | undefined): void {
  const declared = new Set<string>();
  for (const column of mapOf(columns).byId.values()) for (const id of column.operators.keys()) declared.add(id);
  const given = new Map(Object.entries(handlers ?? {}));
  for (const id of declared) if (!given.has(id)) throw new Error(`customOperators: no handler for the declared operator "${id}"`);
  for (const id of given.keys()) if (!declared.has(id)) throw new Error(`customOperators: "${id}" is not declared on any column`);
}

export type { Operand, Test };
