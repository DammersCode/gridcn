import type { ColumnMap, PlanColumn } from "./column-map";
import type { AdapterCapabilities } from "./create-grid-query";
import { QueryError } from "./errors";
import type { ResolvedLimits } from "./limits";
import type { Paging } from "./parse-query";
import { FALSE, type Operand, TRUE, type TreePlan, leaf } from "./plan";
import { isRecord } from "./typed";
import { keyOperand } from "./validate-change";

/** The longest parent id of a tree request; the grid never opens a row with a longer id. */
const MAX_PARENT_ID_LENGTH = 1024;

type TreeContext = { map: Pick<ColumnMap, "parentKey" | "tieBreaker">; limits: ResolvedLimits; paging: Paging; capabilities?: AdapterCapabilities | undefined };

/** NUL and a lone surrogate: a PostgreSQL text holds neither, and refuses the statement that binds one. */
const UNSTORABLE = /[\0\p{Cs}]/u;

/** The operand of a row id on the primary key or the parent key, or `null` when no stored key can equal it. */
export function treeKeyOperand(column: PlanColumn, id: string, limits: ResolvedLimits): Operand | null {
  if (id === "" || UNSTORABLE.test(id) || (column.native === "enum" && !column.choices?.includes(id))) return null;
  const operand = keyOperand(column, id, { ...limits, maxValueLength: MAX_PARENT_ID_LENGTH });
  return typeof operand === "string" ? null : operand;
}

/** The list that the `tree` of a request names, or `undefined` without one. `parseRows` adds the filter. */
export function parseTree(tree: unknown, groupBy: unknown, ctx: TreeContext): Omit<TreePlan, "match"> | undefined {
  if (tree === undefined || tree === null) return undefined;
  const parent = ctx.map.parentKey;
  if (!parent) throw new QueryError("unsupported", ["tree"], "set parentKey on the column that holds the parent id, or answer a tree request in your own handler");
  if (ctx.paging === "cursor") throw new QueryError("unsupported", ["tree"], "cursor paging cannot answer a tree request; use page paging");
  if (ctx.capabilities && !ctx.capabilities.groupBy) throw new QueryError("unsupported", ["tree"], "the adapter does not count children; with createSupabaseGridQuery, set `rpc` to the table's grid function");
  if (!isRecord(tree) || !Object.hasOwn(tree, "parentId")) throw new QueryError("invalid-request", ["tree"]);
  const grouped = groupBy !== undefined && groupBy !== null && !(Array.isArray(groupBy) && groupBy.length === 0);
  if (grouped) throw new QueryError("invalid-request", ["tree"], "a request groups rows or reads a tree, not both; send groupBy or tree");
  const [key] = ctx.map.tieBreaker;
  const id = tree["parentId"];
  // The grid reads a stored `''` as no parent, so `keepBlankText` does not count here.
  if (id === null) return { key, parent, list: leaf({ ...parent, keepBlankText: false }, { k: "blank", negate: false }), scope: TRUE };
  if (typeof id !== "string" || id === "" || id.length > MAX_PARENT_ID_LENGTH) throw new QueryError("invalid-value", ["tree", "parentId"]);
  const value = treeKeyOperand(parent, id, ctx.limits);
  return { key, parent, list: value ? leaf(parent, { k: "ids", values: [value], negate: false }) : FALSE, scope: TRUE };
}
