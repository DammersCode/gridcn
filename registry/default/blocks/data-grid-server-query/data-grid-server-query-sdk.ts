/** The adapter-facing surface of the query layer. ORM adapters import this barrel; consumers import `data-grid-server-query`. */
export { parseQuery, MAX_FILTER_DEPTH, type ParseQueryOptions, type Paging } from "./parse-query";
export { createGridQuery, assertCustomOperatorHandlers, MAX_TOTAL_ROW_COUNT, type CreateGridQueryOptions, type QueryExecutor, type RawGroupRow } from "./create-grid-query";
export { mapOf, isBuiltInOperatorId, isTextual, type PlanColumn } from "./column-map";
export { getOrThrow, isRecord } from "./typed";
export { escapeLike, likePattern, LIKE_ESCAPE } from "./like";
export { instantText, serializeValue, serializeRow } from "./serialize-row";
export { toSafeText } from "./safe-text";
export { isDev } from "./is-dev";
export { defaultOperatorsFor, type BuiltInOperatorName } from "./describe-filter-operators";
export { rowScopePredicate } from "./row-scope";
export { resolveLimits, DEFAULT_LIMITS, type ResolvedLimits, type ResolvedQueryLimits } from "./limits";
export { statusForCode } from "./errors";
export type { Operand, Test, Predicate, OrderTerm, RowsPlan, ValuesPlan, AggregatesPlan, GroupsPlan, TreePlan, QueryPlan, QueryRequestKind, PlanOf, PivotKey } from "./plan";
export { createSqlRenderer, sqlCapabilities, type SqlAlgebra, type CustomHandler } from "./render-sql";
