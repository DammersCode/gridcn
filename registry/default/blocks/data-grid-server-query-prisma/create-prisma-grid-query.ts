import { type AdapterCapabilities, type ColumnMap, type GridQuery, QueryError, type QueryLimits, type RowCountMode, type RowScope } from "@/registry/default/blocks/data-grid-server-query/data-grid-server-query";
import { type AggregatesPlan, type GroupsPlan, type PlanColumn, type QueryExecutor, type RawGroupRow, createGridQuery, mapOf, serializeValue, toSafeText, isRecord } from "@/registry/default/blocks/data-grid-server-query/data-grid-server-query-sdk";
import {
  type PrismaNode,
  type PrismaOrderBy,
  type PrismaProvider,
  type PrismaWhere,
  and,
  assertBindBudget,
  boundValues,
  createPrismaRenderer,
  field,
  foldsEmptyText,
  isTextual,
  maxBoundIds,
  oneOf,
  or,
  own,
  toWhere,
  unsupported,
  writeValue,
} from "./render-prisma";
import { nullableColumnIds } from "./columns";


/** The model delegate of a generated Prisma client, such as `prisma.user`, typed by shape so the adapter imports no client. */
export type PrismaModelDelegate = { findMany: (...args: never[]) => unknown; count: (...args: never[]) => unknown; groupBy: (...args: never[]) => unknown; aggregate: (...args: never[]) => unknown };

/** The calls the adapter makes on a model delegate. */
export type PrismaModelCalls = Record<keyof PrismaModelDelegate, (args: Record<string, unknown>) => PromiseLike<unknown>>;

/** The options of `createPrismaGridQuery`. */
export type PrismaGridQueryOptions<TContext = never> = {
  /** The model delegate of the table, such as `prisma.user`. */
  model: PrismaModelDelegate;
  /** The datasource `provider` of the schema. It sets the bound-value budget (PostgreSQL 32,766, SQLite 999), LIKE escaping, and `mode`. */
  provider: PrismaProvider;
  /** The map from `definePrismaColumnMap`, whose `nullable` mirrors the schema; another map throws. */
  columns: ColumnMap;
  /** Equalities on mapped columns that every query ANDs in. Needs `context` on every call. */
  rowScope?: RowScope<TContext> | undefined;
  /** When a rows request also counts the result. Default `"firstBlock"`. */
  rowCount?: RowCountMode | undefined;
  limits?: QueryLimits | undefined;
  /** IANA zone or fixed offset of day filters on `time` columns. Default `"UTC"`. */
  timeZone?: string | undefined;
  /** `"cursor"` pages `fetchRows` by keyset cursors and never counts; every sortable text column then needs `maxLength`, and a sortable native enum throws at creation. Default `"offset"`. */
  paging?: "offset" | "cursor" | undefined;
  /** Most rows of the `groupBy` that counts a level's groups, a page's child groups, or a pivot column's keys; more is `limit-exceeded`. Default 10,000. */
  maxGroupRows?: number | undefined;
};

type Row = Record<string, unknown>;

const get = (row: unknown, key: string): unknown => (isRecord(row) && Object.hasOwn(row, key) ? row[key] : null);
const isDecimal = (value: unknown): value is { toFixed(): string } =>
  typeof value === "object" && value !== null && !(value instanceof Date) && "toFixed" in value && typeof value.toFixed === "function";

/** Trailing zeros up to `scale`, as PostgreSQL returns `numeric(p, s)`; Prisma's `Decimal` drops them. */
function padToScale(text: string, scale: number | undefined): string {
  const dot = text.indexOf(".");
  const places = dot === -1 ? 0 : text.length - dot - 1;
  if (scale === undefined || places >= scale) return text;
  return `${text}${dot === -1 ? "." : ""}${"0".repeat(scale - places)}`;
}

/** A Prisma value in the form the core reads: `Decimal` and a `bigint` number as text, a date-only `Date` as its UTC day. */
function plainValue(column: PlanColumn, value: unknown): unknown {
  if (typeof value === "bigint") return column.kind === "date" ? value : value.toString();
  // decimal.js `toFixed()` with no argument never switches to exponent notation, unlike `toString()`.
  if (isDecimal(value)) return padToScale(value.toFixed(), column.scale);
  if (value instanceof Date && column.kind === "date" && !column.time) return Number.isNaN(value.getTime()) ? null : value.toISOString().slice(0, 10);
  return value;
}

const isBlankValue = (column: PlanColumn, value: unknown): boolean => value === null || value === undefined || (value === "" && foldsEmptyText(column));
const keyId = (column: PlanColumn, value: unknown): string => {
  if (isBlankValue(column, value)) return "blank";
  return `k:${value instanceof Date ? value.toISOString() : toSafeText(plainValue(column, value))}`;
};

/** `NULLIF(col, '')` in min, max, and count has no object-API form. */
function assertAggregates(columns: AggregatesPlan["columns"]): void {
  for (const { column, reducer } of columns) {
    if (reducer !== "sum" && reducer !== "avg" && isTextual(column) && !column.keepBlankText && column.native === undefined) throw unsupported(column);
  }
}

function aggregateSelection(columns: AggregatesPlan["columns"]): Record<string, Record<string, boolean>> {
  const out: Record<string, Record<string, boolean>> = {};
  for (const { column, reducer } of columns) own((out[`_${reducer}`] ??= {}), column.field, true);
  return out;
}

/** Most group and key pairs one pivot page reads. */
const MAX_PIVOT_PAIRS = 40_000;

/** The key the core answers for a stored pivot value, so a cell finds its generated column. */
function pivotKey(column: PlanColumn, value: unknown): unknown {
  const key = serializeValue(plainValue(column, value), column);
  return key === "" || key === undefined ? null : key;
}

function aggregateValues(found: unknown, columns: AggregatesPlan["columns"]): Row {
  const out: Row = {};
  for (const { column, reducer } of columns) own(out, column.id, plainValue(column, get(get(found, `_${reducer}`), column.field)));
  return out;
}

const where =(node: PrismaNode): PrismaWhere => toWhere(node);

function select(fields: readonly PlanColumn[]): Row {
  const out: Row = {};
  for (const column of fields) own(out, column.field, true);
  return out;
}

function fromRow(row: unknown, projection: readonly PlanColumn[]): Row {
  const out: Row = {};
  for (const column of projection) own(out, column.id, plainValue(column, get(row, column.field)));
  return out;
}

function prismaCapabilities(provider: PrismaProvider): AdapterCapabilities {
  const pg = provider === "postgresql";
  return {
    // SQLite: LIKE folds ASCII case and has no ESCAPE clause, `=` never folds, and `mode` is an unknown argument.
    caseInsensitiveText: pg ? "native" : "like-only",
    ...(pg ? {} : { caseSensitiveLike: false }),
    likeEscape: pg,
    literalAsterisk: true,
    nullsLast: pg ? "native" : "emulated",
    aggregates: true,
    groupBy: true,
    localDayGrouping: false,
    // Prisma reads a PostgreSQL DateTime in milliseconds, so a microsecond key would not compare back equal.
    exactInstantKeys: !pg,
    // Prisma's enum and `@db.Uuid` filters have no `contains`, `startsWith`, or `endsWith`.
    nativeLike: false,
    // `groupBy` takes fields only, and the object API has no `NULLIF(col, '')`.
    expressionValues: false,
    blankTextAggregates: false,
    pivot: true,
    maxBoundIds: maxBoundIds(provider),
  };
}

/** The checked calls on the model delegate, and the renderer, shared by every read. */
function createPrismaEnv(options: Pick<PrismaGridQueryOptions, "model" | "provider" | "columns" | "maxGroupRows">) {
  const { model, provider, columns } = options;
  const maxGroupRows = options.maxGroupRows ?? 10_000;
  const renderer = createPrismaRenderer(provider, nullableColumnIds(columns));
  const pg = provider === "postgresql";

  // a generated delegate types each argument by its model, which no shared Row assigns to
  const calls = model as PrismaModelCalls;
  const run = async (method: keyof PrismaModelDelegate, args: Row): Promise<unknown> => {
    for (const key of Object.keys(args)) boundValues(args[key]);
    assertBindBudget(args["where"], provider);
    return calls[method](args);
  };
  const many = async (method: "findMany" | "groupBy", args: Row): Promise<unknown[]> => {
    const found: unknown = await run(method, args);
    if (!Array.isArray(found)) throw new TypeError(`createPrismaGridQuery: \`${method}\` answered a value that is not an array, so the page has no rows. Pass the Prisma model delegate, such as \`prisma.order\`.`);
    const rows: unknown[] = found;
    return rows;
  };
  const tooMany = (rows: readonly unknown[]): void => {
    if (rows.length > maxGroupRows) throw new QueryError("limit-exceeded", ["spec", "groupBy"]);
  };
  /** The aggregates of a `groupBy` with many rows: Prisma's SQLite adapter types each column by its first row, so a sum of 12.5 after a sum of 3 reads 12. */
  const assertGroupAggregates = (aggregates: GroupsPlan["aggregates"]): void => {
    assertAggregates(aggregates);
    const typedByFirstRow = pg ? undefined : aggregates.find(({ column, reducer }) => column.numeric === "decimal" && reducer !== "avg" && reducer !== "count");
    if (typedByFirstRow) throw unsupported(typedByFirstRow.column);
  };
  return { provider, columns, maxGroupRows, renderer, pg, run, many, tooMany, assertGroupAggregates };
}

type PrismaEnv = ReturnType<typeof createPrismaEnv>;

/**
 * The cells of a pivot page by group key id. A non-blank group and key pair is one `groupBy` bucket; the blank group and
 * the blank key read their own calls, whose `where` folds `''` and NULL, so the database reduces every cell.
 */
function createPivotCells({ renderer, run, many }: PrismaEnv) {
  return async (plan: GroupsPlan, pivot: NonNullable<GroupsPlan["pivot"]>, keys: readonly unknown[], blankOnPage: boolean): Promise<(id: string) => unknown[]> => {
    const { level, aggregates } = plan;
    const { column } = pivot;
    // The page's group count is known only after its query, so the core's counts have started; they finish unread.
    if ((keys.length + (blankOnPage ? 1 : 0)) * pivot.keys.length > MAX_PIVOT_PAIRS) throw new QueryError("limit-exceeded", ["spec", "pivot"]);
    const width = pivot.keys.length * aggregates.length;
    const keyAt = new Map<unknown, number>(pivot.keys.map(({ key }, index) => [key, index]));
    const blankKey = keyAt.get(null);
    const keyTests = or(pivot.keys.filter(({ key }) => key !== null).map(({ test }) => renderer.node(test)));
    const blankEntry = blankKey === undefined ? undefined : pivot.keys[blankKey];
    const blankKeyTest = blankEntry === undefined ? false : renderer.node(blankEntry.test);
    const base = renderer.node(plan.where);
    const pageKeys = keys.length > 0 ? oneOf(level, keys) : false;
    const blankLevel = blankOnPage ? renderer.blank(level, false, false, foldsEmptyText(level)) : false;
    const selection = aggregateSelection(aggregates);
    const cells = new Map<string, unknown[]>();
    const put = (groupId: string, index: number | undefined, found: unknown): void => {
      // Every bucket passed a kept key's exact test, so a miss is a key form drift that would drop the cell silently.
      if (index === undefined) throw new Error("gridcn query layer: a Prisma pivot bucket matched no kept key; report this as a gridcn bug");
      const row = cells.get(groupId) ?? new Array<unknown>(width).fill(null);
      cells.set(groupId, row);
      aggregates.forEach(({ column: value, reducer }, a) => {
        row[index * aggregates.length + a] = plainValue(value, get(get(found, `_${reducer}`), value.field));
      });
    };
    const buckets = async (by: readonly PlanColumn[], groups: PrismaNode, tests: PrismaNode, at: (bucket: unknown) => [string, number | undefined]): Promise<void> => {
      if (groups === false || tests === false) return;
      const found = await many("groupBy", { by: by.map((entry) => entry.field), where: where(and([base, groups, tests])), ...selection });
      for (const bucket of found) put(...at(bucket), bucket);
    };
    const bothBlank = async (): Promise<void> => {
      if (blankLevel === false || blankKeyTest === false) return;
      put("blank", blankKey, await run("aggregate", { where: where(and([base, blankLevel, blankKeyTest])), ...selection }));
    };
    await Promise.all([
      buckets([level, column], pageKeys, keyTests, (bucket) => [keyId(level, get(bucket, level.field)), keyAt.get(pivotKey(column, get(bucket, column.field)))]),
      buckets([column], blankLevel, keyTests, (bucket) => ["blank", keyAt.get(pivotKey(column, get(bucket, column.field)))]),
      buckets([level], pageKeys, blankKeyTest, (bucket) => [keyId(level, get(bucket, level.field)), blankKey]),
      bothBlank(),
    ]);
    return (id) => cells.get(id) ?? new Array<unknown>(width).fill(null);
  };
}

/** One page of groups, with the blank group, the pivot cells, and the child group counts. */
function createGroupPage(env: PrismaEnv) {
  const { renderer, maxGroupRows, run, many, tooMany, assertGroupAggregates } = env;
  const selectPivotCells = createPivotCells(env);
  const pairWhere = (plan: GroupsPlan, keys: readonly unknown[], withBlank: boolean): PrismaWhere => {
    const { level } = plan;
    const blankLevel = withBlank ? renderer.blank(level, false, false, foldsEmptyText(level)) : false;
    return where(and([renderer.node(plan.where), or([keys.length > 0 ? oneOf(level, keys) : false, blankLevel])]));
  };
  return async (plan: GroupsPlan, page: { offset: number; limit: number }): Promise<RawGroupRow[]> => {
    assertGroupAggregates(plan.aggregates);
    const { level } = plan;
    const base = renderer.node(plan.where);
    const emptyIsBlank = foldsEmptyText(level);
    const blankLevel = renderer.blank(level, false, false, emptyIsBlank);
    const keyed = where(and([base, renderer.blank(level, true, false, emptyIsBlank)]));
    const selection = aggregateSelection(plan.aggregates);
    own((selection["_count"] ??= {}), "_all", true);
    const order = [own({}, level.field, plan.direction)];
    const found = await many("groupBy", { by: [level.field], where: keyed, ...selection, orderBy: order, skip: page.offset, take: page.limit });
    const groupRow = (group: unknown, key: unknown): RawGroupRow => ({
      key: plainValue(level, key),
      count: get(get(group, "_count"), "_all"),
      childCount: null,
      aggregates: aggregateValues(group, plan.aggregates),
    });
    const keys = found.map((group) => get(group, level.field));
    const rows = found.map((group, index) => groupRow(group, keys[index]));
    // The blank group sorts last in both directions: it is on this page when the non-blank groups end inside it.
    const endsHere = async () => found.length > 0 || page.offset === 0 || (await many("groupBy", { by: [level.field], where: keyed, orderBy: order, skip: page.offset - 1, take: 1 })).length > 0;
    let blankOnPage = false;
    if (blankLevel !== false && found.length < page.limit && (await endsHere())) {
      const blank = await run("aggregate", { where: where(and([base, blankLevel])), ...selection });
      blankOnPage = Number(get(get(blank, "_count"), "_all")) > 0;
      if (blankOnPage) rows.push(groupRow(blank, null));
    }
    const groupKeys = [...keys, ...(blankOnPage ? [null] : [])];
    const cellsOf = plan.pivot && rows.length > 0 ? await selectPivotCells(plan, plan.pivot, keys, blankOnPage) : undefined;
    const withCells = cellsOf ? rows.map((row, index) => ({ ...row, pivotCells: cellsOf(keyId(level, groupKeys[index])) })) : rows;
    const next = plan.nextLevel;
    if (!next || rows.length === 0) return withCells;
    // `_count` is COUNT(col), not a distinct count, so the child groups come from a second groupBy over this page's keys.
    const pairs = await many("groupBy", {
      by: [level.field, next.field],
      where: pairWhere(plan, keys, blankOnPage),
      orderBy: [own({}, level.field, "asc"), own({}, next.field, "asc")],
      take: maxGroupRows + 1,
    });
    tooMany(pairs);
    // A set per level key: the `''` and NULL rows of either level fold into one group.
    const children = new Map<string, Set<string>>();
    for (const pair of pairs) {
      const id = keyId(level, get(pair, level.field));
      const set = children.get(id) ?? new Set<string>();
      set.add(keyId(next, get(pair, next.field)));
      children.set(id, set);
    }
    return withCells.map((row, index) => ({ ...row, childCount: children.get(keyId(level, groupKeys[index]))?.size ?? 0 }));
  };
}

/** The executor's row, value, and aggregate reads. */
function createRowReads({ provider, columns, renderer, run, many }: PrismaEnv): Pick<QueryExecutor<PrismaWhere, PrismaOrderBy>, "where" | "orderBy" | "selectRows" | "countRows" | "selectValues" | "aggregate"> {
  return {
    where: (plan) => {
      const rendered = where(renderer.node(plan.where));
      // A write's `data` binds one value per written field, at most one per mapped column, next to the take and skip reserve.
      assertBindBudget(rendered, provider, 2 + mapOf(columns).byId.size);
      return rendered;
    },
    orderBy: (plan) => renderer.orderBy(plan.orderBy),
    selectRows: async (plan, page) => {
      const keyText = plan.keyText ?? [];
      const fields = select([...plan.projection, ...keyText.map(({ column }) => column)]);
      const rows = await many("findMany", { where: where(renderer.node(plan.where)), orderBy: renderer.orderBy(plan.orderBy), skip: page.offset, take: page.limit, select: fields });
      return rows.map((row) => {
        const out = fromRow(row, plan.projection);
        // Only SQLite asks for `keyText`: the stored text or integer is the exact key, a `DateTime` a millisecond `Date`.
        for (const { column, as } of keyText) {
          const raw = get(row, column.field);
          own(out, as, raw instanceof Date ? raw.toISOString() : raw);
        }
        return out;
      });
    },
    countRows: async (plan) => run("count", { where: where(renderer.node(plan.where)) }),
    selectValues: async (plan, { limit }) => {
      const { column } = plan;
      if (column.time || (isTextual(column) && !column.caseSensitive) || (!isTextual(column) && plan.query !== "")) throw unsupported(column);
      const base = renderer.node(plan.where);
      const matched = plan.query === "" ? base : and([base, field(column, renderer.textFilter(column, "contains", plan.query, false))]);
      const emptyIsBlank = foldsEmptyText(column);
      const groups = await many("groupBy", {
        by: [column.field],
        where: where(and([matched, renderer.blank(column, true, false, emptyIsBlank)])),
        _count: own({}, column.field, true),
        orderBy: [{ _count: own({}, column.field, "desc") }, own({}, column.field, "asc")],
        take: limit,
      });
      const found = groups.map((group) => ({ value: plainValue(column, get(group, column.field)), count: get(get(group, "_count"), column.field) }));
      const blank = renderer.blank(column, false, false, emptyIsBlank);
      // A value query never matches a blank value.
      if (plan.query === "" && blank !== false) {
        const count = await run("count", { where: where(and([base, blank])) });
        if (Number(count) > 0) found.push({ value: null, count });
      }
      return found;
    },
    aggregate: async (plan) => {
      assertAggregates(plan.columns);
      return aggregateValues(await run("aggregate", { where: where(renderer.node(plan.where)), ...aggregateSelection(plan.columns) }), plan.columns);
    },
  };
}

/** The executor's group reads: a page of groups, the pivot keys, and the group count. */
function createGroupReads(env: PrismaEnv): Pick<QueryExecutor<PrismaWhere, PrismaOrderBy>, "selectGroups" | "selectPivotKeys" | "countGroups"> {
  const { renderer, pg, maxGroupRows, many, tooMany, assertGroupAggregates } = env;
  return {
    selectGroups: createGroupPage(env),
    selectPivotKeys: async (plan, { limit }) => {
      assertGroupAggregates(plan.aggregates);
      const { level } = plan;
      if (pg && level.native === "enum") throw unsupported(level);
      // Two rows past the bound, because `''` and NULL fold into one key.
      const found = await many("groupBy", { by: [level.field], where: where(renderer.node(plan.where)), orderBy: [own({}, level.field, plan.direction)], take: maxGroupRows + 2 });
      const keys = found.map((group) => get(group, level.field)).filter((key) => !isBlankValue(level, key));
      const total = keys.length + (keys.length < found.length ? 1 : 0);
      if (total > maxGroupRows) throw new QueryError("limit-exceeded", ["spec", "pivot"]);
      return [...keys, ...(keys.length < found.length ? [null] : [])].slice(0, limit).map((key) => ({ key: plainValue(level, key), total }));
    },
    countGroups: async (plan) => {
      const { level } = plan;
      const groups = await many("groupBy", { by: [level.field], where: where(renderer.node(plan.where)), orderBy: [own({}, level.field, "asc")], take: maxGroupRows + 1 });
      tooMany(groups);
      // NULL and `''` are one group, as the SQL renderers' NULLIF folds them.
      const blank = groups.some((group) => isBlankValue(level, get(group, level.field)));
      return groups.filter((group) => !isBlankValue(level, get(group, level.field))).length + (blank ? 1 : 0);
    },
  };
}

/**
 * Reads and counts rows with a Prisma 7 model delegate, from the column map and a request body. It renders Prisma's object
 * API only and imports no client: pass `prisma.user` and the schema's `provider`.
 *
 * - Prisma has no runtime data model, so the map is written by hand with {@link definePrismaColumnMap}, typed by the
 *   generated model: `nullable` decides the NULL branches and `nulls: "last"`, which Prisma refuses on a field without `?`.
 * - Every statement counts its bound values and answers `limit-exceeded` past the provider budget (PostgreSQL 32,766,
 *   SQLite 999), because Prisma splits a plain `in` beyond it and merges wrong rows. On SQLite a selection of about 990
 *   ids or excluded ids, and a page of about 990 groups that have a next level, is `limit-exceeded`. `where` also reserves one value per mapped column for the `data` of a write.
 * - Its `capabilities` refuse, before any call, what the object API has no exact form for (`unsupported`): on SQLite
 *   case-insensitive `equals` and set filters, case-sensitive LIKE leaves, and excluded ids on a uuid key; on PostgreSQL
 *   cursor sorts on and grouping by `time` columns; LIKE leaves on a native enum or uuid; set values of `time` columns and
 *   of text without `caseSensitive`, and a value query on a non-text column; min, max, and count of text without
 *   `keepBlankText`. A custom operator throws at creation, and so does a sortable native enum with `paging: "cursor"`.
 * - On SQLite a `%` or `_` in a LIKE leaf is `unsupported-value`: SQLite LIKE has no ESCAPE clause there. On an `epoch-s`
 *   column a comparison or range rounds a fraction of a second to the exact whole second; any other instant with a
 *   fraction, such as an `equals` value or a written value, is `unsupported-value`.
 * - Group child counts and group counts read one extra `groupBy` of at most `maxGroupRows` rows. On SQLite a group or pivot
 *   `sum`, `min`, or `max` of a decimal column is `unsupported`: the driver types an aggregate column by its first row.
 * - A `tree` request answers lists, sorts, pages, and child counts. With a filter or a search it is `unsupported`: the object
 *   API has no recursive query.
 * - A pivot (`spec.pivot`) reads its keys in one `groupBy` and its cells in up to four calls, so the database reduces
 *   every cell. A pivot column with more than `maxGroupRows` keys, or a page whose groups times its kept keys exceed
 *   40,000, is `limit-exceeded`. On PostgreSQL a native enum pivot column is `unsupported`: Prisma orders it by declaration,
 *   the SQL renderers as text.
 *
 * @example
 * import { Prisma, PrismaClient, type User } from "@/generated/prisma/client";
 *
 * const columns = definePrismaColumnMap<User>()(Prisma.UserScalarFieldEnum, {
 *   id: { type: "number", numeric: "int4", primaryKey: true },
 *   name: { type: "text", searchable: true, nullable: true },
 *   tenantId: { type: "number", numeric: "int4", serverOnly: true },
 * });
 * export const usersQuery = createPrismaGridQuery<User, Session>({ model: prisma.user, provider: "postgresql", columns, rowScope: (s) => ({ tenantId: s.tenantId }) });
 */
export function createPrismaGridQuery<TRow = Record<string, unknown>, TContext = never>(options: PrismaGridQueryOptions<TContext> & { paging: "cursor" }): GridQuery<TRow, TContext, PrismaWhere, PrismaOrderBy, string>;
export function createPrismaGridQuery<TRow = Record<string, unknown>, TContext = never>(options: PrismaGridQueryOptions<TContext> & { paging?: "offset" | undefined }): GridQuery<TRow, TContext, PrismaWhere, PrismaOrderBy>;
/** A `paging` known only at run time can page by cursor, so the answer's cursor is typed. */
export function createPrismaGridQuery<TRow = Record<string, unknown>, TContext = never>(options: PrismaGridQueryOptions<TContext>): GridQuery<TRow, TContext, PrismaWhere, PrismaOrderBy, string>;
export function createPrismaGridQuery<TRow, TContext>(options: PrismaGridQueryOptions<TContext>): GridQuery<TRow, TContext, PrismaWhere, PrismaOrderBy, string> {
  const { model, provider, columns } = options;
  if (provider !== "postgresql" && provider !== "sqlite") throw new Error('createPrismaGridQuery: `provider` must be "postgresql" or "sqlite"');
  const { maxGroupRows } = options;
  if (maxGroupRows !== undefined && !(Number.isSafeInteger(maxGroupRows) && maxGroupRows > 0)) throw new Error("createPrismaGridQuery: `maxGroupRows` must be a positive integer");
  for (const column of mapOf(columns).byId.values()) {
    if (column.operators.size > 0) throw new Error(`createPrismaGridQuery: column "${column.id}" declares a custom operator, which the Prisma adapter does not render. Remove it from the column, or use Drizzle or Kysely`);
    if (options.paging === "cursor" && column.native === "enum" && column.sortable) {
      throw new Error(`createPrismaGridQuery: column "${column.id}" is a native enum, and a Prisma enum filter has no gt or lt to resume a cursor after it; set \`sortable: false\``);
    }
  }
  const env = createPrismaEnv({ model, provider, columns, maxGroupRows: options.maxGroupRows });

  return createGridQuery<TRow, TContext, PrismaWhere, PrismaOrderBy, string>({
    columns,
    rowScope: options.rowScope,
    rowCount: options.rowCount,
    limits: options.limits,
    timeZone: options.timeZone,
    paging: options.paging,
    executor: { capabilities: prismaCapabilities(provider), nativeValue: writeValue, ...createRowReads(env), ...createGroupReads(env) },
  });
}
