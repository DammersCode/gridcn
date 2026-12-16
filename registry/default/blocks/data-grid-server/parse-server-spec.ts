import type { FilterGroup, FilterNode, FilterOperator, FilterOperatorInput, FilterSpec, ServerSpec, SortSpec } from "@/registry/default/blocks/data-grid/data-grid";
import type { GroupKey, GroupPathSegment, ServerAggregate } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { MAX_FILTER_GROUP_DEPTH, MAX_SPEC_SEARCH_LENGTH, MAX_SPEC_SORTS, filterOperatorInput, hasBlankOperand, isBuiltInOperator, isRecord, pruneFilterSpecs } from "@/registry/default/blocks/data-grid/data-grid-sdk-shared";
import { MAX_PARENT_ID_LENGTH } from "./parent-id-limit";

/** What a request can do with one column. Every field is optional. */
export type ServerSpecColumnRules = {
  /** `false` rejects a sort on the column. Default `true`. */
  sortable?: boolean | undefined;
  /** `false` rejects a filter on the column. Default `true`. */
  filterable?: boolean | undefined;
  /** Allowed operators. Default: every built-in operator. A custom operator in `customOperators` is allowed whether or not this list names it. */
  operators?: readonly FilterOperator[] | undefined;
  /** Custom operators the column accepts, with the value shape of each. */
  customOperators?: Readonly<Record<string, FilterOperatorInput>> | undefined;
  /** `false` rejects `groupBy` and `pivot` on the column. Default `true`. */
  groupable?: boolean | undefined;
  /** `false` rejects an aggregate on the column. Default `true`. */
  aggregatable?: boolean | undefined;
};

/** Bounds that apply to the whole request. Every field is optional; a negative or non-finite value keeps the default. Groups nest at most 2 levels deep. */
export type ServerSpecLimits = {
  /** Most sort entries. Default 64. */
  maxSorts?: number | undefined;
  /** Most filter rows in the tree. Default 64. */
  maxFilters?: number | undefined;
  /** Most filter groups in the tree. Default 16. */
  maxGroups?: number | undefined;
  /** Longest text of one filter value, one list entry, or one range bound. Default 1000. */
  maxValueLength?: number | undefined;
  /** Most entries of an `isAnyOf` or `isNoneOf` list. Default 1000. */
  maxListLength?: number | undefined;
  /** Longest `searchText`. Default 500. */
  maxSearchLength?: number | undefined;
  /** Most `groupBy` columns. Default 4. */
  maxGroupLevels?: number | undefined;
  /** Longest group key of a group path. Default 1024. */
  maxGroupKeyLength?: number | undefined;
  /** Most `aggregates` entries. Default 32. */
  maxGroupAggregates?: number | undefined;
};

/** The options of `parseServerSpec`: the columns that a request can name, and the limits. */
export type ParseServerSpecOptions = {
  /** The columns a request can name: a list of ids (no extra rules), or a map from id to its rules. */
  columns: readonly string[] | Readonly<Record<string, ServerSpecColumnRules>>;
  limits?: ServerSpecLimits | undefined;
};

/** Thrown by {@link parseServerSpec}. `path` names the offending part of the request, such as `filters[2].value`. */
export class ServerSpecError extends Error {
  readonly path: string;
  constructor(path: string, message: string) {
    super(`${path}: ${message}`);
    this.name = "ServerSpecError";
    this.path = path;
  }
}

const DEFAULT_LIMITS = { maxSorts: MAX_SPEC_SORTS, maxFilters: 64, maxGroups: 16, maxValueLength: 1000, maxListLength: 1000, maxSearchLength: MAX_SPEC_SEARCH_LENGTH, maxGroupLevels: 4, maxGroupKeyLength: 1024, maxGroupAggregates: 32 } satisfies ResolvedSpecLimits;

type ResolvedSpecLimits = { [K in keyof ServerSpecLimits]-?: Exclude<ServerSpecLimits[K], undefined> };

type Budget = { filters: number; groups: number };

type Raw = { sorts?: unknown; filters?: unknown; filterJoin?: unknown; not?: unknown; searchText?: unknown; searchByWord?: unknown; groupBy?: unknown; aggregates?: unknown; pivot?: unknown; columnId?: unknown; direction?: unknown; join?: unknown; operator?: unknown; value?: unknown; matchCase?: unknown; requiresValue?: unknown; groupPath?: unknown; childKind?: unknown; key?: unknown; tree?: unknown; parentId?: unknown; reducer?: unknown; columnIds?: unknown };

const isRawSpec = (value: unknown): value is Raw => isRecord(value);

/**
 * Turns an untrusted request body into a bounded, typed {@link ServerSpec}, or throws {@link ServerSpecError}. It checks the
 * shape, the column ids, the operators, the value shapes, and the size of the tree, and drops every key it does not know.
 * It leaves out a filter with a blank operand ({@link hasBlankOperand}), as the grid ignores it. It does not build a query: map the result to your query layer.
 *
 * @example
 * const spec = parseServerSpec(body.spec, { columns: ["name", "status", "age"] });
 */
export function parseServerSpec(input: unknown, options: ParseServerSpecOptions): ServerSpec {
  const limits = limitsOf(options);
  const rules = columnRules(options.columns);
  if (!isRawSpec(input)) throw new ServerSpecError("spec", "must be an object");
  const spec: ServerSpec = {
    sorts: parseSorts(input.sorts, rules, limits),
    filters: parseFilters(input.filters, rules, limits),
    searchText: parseSearch(input.searchText, limits),
  };
  const filterJoin = parseFilterJoin(input.filterJoin);
  if (input.searchByWord !== undefined && input.searchByWord !== false) throw new ServerSpecError("searchByWord", "must be false or absent");
  const groupBy = parseGroupBy(input.groupBy, rules, limits);
  const aggregates = parseAggregates(input.aggregates, groupBy.length > 0, rules, limits);
  const pivot = parsePivot(input.pivot, groupBy, aggregates.length > 0, rules);
  return { ...spec, ...(filterJoin === "or" ? { filterJoin } : null), ...(input.searchByWord === false ? { searchByWord: false as const } : null), ...(groupBy.length > 0 ? { groupBy } : null), ...(aggregates.length > 0 ? { aggregates } : null), ...(pivot ? { pivot } : null) };
}

/**
 * Reads the `groupPath` and `childKind` of a grouped request against its parsed `spec`, or throws {@link ServerSpecError}. The path follows
 * `spec.groupBy` in order and is not longer; the kind is `"groups"` while the path is shorter than `groupBy`, else `"rows"`.
 * A spec without `groupBy` accepts an empty path only.
 *
 * @example
 * const { groupPath, childKind } = parseGroupPath(body, spec);
 */
export function parseGroupPath(input: unknown, spec: ServerSpec, options: { limits?: ServerSpecLimits | undefined } = {}): { groupPath: GroupPathSegment[]; childKind: "groups" | "rows" } {
  const groupBy = spec.groupBy ?? [];
  const limits = limitsOf(options);
  const body = isRawSpec(input) ? input : undefined;
  const rawPath = body?.groupPath ?? [];
  if (!Array.isArray(rawPath)) throw new ServerSpecError("groupPath", "must be an array");
  if (rawPath.length > groupBy.length) throw new ServerSpecError("groupPath", "is longer than groupBy");
  const groupPath = rawPath.map((segment: unknown, index): GroupPathSegment => {
    const path = `groupPath[${index}]`;
    if (!isRawSpec(segment)) throw new ServerSpecError(path, "must be an object");
    const columnId = groupBy[index];
    if (columnId === undefined || segment.columnId !== columnId) throw new ServerSpecError(`${path}.columnId`, "must follow groupBy in order");
    return { columnId, key: groupKey(segment.key, `${path}.key`, limits) };
  });
  const childKind = groupPath.length < groupBy.length ? "groups" : "rows";
  const rawKind = body?.childKind;
  if (rawKind !== undefined && rawKind !== childKind) throw new ServerSpecError("childKind", `must be "${childKind}" for a path of ${groupPath.length} of ${groupBy.length} levels`);
  return { groupPath, childKind };
}

/**
 * Reads the `tree.parentId` of a tree request, or throws {@link ServerSpecError}: `null` or an absent `tree` reads the roots, else a
 * non-empty string of at most 1,024 characters. Pass the id to your query as a parameter, and scope the children query to the tenant as the top-level query.
 *
 * @example
 * const parentId = parseTreeParent(body);
 */
export function parseTreeParent(input: unknown): string | null {
  const tree = isRawSpec(input) ? input.tree : undefined;
  if (tree === undefined || tree === null) return null;
  const parentId = isRawSpec(tree) ? tree.parentId : undefined;
  if (parentId === null) return null;
  if (typeof parentId !== "string" || parentId === "") throw new ServerSpecError("tree.parentId", "must be null or a non-empty string");
  if (parentId.length > MAX_PARENT_ID_LENGTH) throw new ServerSpecError("tree.parentId", `is longer than ${MAX_PARENT_ID_LENGTH}`);
  return parentId;
}

function parseFilterJoin(value: unknown): "and" | "or" {
  if (value === undefined || value === "and" || value === "or") return value ?? "and";
  throw new ServerSpecError("filterJoin", 'must be "and" or "or"');
}

function limitsOf(options: { limits?: ServerSpecLimits | undefined }): ResolvedSpecLimits {
  const pick = (key: keyof ServerSpecLimits): number => {
    const wanted = options.limits?.[key];
    return wanted !== undefined && Number.isFinite(wanted) && wanted >= 0 ? wanted : DEFAULT_LIMITS[key];
  };
  return {
    maxSorts: pick("maxSorts"),
    maxFilters: pick("maxFilters"),
    maxGroups: pick("maxGroups"),
    maxValueLength: pick("maxValueLength"),
    maxListLength: pick("maxListLength"),
    maxSearchLength: pick("maxSearchLength"),
    maxGroupLevels: pick("maxGroupLevels"),
    maxGroupKeyLength: pick("maxGroupKeyLength"),
    maxGroupAggregates: pick("maxGroupAggregates"),
  };
}

function groupKey(value: unknown, path: string, limits: ResolvedSpecLimits): GroupKey {
  if (value === null || typeof value === "boolean" || (typeof value === "number" && Number.isFinite(value))) return value;
  if (typeof value !== "string") throw new ServerSpecError(path, "must be a string, a finite number, a boolean, or null");
  if (value.length > limits.maxGroupKeyLength) throw new ServerSpecError(path, `is longer than ${limits.maxGroupKeyLength}`);
  return value;
}

function parseGroupBy(value: unknown, rules: ReadonlyMap<string, ServerSpecColumnRules>, limits: ResolvedSpecLimits): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new ServerSpecError("groupBy", "must be an array");
  if (value.length > limits.maxGroupLevels) throw new ServerSpecError("groupBy", `holds more than ${limits.maxGroupLevels} columns`);
  const seen = new Set<string>();
  return value.map((entry: unknown, index) => {
    const path = `groupBy[${index}]`;
    const { columnId, column } = knownColumn(entry, rules, path);
    if (column.groupable === false) throw new ServerSpecError(path, `"${columnId}" cannot be grouped`);
    if (seen.has(columnId)) throw new ServerSpecError(path, `repeats "${columnId}"`);
    seen.add(columnId);
    return columnId;
  });
}

const REDUCERS: readonly ServerAggregate["reducer"][] = ["sum", "avg", "min", "max", "count"];

function parseAggregates(value: unknown, grouped: boolean, rules: ReadonlyMap<string, ServerSpecColumnRules>, limits: ResolvedSpecLimits): ServerAggregate[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new ServerSpecError("aggregates", "must be an array");
  if (value.length === 0) return [];
  if (!grouped) throw new ServerSpecError("aggregates", "needs groupBy");
  if (value.length > limits.maxGroupAggregates) throw new ServerSpecError("aggregates", `holds more than ${limits.maxGroupAggregates} entries`);
  const seen = new Set<string>();
  return value.map((entry: unknown, index) => {
    const path = `aggregates[${index}]`;
    if (!isRawSpec(entry)) throw new ServerSpecError(path, "must be an object");
    const { columnId, column } = knownColumn(entry.columnId, rules, `${path}.columnId`);
    if (column.aggregatable === false) throw new ServerSpecError(`${path}.columnId`, `"${columnId}" cannot be aggregated`);
    if (seen.has(columnId)) throw new ServerSpecError(`${path}.columnId`, `repeats "${columnId}"`);
    seen.add(columnId);
    const reducer = REDUCERS.find((known) => known === entry.reducer);
    if (reducer === undefined) throw new ServerSpecError(`${path}.reducer`, `must be one of ${REDUCERS.join(", ")}`);
    return { columnId, reducer };
  });
}

function parsePivot(value: unknown, groupBy: readonly string[], aggregated: boolean, rules: ReadonlyMap<string, ServerSpecColumnRules>): ServerSpec["pivot"] {
  const columnIds = isRawSpec(value) ? value.columnIds : undefined;
  const empty = Array.isArray(value) ? value.length === 0 : isRawSpec(value) && (Object.keys(value).length === 0 || (Array.isArray(columnIds) && columnIds.length === 0));
  if (value === undefined || value === null || empty) return undefined;
  if (!isRawSpec(value)) throw new ServerSpecError("pivot", "must be an object");
  if (groupBy.length === 0 || !aggregated) throw new ServerSpecError("pivot", "needs groupBy and aggregates");
  if (!Array.isArray(columnIds) || columnIds.length !== 1) throw new ServerSpecError("pivot.columnIds", "must hold exactly 1 column id");
  const { columnId, column } = knownColumn(columnIds[0], rules, "pivot.columnIds[0]");
  if (column.groupable === false) throw new ServerSpecError("pivot.columnIds[0]", `"${columnId}" cannot be pivoted`);
  if (groupBy.includes(columnId)) throw new ServerSpecError("pivot.columnIds[0]", `"${columnId}" is in groupBy`);
  return { columnIds: [columnId] };
}

const isIdList = (columns: ParseServerSpecOptions["columns"]): columns is readonly string[] => Array.isArray(columns);

function columnRules(columns: ParseServerSpecOptions["columns"]): ReadonlyMap<string, ServerSpecColumnRules> {
  if (isIdList(columns)) return new Map(columns.map((id) => [id, {}]));
  return new Map(Object.entries(columns));
}

function parseSearch(value: unknown, limits: ResolvedSpecLimits): string {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string") throw new ServerSpecError("searchText", "must be a string");
  if (value.length > limits.maxSearchLength) throw new ServerSpecError("searchText", `is longer than ${limits.maxSearchLength}`);
  return value;
}

function parseSorts(value: unknown, rules: ReadonlyMap<string, ServerSpecColumnRules>, limits: ResolvedSpecLimits): SortSpec[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new ServerSpecError("sorts", "must be an array");
  if (value.length > limits.maxSorts) throw new ServerSpecError("sorts", `holds more than ${limits.maxSorts} entries`);
  return value.map((entry: unknown, index) => {
    const path = `sorts[${index}]`;
    if (!isRawSpec(entry)) throw new ServerSpecError(path, "must be an object");
    const { columnId, column } = knownColumn(entry.columnId, rules, `${path}.columnId`);
    if (column.sortable === false) throw new ServerSpecError(`${path}.columnId`, `"${columnId}" cannot be sorted`);
    if (entry.direction !== "asc" && entry.direction !== "desc") throw new ServerSpecError(`${path}.direction`, 'must be "asc" or "desc"');
    return { columnId, direction: entry.direction };
  });
}

function knownColumn(value: unknown, rules: ReadonlyMap<string, ServerSpecColumnRules>, path: string): { columnId: string; column: ServerSpecColumnRules } {
  const column = typeof value === "string" ? rules.get(value) : undefined;
  if (typeof value !== "string" || column === undefined) throw new ServerSpecError(path, "names an unknown column");
  return { columnId: value, column };
}

function parseFilters(value: unknown, rules: ReadonlyMap<string, ServerSpecColumnRules>, limits: ResolvedSpecLimits): FilterNode[] {
  if (value === undefined || value === null) return [];
  const budget: Budget = { filters: 0, groups: 0 };
  return pruneFilterSpecs(parseNodes(value, "filters", 0, rules, limits, budget), (spec) => !hasBlankOperand(spec));
}

function parseNodes(value: unknown, path: string, depth: number, rules: ReadonlyMap<string, ServerSpecColumnRules>, limits: ResolvedSpecLimits, budget: Budget): FilterNode[] {
  if (!Array.isArray(value)) throw new ServerSpecError(path, "must be an array");
  return value.map((node: unknown, index) => {
    const nodePath = `${path}[${index}]`;
    if (!isRawSpec(node)) throw new ServerSpecError(nodePath, "must be an object");
    if (Object.hasOwn(node, "filters")) return parseGroup(node, nodePath, depth + 1, rules, limits, budget);
    return parseRow(node, nodePath, rules, limits, budget);
  });
}

function parseGroup(node: Raw, path: string, depth: number, rules: ReadonlyMap<string, ServerSpecColumnRules>, limits: ResolvedSpecLimits, budget: Budget): FilterGroup {
  if (depth > MAX_FILTER_GROUP_DEPTH) throw new ServerSpecError(path, `nests groups deeper than ${MAX_FILTER_GROUP_DEPTH}`);
  budget.groups += 1;
  if (budget.groups > limits.maxGroups) throw new ServerSpecError(path, `holds more than ${limits.maxGroups} groups`);
  if (node.join !== "and" && node.join !== "or") throw new ServerSpecError(`${path}.join`, 'must be "and" or "or"');
  if (node.not !== undefined && typeof node.not !== "boolean") throw new ServerSpecError(`${path}.not`, "must be a boolean");
  const filters = parseNodes(node.filters, `${path}.filters`, depth, rules, limits, budget);
  return node.not === true ? { join: node.join, not: true, filters } : { join: node.join, filters };
}

function parseRow(node: Raw, path: string, rules: ReadonlyMap<string, ServerSpecColumnRules>, limits: ResolvedSpecLimits, budget: Budget): FilterSpec {
  budget.filters += 1;
  if (budget.filters > limits.maxFilters) throw new ServerSpecError(path, `holds more than ${limits.maxFilters} filters`);
  const { columnId, column } = knownColumn(node.columnId, rules, `${path}.columnId`);
  if (column.filterable === false) throw new ServerSpecError(`${path}.columnId`, `"${columnId}" cannot be filtered`);
  if (typeof node.operator !== "string") throw new ServerSpecError(`${path}.operator`, "must be a string");
  const operator = node.operator;
  const custom = column.customOperators && Object.hasOwn(column.customOperators, operator) ? column.customOperators[operator] : undefined;
  const allowed = column.operators ? column.operators.includes(operator) || custom !== undefined : isBuiltInOperator(operator) || custom !== undefined;
  if (!allowed) throw new ServerSpecError(`${path}.operator`, `"${operator.slice(0, 40)}" is not allowed on "${columnId.slice(0, 40)}"`);
  const input = custom ?? filterOperatorInput(operator);
  const value = parseValue(node.value, input, `${path}.value`, limits);
  const row: FilterSpec = value === undefined ? { columnId, operator } : { columnId, operator, value };
  return { ...row, ...(node.matchCase === true ? { matchCase: true } : null), ...(custom === "none" || (custom !== undefined && node.requiresValue === false) ? { requiresValue: false } : null) };
}

function text(value: unknown, path: string, limits: ResolvedSpecLimits): string {
  if (typeof value !== "string") throw new ServerSpecError(path, "must be a string");
  if (value.length > limits.maxValueLength) throw new ServerSpecError(path, `is longer than ${limits.maxValueLength}`);
  return value;
}

function parseValue(value: unknown, input: FilterOperatorInput, path: string, limits: ResolvedSpecLimits): FilterSpec["value"] {
  if (input === "none") return undefined;
  if (input === "single") return text(value, path, limits);
  if (!Array.isArray(value)) throw new ServerSpecError(path, "must be an array");
  if (input === "range") {
    if (value.length !== 2) throw new ServerSpecError(path, "must hold two bounds");
    return [text(value[0], `${path}[0]`, limits), text(value[1], `${path}[1]`, limits)];
  }
  if (value.length > limits.maxListLength) throw new ServerSpecError(path, `holds more than ${limits.maxListLength} entries`);
  return value.map((entry: unknown, index) => text(entry, `${path}[${index}]`, limits));
}
