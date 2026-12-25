import { type ColumnMap, type PlanColumn, isBuiltInOperatorId, isTextual, mapOf } from "./column-map";
import type { AdapterCapabilities } from "./create-grid-query";
import { ORDERING, TEXT_ONLY } from "./describe-filter-operators";
import { QueryError } from "./errors";
import { isRecord } from "./typed";
import { type QueryLimits, type ResolvedLimits, resolveLimits } from "./limits";
import {
  type Decimal,
  INT_RANGE,
  assertTimeZone,
  ceilDecimal,
  decimalToFloat,
  decimalToString,
  exceedsDigits,
  floorDecimal,
  holdsInstant,
  isInteger,
  isIntType,
  isSubMillisecond,
  nextDay,
  parseBoolean,
  parseDate,
  parseDecimal,
  parseInstant,
  parseUuid,
  startOfLocalDay,
} from "./operands";
import { type AggregatesPlan, FALSE, type GroupsPlan, type Operand, type OrderTerm, type PlanOf, type Predicate, type QueryRequestKind, type RowsPlan, TRUE, type Test, type ValuesPlan, combine, leaf, negate, treeWhere } from "./plan";
import { parseTree } from "./parse-tree";

/** How often a rows request also counts the result: the first scroll block (default), every request, or never. The default counts every request of a page or a tree. */
export type RowCountMode = "firstBlock" | "always" | "none";

/** The options of `parseQuery`. */
export type ParseQueryOptions<R extends QueryRequestKind> = {
  columns: ColumnMap;
  request: R;
  rowCount?: RowCountMode | undefined;
  limits?: QueryLimits | undefined;
  /** IANA zone or fixed offset of day filters on `time` columns. Default `"UTC"`. */
  timeZone?: string | undefined;
  /** `"cursor"`: a rows request never counts, a grouped one is `unsupported`, and `start` beside a `cursor` is no offset. Default `"offset"`. */
  paging?: Paging | undefined;
  /** The executor's capabilities: a test the adapter cannot run is refused here. Default: every test runs, and a pivot and the filter of a tree are refused. */
  capabilities?: AdapterCapabilities | undefined;
};

/** How `fetchRows` pages: by `start` offsets, or by keyset cursors. */
export type Paging = "offset" | "cursor";

/** The deepest group nesting the client keeps. */
export const MAX_FILTER_DEPTH = 2;

type Budget = { nodes: number; leaves: number; listValues: number; bytes: number };
type Ctx = { map: ReturnType<typeof mapOf>; limits: ResolvedLimits; timeZone: string; budget: Budget; paging: Paging; capabilities?: AdapterCapabilities | undefined };
/** The part of the context a group key test reads, so a pivot key test needs no column map. */
type KeyCtx = Pick<Ctx, "limits" | "budget" | "capabilities">;
type Path = readonly (string | number)[];
type Raw = Record<string, unknown>;

const encoder = new TextEncoder();

function charge(ctx: KeyCtx, text: string, path: Path, max = ctx.limits.maxValueLength): void {
  if (text.length > max) throw new QueryError("invalid-value", path);
  ctx.budget.bytes += encoder.encode(text).length;
  if (ctx.budget.bytes > ctx.limits.maxTreeStringBytes) throw new QueryError("limit-exceeded", path);
}

/** Refuses a text test the executor cannot run; `like` is a contains, startsWith, or endsWith test. */
function assertTextTest(column: PlanColumn, like: boolean, caseSensitive: boolean, text: string, ctx: Ctx, path: Path, valuePath: Path): void {
  const caps = ctx.capabilities;
  if (!caps) return;
  if (like && column.native !== undefined && caps.nativeLike === false) throw new QueryError("unsupported", path, "the adapter cannot run LIKE on a native column; use another operator, or answer the request in your own handler");
  if (like ? caseSensitive && caps.caseSensitiveLike === false : !caseSensitive && caps.caseInsensitiveText === "like-only") throw new QueryError("unsupported", path, "the adapter cannot match this case rule; change the operator or its case option, or answer the request in your own handler");
  if (like && !caps.likeEscape && /[%_]/.test(text)) throw new QueryError("unsupported-value", valuePath);
}

const foldsBlankAggregate = (column: PlanColumn, reducer: string, ctx: Ctx): boolean =>
  ctx.capabilities?.blankTextAggregates === false && reducer !== "sum" && reducer !== "avg" && isTextual(column) && !column.keepBlankText && column.native === undefined;

/**
 * Turns an untrusted request into a bounded, typed plan, or throws {@link QueryError}. `request` selects the shape:
 * `rows` reads `{ spec, start, end, page?, pageSize? }`, `values` reads `{ columnId, query, filters, filterJoin?, searchText?, searchByWord? }`,
 * `aggregates` reads `{ spec, columnIds? }`. The plan holds no `rowScope`; the factory adds it.
 */
export function parseQuery<R extends QueryRequestKind>(input: unknown, options: ParseQueryOptions<R>): PlanOf<R> {
  const timeZone = options.timeZone ?? "UTC";
  assertTimeZone(timeZone);
  const ctx: Ctx = { map: mapOf(options.columns), limits: resolveLimits(options.limits), timeZone, budget: { nodes: 0, leaves: 0, listValues: 0, bytes: 0 }, paging: options.paging ?? "offset", capabilities: options.capabilities };
  if (!isRecord(input)) throw new QueryError("invalid-request", []);
  let plan: RowsPlan | GroupsPlan | ValuesPlan | AggregatesPlan;
  if (options.request === "rows" || options.request === "page") plan = parseRows(input, ctx, options.rowCount ?? "firstBlock", options.request === "page");
  else if (options.request === "values") plan = parseValues(input, ctx);
  else plan = parseAggregates(input, ctx);
  // each branch builds the plan of its request kind; TS cannot narrow R from `options.request`
  return plan as PlanOf<R>;
}

function specOf(input: Raw): Raw {
  const spec = input["spec"];
  if (spec === undefined || spec === null) return {};
  if (!isRecord(spec)) throw new QueryError("invalid-request", ["spec"]);
  return spec;
}

/** The pivot column of `spec.pivot`, or `null` when the spec holds none; `groupingOf` reads the request's group levels. */
function parsePivot(spec: Raw, groupingOf: () => GroupRequest | null, ctx: Ctx): PlanColumn | null {
  const pivot = spec["pivot"];
  const ids = isRecord(pivot) ? pivot["columnIds"] : undefined;
  const empty = isAbsent(pivot) || (Array.isArray(pivot) && pivot.length === 0) || (isRecord(pivot) && Object.keys(pivot).length === 0) || (Array.isArray(ids) && ids.length === 0);
  if (empty) return null;
  if (ctx.capabilities?.pivot !== true || !Array.isArray(ids)) throw new QueryError("unsupported", ["spec"], "this adapter does not answer a pivot, or the pivot has no columnIds list; remove the pivot, or use an adapter with capabilities.pivot");
  if (ids.length > 1) throw new QueryError("unsupported", ["spec", "pivot", "columnIds"], "pivot on one column; send one id in columnIds");
  const path = ["spec", "pivot", "columnIds", 0] as const;
  const id: unknown = ids[0];
  const column = typeof id === "string" ? ctx.map.byId.get(id) : undefined;
  if (!column || column.serverOnly || !column.sortable) throw new QueryError("unknown-column", path);
  // Phase 1 reads a stored instant at millisecond precision, so a finer stored instant matches no key.
  if (column.keepBlankText || column.time) throw new QueryError("unsupported", path, "a pivot cannot use a time or keepBlankText column; pivot on another column");
  const grouping = groupingOf();
  if (!grouping) throw new QueryError("invalid-request", ["spec", "groupBy"]);
  if (grouping.childKind === "rows") throw new QueryError("unsupported", ["childKind"], "a pivot answers groups; request childKind groups");
  if (grouping.levels.includes(column)) throw new QueryError("invalid-request", path);
  if (grouping.aggregates.length === 0) throw new QueryError("invalid-request", ["spec", "aggregates"]);
  if (grouping.aggregates.length > ctx.limits.maxPivotColumns) throw new QueryError("limit-exceeded", ["spec", "aggregates"]);
  grouping.aggregates.forEach(({ column: value, reducer }, index) => {
    if (value.kind !== "number" && reducer !== "count") throw new QueryError("unsupported", ["spec", "aggregates", index], "a pivot sums number columns only; use the count reducer on other columns");
  });
  return column;
}

/**
 * The test that keeps the rows of one stored pivot key, or `null` when the key has no exact test: a native enum value
 * outside `choices`, or a number the limits or the column type cannot hold.
 */
export function pivotKeyTest(column: PlanColumn, key: unknown, limits: ResolvedLimits): Predicate | null {
  const ctx: KeyCtx = { limits, budget: { nodes: 0, leaves: 0, listValues: 0, bytes: 0 } };
  try {
    const test = groupEquality(column, key, ["spec", "pivot", "columnIds", 0], ctx);
    return test === FALSE ? null : test;
  } catch (error) {
    if (error instanceof QueryError && error.code === "invalid-value") return null;
    throw error;
  }
}

/** `next` is the level a `groups` request reads; a `rows` request has none. */
type GroupRequest = { levels: PlanColumn[]; path: Predicate[]; childKind: "groups" | "rows"; next: PlanColumn | undefined; aggregates: GroupsPlan["aggregates"] };

const isAbsent = (value: unknown): boolean => value === undefined || value === null;

function parseGroupRequest(input: Raw, spec: Raw, ctx: Ctx): GroupRequest | null {
  const by = spec["groupBy"];
  const rawPath = input["groupPath"];
  if (isAbsent(by) || (Array.isArray(by) && by.length === 0)) {
    if (Array.isArray(rawPath) ? rawPath.length > 0 : !isAbsent(rawPath)) throw new QueryError("invalid-request", ["groupPath"]);
    if (!isAbsent(input["childKind"])) throw new QueryError("invalid-request", ["childKind"]);
    return null;
  }
  if (!Array.isArray(by)) throw new QueryError("invalid-request", ["spec", "groupBy"]);
  if (by.length > ctx.limits.maxGroupLevels) throw new QueryError("limit-exceeded", ["spec", "groupBy"]);
  const levels: PlanColumn[] = [];
  by.forEach((id: unknown, index) => {
    const path = ["spec", "groupBy", index] as const;
    const column = typeof id === "string" ? ctx.map.byId.get(id) : undefined;
    if (!column || column.serverOnly || !column.sortable) throw new QueryError("unknown-column", path);
    if (levels.includes(column)) throw new QueryError("invalid-request", path);
    if (column.keepBlankText || (column.time && ctx.capabilities?.exactInstantKeys === false)) throw new QueryError("unsupported", path, "the adapter cannot group by this column exactly; group by another column, or answer the request in your own handler");
    levels.push(column);
  });
  const segments: unknown = isAbsent(rawPath) ? [] : rawPath;
  if (!Array.isArray(segments) || segments.length > levels.length) throw new QueryError("invalid-request", ["groupPath"]);
  const path = segments.map((segment: unknown, index) => {
    const at = ["groupPath", index] as const;
    const level = levels[index];
    if (!isRecord(segment) || level === undefined || segment["columnId"] !== level.id) throw new QueryError("invalid-request", [...at, "columnId"]);
    return groupEquality(level, segment["key"], [...at, "key"], ctx);
  });
  const next = levels[segments.length];
  const childKind = next ? "groups" : "rows";
  if (!isAbsent(input["childKind"]) && input["childKind"] !== childKind) throw new QueryError("invalid-request", ["childKind"]);
  return { levels, path, childKind, next, aggregates: parseGroupAggregates(spec["aggregates"], ctx, childKind === "groups") };
}

/** `computed`: the request reads group rows, so the aggregates run; leaf rows carry none. */
function parseGroupAggregates(value: unknown, ctx: Ctx, computed: boolean): GroupsPlan["aggregates"] {
  if (isAbsent(value)) return [];
  if (!Array.isArray(value)) throw new QueryError("invalid-request", ["spec", "aggregates"]);
  if (value.length > ctx.limits.maxGroupAggregates) throw new QueryError("limit-exceeded", ["spec", "aggregates"]);
  const seen = new Set<PlanColumn>();
  return value.map((entry: unknown, index) => {
    const path = ["spec", "aggregates", index] as const;
    if (!isRecord(entry)) throw new QueryError("invalid-request", path);
    const column = typeof entry["columnId"] === "string" ? ctx.map.byId.get(entry["columnId"]) : undefined;
    if (!column || column.serverOnly) throw new QueryError("unknown-column", [...path, "columnId"]);
    if (column.aggregate === undefined || entry["reducer"] !== column.aggregate || seen.has(column)) throw new QueryError("invalid-request", path);
    if (computed && foldsBlankAggregate(column, column.aggregate, ctx)) throw new QueryError("unsupported", path, "the adapter folds blank text in this aggregate; use sum, avg, or a native column, or answer the request in your own handler");
    seen.add(column);
    return { column, reducer: column.aggregate };
  });
}

/** The test that keeps the rows of one group: the key is the stored value, `null` and `""` the empty group. */
function groupEquality(column: PlanColumn, key: unknown, path: Path, ctx: KeyCtx): Predicate {
  if (key === null || key === "") return blank(column, false);
  if (typeof key === "string") charge(ctx, key, path, ctx.limits.maxGroupKeyLength);
  const equal = (value: Operand): Predicate => leaf(column, { k: "eq", value });
  switch (column.kind) {
    case "checkbox":
      if (typeof key !== "boolean") throw new QueryError("invalid-value", path);
      return equal({ kind: "boolean", v: key });
    case "number": {
      if (typeof key !== "number" && typeof key !== "string") throw new QueryError("invalid-value", path);
      const parsed = numberText(column, String(key), path, ctx);
      const operand = parsed ? numberOperand(column, parsed) : null;
      return operand ? equal(operand) : FALSE;
    }
    case "date": {
      if (typeof key !== "string") throw new QueryError("invalid-value", path);
      if (!column.time) {
        const day = parseDate(key.trim());
        return day === null ? FALSE : equal({ kind: "date", v: day });
      }
      const v = instantOperand(key, path);
      if (v === null || !holdsInstant(column, v)) return FALSE;
      // Where the adapter cuts a native key to its millisecond, the group holds that whole millisecond.
      if (column.storage !== "native" || ctx.capabilities?.millisecondInstantKeys !== true) return equal({ kind: "instant", v });
      const next = new Date(Date.parse(v) + 1).toISOString();
      return leaf(column, { k: "range", lo: { kind: "instant", v }, hi: { kind: "instant", v: next }, hiExclusive: true });
    }
    default: {
      if (typeof key !== "string") throw new QueryError("invalid-value", path);
      const v = nativeText(column, key);
      return v === null ? FALSE : equal({ kind: "text", v });
    }
  }
}

function parseWhere(spec: Raw, ctx: Ctx): Predicate {
  const filters = parseFilters(spec["filters"], ctx, spec["filterJoin"] === "or" ? "or" : "and");
  const search = parseSearch(spec["searchText"], spec["searchByWord"] !== false, ctx);
  return combine("and", [filters, search]);
}

function parseRows(input: Raw, ctx: Ctx, rowCount: RowCountMode, allowGroups: boolean): RowsPlan | GroupsPlan {
  const spec = specOf(input);
  const list = parseTree(input["tree"], spec["groupBy"], ctx);
  const grouping = parseGroupRequest(input, spec, ctx);
  const pivot = parsePivot(spec, () => grouping, ctx);
  if (grouping && ctx.paging === "cursor") throw new QueryError("unsupported", ["spec", "groupBy"], "cursor paging cannot group; use page paging, or answer the grouped request in your own handler");
  if (grouping?.childKind === "groups" && !allowGroups) throw new QueryError("unsupported", ["childKind"], "this request answers rows only; request childKind rows, or answer group rows in your own handler");
  const filters = parseWhere(spec, ctx);
  const tree = list && { ...list, match: filters };
  if (tree && filters.t !== "true" && filters.t !== "false" && ctx.capabilities?.treeFilter !== true) throw new QueryError("unsupported", ["tree"], "the adapter cannot filter or search a tree; use the Drizzle, Kysely, or Supabase adapter, or answer the request in your own handler");
  const where = tree ? treeWhere(tree, tree.list) : grouping ? combine("and", [filters, ...grouping.path]) : filters;
  const sorts = parseSorts(spec["sorts"], ctx);
  const resumes = ctx.paging === "cursor" && Object.hasOwn(input, "cursor") && !isAbsent(input["cursor"]);
  const { rowRange, paged } = parseRange(input, ctx, resumes);
  if (ctx.paging === "cursor") return { kind: "rows", where, orderBy: sorts, rowRange, runCount: false, projection: ctx.map.visible };
  if (grouping?.next) {
    const level = grouping.next;
    const direction = sorts.find((term) => term.column === level)?.direction ?? "asc";
    const plan: GroupsPlan = { kind: "groups", where, level, nextLevel: grouping.levels[grouping.path.length + 1], direction, rowRange, countRows: grouping.path.length === 0, aggregates: grouping.aggregates };
    if (pivot) plan.pivot = { column: pivot, direction: sorts.find((term) => term.column === pivot)?.direction ?? "asc", keys: [], omitted: 0 };
    return plan;
  }
  const orderBy = grouping ? sorts.filter((term) => !grouping.levels.includes(term.column) || ctx.map.tieBreaker.includes(term.column)) : sorts;
  const runCount = paged || tree ? rowCount !== "none" : rowCount === "always" || (rowCount === "firstBlock" && rowRange.start === 0);
  return { kind: "rows", where, orderBy, rowRange, runCount, projection: ctx.map.visible, ...(tree ? { tree } : {}) };
}

function parseValues(input: Raw, ctx: Ctx): ValuesPlan {
  const column = lookupColumn(input["columnId"], ctx, ["columnId"], "filter");
  const query = input["query"] === undefined || input["query"] === null ? "" : input["query"];
  if (typeof query !== "string") throw new QueryError("invalid-request", ["query"]);
  if (query.length > ctx.limits.maxValueQueryLength) throw new QueryError("invalid-value", ["query"]);
  const byExpression = ctx.capabilities?.expressionValues !== false;
  if (!byExpression && (column.time || (isTextual(column) && !column.caseSensitive))) throw new QueryError("unsupported", ["columnId"], "the adapter cannot list the set values of this column; list them in your own handler");
  if (query !== "") {
    if (!byExpression && !isTextual(column)) throw new QueryError("unsupported", ["query"], "the adapter searches set values of text columns only; list them in your own handler");
    assertTextTest(column, true, false, query, ctx, ["query"], ["query"]);
  }
  return { kind: "values", where: parseWhere(input, ctx), column, query };
}

function parseAggregates(input: Raw, ctx: Ctx): AggregatesPlan {
  const spec = specOf(input);
  if ((input["spec"] === undefined || input["spec"] === null) && ("filters" in input || "searchText" in input)) throw new QueryError("invalid-request", ["spec"]);
  // Band totals cover the whole result, so a valid pivot changes nothing here.
  parsePivot(spec, () => parseGroupRequest({}, spec, ctx), ctx);
  const where = parseWhere(spec, ctx);
  const requested = input["columnIds"];
  const withReducer = (column: PlanColumn): AggregatesPlan["columns"] => (column.aggregate === undefined ? [] : [{ column, reducer: column.aggregate }]);
  let columns: AggregatesPlan["columns"];
  if (requested === undefined || requested === null) columns = ctx.map.visible.flatMap(withReducer);
  else {
    if (!Array.isArray(requested)) throw new QueryError("invalid-request", ["columnIds"]);
    if (requested.length > ctx.limits.maxColumnIds) throw new QueryError("limit-exceeded", ["columnIds"]);
    const seen = new Set<PlanColumn>();
    for (const id of requested) {
      const column = typeof id === "string" ? ctx.map.byId.get(id) : undefined;
      if (column && !column.serverOnly && column.aggregate !== undefined) seen.add(column);
    }
    columns = [...seen].flatMap(withReducer);
  }
  if (columns.some(({ column, reducer }) => foldsBlankAggregate(column, reducer, ctx))) throw new QueryError("unsupported", requested === undefined || requested === null ? [] : ["columnIds"], "the adapter folds blank text in an aggregate; drop the text column from the request, or answer it in your own handler");
  return { kind: "aggregates", where, columns };
}

function parseRange(input: Raw, ctx: Ctx, resumes = false): { rowRange: { start: number; end: number }; paged: boolean } {
  const whole = (value: unknown, path: string): number => {
    if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw new QueryError("invalid-value", [path]);
    return value;
  };
  const { maxPageSize, maxOffset } = ctx.limits;
  let start: number;
  let end: number;
  const paged = input["page"] !== undefined && input["page"] !== null;
  if (paged) {
    const page = whole(input["page"], "page");
    const pageSize = whole(input["pageSize"], "pageSize");
    if (page < 1 || pageSize < 1 || pageSize > maxPageSize) throw new QueryError("invalid-value", ["pageSize"]);
    start = (page - 1) * pageSize;
    if (!Number.isSafeInteger(start + pageSize)) throw new QueryError("invalid-value", ["page"]);
    if (input["start"] !== undefined && input["start"] !== start) throw new QueryError("invalid-value", ["start"]);
    end = start + pageSize;
  } else {
    start = whole(input["start"], "start");
    end = whole(input["end"], "end");
    if (end < start || end - start > maxPageSize) throw new QueryError("invalid-value", ["end"]);
  }
  // A cursor request resumes after its cursor's row; its `start` only counts the rows the client holds.
  if (start > maxOffset && !resumes) throw new QueryError("offset-too-deep", ["start"]);
  return { rowRange: { start, end }, paged };
}

function lookupColumn(id: unknown, ctx: Ctx, path: Path, use: "filter" | "sort"): PlanColumn {
  const column = typeof id === "string" ? ctx.map.byId.get(id) : undefined;
  if (!column || column.serverOnly) throw new QueryError("unknown-column", path);
  if (use === "filter" ? !column.filterable : !column.sortable) throw new QueryError("operator-not-allowed", path);
  return column;
}

function parseSorts(value: unknown, ctx: Ctx): OrderTerm[] {
  const terms: OrderTerm[] = [];
  const seen = new Set<PlanColumn>();
  if (value !== undefined && value !== null) {
    if (!Array.isArray(value)) throw new QueryError("invalid-request", ["spec", "sorts"]);
    if (value.length > ctx.limits.maxSorts) throw new QueryError("limit-exceeded", ["spec", "sorts"]);
    value.forEach((entry: unknown, index) => {
      const path = ["spec", "sorts", index] as const;
      if (!isRecord(entry)) throw new QueryError("invalid-request", path);
      const column = lookupColumn(entry["columnId"], ctx, [...path, "columnId"], "sort");
      if (entry["direction"] !== "asc" && entry["direction"] !== "desc") throw new QueryError("invalid-request", [...path, "direction"]);
      if (seen.has(column)) return;
      seen.add(column);
      terms.push({ column, direction: entry["direction"] });
    });
  }
  for (const column of ctx.map.tieBreaker) if (!seen.has(column)) terms.push({ column, direction: "asc" });
  return terms;
}

function parseFilters(value: unknown, ctx: Ctx, join: "and" | "or" = "and"): Predicate {
  if (value === undefined || value === null) return TRUE;
  const nodes = parseNodes(value, ["spec", "filters"], 0, ctx);
  return nodes.length === 0 ? TRUE : combine(join, nodes);
}

function parseNodes(value: unknown, path: Path, depth: number, ctx: Ctx): Predicate[] {
  if (!Array.isArray(value)) throw new QueryError("invalid-request", path);
  return value.flatMap((node: unknown, index) => {
    const nodePath = [...path, index];
    if (!isRecord(node)) throw new QueryError("invalid-request", nodePath);
    if (++ctx.budget.nodes > ctx.limits.maxFilterNodes) throw new QueryError("limit-exceeded", nodePath);
    const children: unknown = node["filters"];
    if (Array.isArray(children)) {
      if (depth + 1 > MAX_FILTER_DEPTH) throw new QueryError("limit-exceeded", nodePath);
      const items = parseNodes(children, [...nodePath, "filters"], depth + 1, ctx);
      // A group of blank operands only is left out; a group that was empty from the start matches every row.
      if (items.length === 0) return children.length === 0 ? [TRUE] : [];
      const combined = combine(node["join"] === "or" ? "or" : "and", items);
      return [node["not"] === true ? negate(combined) : combined];
    }
    if (++ctx.budget.leaves > ctx.limits.maxFilterLeaves) throw new QueryError("limit-exceeded", nodePath);
    return parseLeaf(node, nodePath, ctx) ?? [];
  });
}

type Shaped = { text: string; pair: [string, string]; list: string[]; matchCase?: boolean | undefined };
const NO_SHAPE: Shaped = { text: "", pair: ["", ""], list: [] };

/** A value the grid never sends: not a string and not blank. */
const isWrongTyped = (value: unknown): boolean => value !== undefined && value !== null && typeof value !== "string";

function takeList(value: unknown, path: Path, ctx: Ctx): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new QueryError("invalid-value", path);
  if (value.length > ctx.limits.maxListLength) throw new QueryError("limit-exceeded", path);
  ctx.budget.listValues += value.length;
  if (ctx.budget.listValues > ctx.limits.maxTreeListValues) throw new QueryError("limit-exceeded", path);
  return value.map((entry: unknown, index) => {
    if (typeof entry !== "string") throw new QueryError("invalid-value", [...path, index]);
    charge(ctx, entry, [...path, index]);
    return entry;
  });
}

function shape(operator: string, value: unknown, path: Path, ctx: Ctx): Shaped {
  const valuePath = [...path, "value"];
  if (operator === "empty" || operator === "notEmpty") return NO_SHAPE;
  if (operator === "isAnyOf" || operator === "isNoneOf") return { ...NO_SHAPE, list: takeList(value, valuePath, ctx) };
  if (operator === "isBetween") {
    const pair: [string, string] = ["", ""];
    if (value !== undefined && value !== null && !Array.isArray(value)) throw new QueryError("invalid-value", valuePath);
    if (Array.isArray(value)) {
      for (const index of [0, 1] as const) {
        const entry: unknown = value[index];
        if (isWrongTyped(entry)) throw new QueryError("invalid-value", [...valuePath, index]);
        if (typeof entry === "string") {
          charge(ctx, entry, [...valuePath, index]);
          pair[index] = entry;
        }
      }
    }
    return { ...NO_SHAPE, pair };
  }
  if (isWrongTyped(value)) throw new QueryError("invalid-value", valuePath);
  if (typeof value !== "string") return NO_SHAPE;
  charge(ctx, value, valuePath);
  return { ...NO_SHAPE, text: value };
}

const isBlankText = (text: string): boolean => /^[\u0300-\u036f]*$/.test(text.normalize("NFD"));

/** Whether a built-in operator that takes a value has none, a text of only accent marks (U+0300 to U+036F) included: the grid ignores such a filter, so the query does too. */
const hasBlankOperand = (op: string, { text, pair, list }: Shaped): boolean =>
  op === "isAnyOf" || op === "isNoneOf" ? list.length === 0 : op === "isBetween" ? pair[0] === "" && pair[1] === "" : op !== "empty" && op !== "notEmpty" && isBlankText(text);

/** The test of one filter, or `null` for a filter with a blank operand, which the group leaves out. */
function parseLeaf(node: Raw, path: Path, ctx: Ctx): Predicate | null {
  const column = lookupColumn(node["columnId"], ctx, [...path, "columnId"], "filter");
  const operator = node["operator"];
  if (typeof operator !== "string") throw new QueryError("invalid-request", [...path, "operator"]);
  if (!isBuiltInOperatorId(operator)) return parseCustom(column, operator, node, path, ctx);
  const shaped = shape(operator, node["value"], path, ctx);
  return hasBlankOperand(operator, shaped) ? null : compile(column, operator, { ...shaped, matchCase: node["matchCase"] === true }, path, ctx);
}

/** The test of a custom operator filter, or `null` when its value is blank and the grid stamped no `requiresValue: false`. */
function parseCustom(column: PlanColumn, id: string, node: Raw, path: Path, ctx: Ctx): Predicate | null {
  const operator = column.operators.get(id);
  if (!operator) throw new QueryError("unknown-operator", [...path, "operator"]);
  const { value } = node;
  const valuePath = [...path, "value"];
  const waits = node["requiresValue"] !== false;
  if (operator.input === "none") return leaf(column, { k: "custom", id, value: undefined });
  if (operator.input === "single") {
    if (typeof value !== "string") throw new QueryError("invalid-value", valuePath);
    charge(ctx, value, valuePath);
    return waits && isBlankText(value) ? null : leaf(column, { k: "custom", id, value });
  }
  if (operator.input === "range") {
    if (!Array.isArray(value) || value.length !== 2 || value.some((entry) => typeof entry !== "string")) throw new QueryError("invalid-value", valuePath);
    value.forEach((entry: string, index) => charge(ctx, entry, [...valuePath, index]));
    return waits && value[0] === "" && value[1] === "" ? null : leaf(column, { k: "custom", id, value: [value[0], value[1]] });
  }
  if (!Array.isArray(value) || value.some((entry) => typeof entry !== "string")) throw new QueryError("invalid-value", valuePath);
  const list = takeList(value, valuePath, ctx);
  return waits && list.length === 0 ? null : leaf(column, { k: "custom", id, value: list });
}

const blank = (column: PlanColumn, negate: boolean): Predicate => leaf(column, { k: "blank", negate });

function compile(column: PlanColumn, op: string, shaped: Shaped, path: Path, ctx: Ctx): Predicate {
  if (op === "empty") return blank(column, false);
  if (op === "notEmpty") return blank(column, true);

  const { kind } = column;
  const bad = (kind === "number" || kind === "date" || kind === "checkbox") && TEXT_ONLY.has(op);
  const badOrdering = (kind === "checkbox" || kind === "select" || column.native !== undefined) && ORDERING.has(op);
  if (bad || badOrdering) throw new QueryError("operator-not-allowed", [...path, "operator"]);

  if (kind === "number") return compileNumber(column, op, shaped, path, ctx);
  if (kind === "date") return compileDate(column, op, shaped, path, ctx);
  if (kind === "checkbox") return compileCheckbox(column, op, shaped);
  return compileText(column, op, shaped, path, ctx);
}

function inTest(column: PlanColumn, op: string, values: Operand[], hasBlank: boolean, caseSensitive: boolean): Predicate {
  const negate = op === "isNoneOf";
  if (values.length === 0) {
    if (hasBlank) return blank(column, negate);
    return negate ? TRUE : FALSE;
  }
  return leaf(column, { k: "in", values, negate, blank: hasBlank, caseSensitive });
}

function nativeText(column: PlanColumn, raw: string): string | null {
  if (column.native === "uuid") return parseUuid(raw);
  if (column.native === "enum") return column.choices?.find((choice) => choice.toLowerCase() === raw.toLowerCase()) ?? null;
  return raw;
}

function compileText(column: PlanColumn, op: string, { text, pair, list, matchCase }: Shaped, path: Path, ctx: Ctx): Predicate {
  const caseSensitive = column.caseSensitive || matchCase === true;
  const supported = (like: boolean, exact: boolean) => assertTextTest(column, like, exact, text, ctx, [...path, "operator"], [...path, "value"]);
  if (op === "contains" || op === "notContains" || op === "startsWith" || op === "endsWith") {
    supported(true, caseSensitive);
    return leaf(column, { k: "text", mode: op === "notContains" ? "contains" : op, text, negate: op === "notContains", caseSensitive });
  }
  if (op === "equals" || op === "notEquals") {
    if (column.native === undefined) {
      supported(false, caseSensitive);
      return leaf(column, { k: "text", mode: "equals", text, negate: op === "notEquals", caseSensitive });
    }
    const value = nativeText(column, text);
    if (value === null) return op === "equals" ? FALSE : TRUE;
    return leaf(column, { k: op === "equals" ? "eq" : "ne", value: { kind: "text", v: value } });
  }
  if (op === "gt" || op === "gte" || op === "lt" || op === "lte") return leaf(column, { k: "cmp", op, value: { kind: "text", v: text } });
  if (op === "isBetween") {
    return leaf(column, { k: "range", lo: pair[0] === "" ? undefined : { kind: "text", v: pair[0] }, hi: pair[1] === "" ? undefined : { kind: "text", v: pair[1] }, hiExclusive: false });
  }
  const values = new Map<string, Operand>();
  let hasBlank = false;
  for (const entry of list) {
    if (entry === "") {
      hasBlank = true;
      continue;
    }
    const value = column.native === undefined ? entry : nativeText(column, entry);
    if (value === null) continue;
    const key = caseSensitive || column.native !== undefined ? value : value.toLowerCase();
    if (!values.has(key)) values.set(key, { kind: "text", v: value });
  }
  const exact = caseSensitive || column.native !== undefined;
  if (values.size > 0) supported(false, exact);
  return inTest(column, op, [...values.values()], hasBlank, exact);
}

function compileCheckbox(column: PlanColumn, op: string, { text, list }: Shaped): Predicate {
  if (op === "equals" || op === "notEquals") {
    const value = parseBoolean(text);
    if (value === null) return op === "equals" ? FALSE : TRUE;
    return leaf(column, { k: op === "equals" ? "eq" : "ne", value: { kind: "boolean", v: value } });
  }
  const values = new Set<boolean>();
  let hasBlank = false;
  for (const entry of list) {
    if (entry === "") hasBlank = true;
    else {
      const value = parseBoolean(entry);
      if (value !== null) values.add(value);
    }
  }
  return inTest(column, op, [...values].map((v) => ({ kind: "boolean", v })), hasBlank, true);
}

/** Whether exact math on the value would build more digits than `maxNumberLength`; a float never expands. */
function outgrows(column: PlanColumn, value: Decimal, ctx: KeyCtx): boolean {
  return column.numeric !== "float" && exceedsDigits(value, ctx.limits.maxNumberLength);
}

function numberText(column: PlanColumn, raw: string, path: Path, ctx: KeyCtx): Decimal | null {
  const trimmed = raw.trim();
  if (trimmed.length > ctx.limits.maxNumberLength) throw new QueryError("invalid-value", path);
  const parsed = parseDecimal(trimmed);
  if (parsed && outgrows(column, parsed, ctx)) throw new QueryError("invalid-value", path);
  return parsed;
}

/** The operand for an exact number test, or `null` when no stored value can match. */
function numberOperand(column: PlanColumn, value: Decimal): Operand | null {
  if (isIntType(column.numeric)) {
    if (!isInteger(value)) return null;
    const whole = floorDecimal(value);
    const [min, max] = INT_RANGE[column.numeric];
    return whole < min || whole > max ? null : { kind: "bigint", v: whole };
  }
  if (column.numeric === "float") return { kind: "number", v: String(decimalToFloat(value)) };
  return { kind: "number", v: decimalToString(value) };
}

function compileNumber(column: PlanColumn, op: string, { text, pair, list }: Shaped, path: Path, ctx: Ctx): Predicate {
  const valuePath = [...path, "value"];
  if (op === "equals" || op === "notEquals") {
    const parsed = numberText(column, text, valuePath, ctx);
    const operand = parsed ? numberOperand(column, parsed) : null;
    if (!operand) return op === "equals" ? FALSE : TRUE;
    return leaf(column, { k: op === "equals" ? "eq" : "ne", value: operand });
  }
  if (op === "gt" || op === "gte" || op === "lt" || op === "lte") {
    const parsed = numberText(column, text, valuePath, ctx);
    if (!parsed) return FALSE;
    return compileNumberCmp(column, op, parsed);
  }
  if (op === "isBetween") {
    const lo = pair[0] === "" ? undefined : numberText(column, pair[0], valuePath, ctx);
    const hi = pair[1] === "" ? undefined : numberText(column, pair[1], valuePath, ctx);
    if (lo === null || hi === null) return FALSE;
    return compileNumberRange(column, lo, hi);
  }
  const values = new Map<string, Operand>();
  let hasBlank = false;
  for (const entry of list) {
    if (entry === "") {
      hasBlank = true;
      continue;
    }
    const parsed = numberText(column, entry, valuePath, ctx);
    const operand = parsed ? numberOperand(column, parsed) : null;
    if (operand) values.set(String(operand.v), operand);
  }
  return inTest(column, op, [...values.values()], hasBlank, true);
}

function compileNumberCmp(column: PlanColumn, op: "gt" | "gte" | "lt" | "lte", value: Decimal): Predicate {
  if (!isIntType(column.numeric)) {
    const operand = numberOperand(column, value) ?? { kind: "number" as const, v: decimalToString(value) };
    return leaf(column, { k: "cmp", op, value: operand });
  }
  const [min, max] = INT_RANGE[column.numeric];
  const bound = op === "gt" || op === "lte" ? floorDecimal(value) : ceilDecimal(value);
  const everyRow = blank(column, true);
  const outcome: Record<typeof op, Predicate | null> = {
    gt: bound >= max ? FALSE : bound < min ? everyRow : null,
    gte: bound > max ? FALSE : bound <= min ? everyRow : null,
    lt: bound <= min ? FALSE : bound > max ? everyRow : null,
    lte: bound < min ? FALSE : bound >= max ? everyRow : null,
  };
  return outcome[op] ?? leaf(column, { k: "cmp", op, value: { kind: "bigint", v: bound } });
}

function compileNumberRange(column: PlanColumn, lo: Decimal | undefined, hi: Decimal | undefined): Predicate {
  const toOperand = (value: Decimal): Operand => numberOperand(column, value) ?? { kind: "number", v: decimalToString(value) };
  if (!isIntType(column.numeric)) {
    return leaf(column, { k: "range", lo: lo && toOperand(lo), hi: hi && toOperand(hi), hiExclusive: false });
  }
  const [min, max] = INT_RANGE[column.numeric];
  let low: Operand | undefined;
  let high: Operand | undefined;
  if (lo) {
    const bound = ceilDecimal(lo);
    if (bound > max) return FALSE;
    if (bound > min) low = { kind: "bigint", v: bound };
  }
  if (hi) {
    const bound = floorDecimal(hi);
    if (bound < min) return FALSE;
    if (bound < max) high = { kind: "bigint", v: bound };
  }
  if (!low && !high) return blank(column, true);
  return leaf(column, { k: "range", lo: low, hi: high, hiExclusive: false });
}

type DateBound = { day: string } | { instant: string };

/** The canonical instant of the text, or `null`; a digit past the millisecond is `unsupported-value`, never a silent cut. */
function instantOperand(raw: string, path: Path): string | null {
  const trimmed = raw.trim();
  if (isSubMillisecond(trimmed)) throw new QueryError("unsupported-value", path);
  return parseInstant(trimmed);
}

function dateBound(column: PlanColumn, raw: string, path: Path): DateBound | null {
  const day = parseDate(raw.trim());
  if (day) return { day };
  if (!column.time) return null;
  const instant = instantOperand(raw, path);
  return instant ? { instant } : null;
}

/** On an `epoch-s` column a bound with a fraction of a second rounds to the whole second that keeps the same rows; an exact test with one is `unsupported-value`. */
function wholeSeconds(column: PlanColumn, test: Test, path: Path): Test {
  if (column.storage !== "epoch-s") return test;
  const fraction = (value: Operand | undefined): value is Extract<Operand, { kind: "instant" }> => value?.kind === "instant" && !holdsInstant(column, value.v);
  const round = (value: Operand, up: boolean): Operand =>
    fraction(value) ? { kind: "instant", v: new Date((up ? Math.ceil : Math.floor)(Date.parse(value.v) / 1000) * 1000).toISOString() } : value;
  if (test.k === "cmp") return { ...test, value: round(test.value, test.op === "gte" || test.op === "lt") };
  if (test.k === "range") return { ...test, lo: test.lo === undefined ? undefined : round(test.lo, true), hi: test.hi === undefined ? undefined : round(test.hi, test.hiExclusive) };
  if ((test.k === "eq" || test.k === "ne") && fraction(test.value)) throw new QueryError("unsupported-value", path);
  if (test.k === "in" && test.values.some(fraction)) throw new QueryError("unsupported-value", path);
  return test;
}

function compileDate(column: PlanColumn, op: string, { text, pair, list }: Shaped, path: Path, ctx: Ctx): Predicate {
  const valuePath = [...path, "value"];
  const tz = ctx.timeZone;
  const at = (test: Test): Predicate => leaf(column, wholeSeconds(column, test, valuePath));
  const instantOf = (v: string): Operand => ({ kind: "instant", v });
  const dayStart = (day: string): Operand => instantOf(startOfLocalDay(day, tz));
  const plain = (bound: DateBound): Operand => ("day" in bound ? { kind: "date", v: bound.day } : instantOf(bound.instant));
  const dayIncluded = (day: string): Predicate => at({ k: "range", lo: dayStart(day), hi: dayStart(nextDay(day)), hiExclusive: true });
  const dayExcluded = (day: string): Predicate =>
    combine("or", [at({ k: "cmp", op: "lt", value: dayStart(day) }), at({ k: "cmp", op: "gte", value: dayStart(nextDay(day)) })]);

  if (op === "equals" || op === "notEquals") {
    const bound = dateBound(column, text, valuePath);
    if (!bound) return op === "equals" ? FALSE : TRUE;
    if (column.time && "day" in bound) return op === "equals" ? dayIncluded(bound.day) : combine("or", [blank(column, false), dayExcluded(bound.day)]);
    return at({ k: op === "equals" ? "eq" : "ne", value: plain(bound) });
  }
  if (op === "gt" || op === "gte" || op === "lt" || op === "lte") {
    const bound = dateBound(column, text, valuePath);
    if (!bound) return FALSE;
    if (column.time && "day" in bound) {
      const edge = op === "gt" || op === "lte" ? dayStart(nextDay(bound.day)) : dayStart(bound.day);
      return at({ k: "cmp", op: op === "gt" || op === "gte" ? "gte" : "lt", value: edge });
    }
    return at({ k: "cmp", op, value: plain(bound) });
  }
  if (op === "isBetween") {
    const lo = pair[0] === "" ? undefined : dateBound(column, pair[0], valuePath);
    const hi = pair[1] === "" ? undefined : dateBound(column, pair[1], valuePath);
    if (lo === null || hi === null) return FALSE;
    const dayWise = column.time && ((lo && "day" in lo) || (hi && "day" in hi));
    if (dayWise) {
      const low = lo ? ("day" in lo ? dayStart(lo.day) : instantOf(lo.instant)) : undefined;
      const high = hi ? ("day" in hi ? dayStart(nextDay(hi.day)) : instantOf(hi.instant)) : undefined;
      return at({ k: "range", lo: low, hi: high, hiExclusive: true });
    }
    return at({ k: "range", lo: lo && plain(lo), hi: hi && plain(hi), hiExclusive: false });
  }
  const days: string[] = [];
  const exact = new Map<string, Operand>();
  let hasBlank = false;
  for (const entry of list) {
    if (entry === "") {
      hasBlank = true;
      continue;
    }
    const bound = dateBound(column, entry, valuePath);
    if (!bound) continue;
    if (column.time && "day" in bound) days.push(bound.day);
    else exact.set(JSON.stringify(plain(bound)), plain(bound));
  }
  if (!column.time) return inTest(column, op, [...exact.values()], hasBlank, true);
  const uniqueDays = [...new Set(days)];
  const included = [...uniqueDays.map(dayIncluded), ...(exact.size > 0 ? [at({ k: "in", values: [...exact.values()], negate: false, blank: false, caseSensitive: true })] : [])];
  if (op === "isAnyOf") return included.length === 0 && !hasBlank ? FALSE : combine("or", [...included, ...(hasBlank ? [blank(column, false)] : [])]);
  const excluded = [...uniqueDays.map(dayExcluded), ...(exact.size > 0 ? [at({ k: "in", values: [...exact.values()], negate: true, blank: false, caseSensitive: true })] : [])];
  if (excluded.length === 0) return hasBlank ? blank(column, true) : TRUE;
  return hasBlank ? combine("and", [blank(column, true), ...excluded]) : combine("or", [blank(column, false), combine("and", excluded)]);
}

/** Most words of one quick search; later words are dropped, as the grid drops them. */
const MAX_SEARCH_WORDS = 32;

// A copy of the grid's word rule, since this item does not depend on the grid; a parity test pins the two.
const SEARCH_WORD = /["“”„«「]([^"“”„«»「」]*)["“”»」]|(\S+)/g;

/** The words of a quick search, split as the grid splits them: at whitespace, a quoted phrase as one word, repeats once, at most {@link MAX_SEARCH_WORDS}. */
export function searchWords(search: string): string[] {
  const words = [...search.matchAll(SEARCH_WORD)].map((match) => match[1] ?? match[2] ?? "").filter((word) => word.trim() !== "");
  return [...new Set(words)].slice(0, MAX_SEARCH_WORDS);
}

function parseSearch(value: unknown, byWord: boolean, ctx: Ctx): Predicate {
  if (value === undefined || value === null) return TRUE;
  if (typeof value !== "string") throw new QueryError("invalid-request", ["spec", "searchText"]);
  if (value.length > ctx.limits.maxSearchLength) throw new QueryError("invalid-value", ["spec", "searchText"]);
  const searched = ctx.map.visible.filter((column) => column.searchable);
  if (searched.length === 0) return TRUE;
  const words = byWord ? searchWords(value).slice(0, ctx.limits.maxSearchWords) : [value];
  return combine("and", words.flatMap((word) => (word.trim() === "" ? [] : [searchWord(word.trim(), searched, ctx)])));
}

/** One word of a quick search: a match in some searchable column. */
function searchWord(word: string, searched: readonly PlanColumn[], ctx: Ctx): Predicate {
  const number = parseDecimal(word);
  const items: Predicate[] = [];
  for (const column of searched) {
    if (column.kind === "number") {
      const operand = number && !outgrows(column, number, ctx) ? numberOperand(column, number) : null;
      if (operand) items.push(leaf(column, { k: "eq", value: operand }));
    } else {
      assertTextTest(column, true, false, word, ctx, ["spec", "searchText"], ["spec", "searchText"]);
      items.push(leaf(column, { k: "text", mode: "contains", text: word, negate: false, caseSensitive: false }));
    }
  }
  return combine("or", items);
}
