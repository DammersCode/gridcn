import type { FilterGroup, FilterJoinOperator, FilterNode, FilterSpec } from "../types";
import { stripDiacritics } from "./strip-diacritics";

/** Deepest group nesting a filter tree can have: a group (1) holds at most one more group (2). */
export const MAX_FILTER_GROUP_DEPTH = 2;

/** Most sort entries that URL state restores and `parseServerSpec` accepts by default. */
export const MAX_SPEC_SORTS = 64;

/** Longest search text that URL state and saved views restore and `parseServerSpec` accepts by default. */
export const MAX_SPEC_SEARCH_LENGTH = 500;

const orRoots = new WeakMap<readonly FilterNode[], FilterNode[]>();

/** The tree to evaluate for a root join: `"or"` over two or more entries is one `or` group, any other input is returned as is. The wrapper keeps its identity per list. */
export function withRootJoin(filters: FilterNode[], join: FilterJoinOperator | undefined): FilterNode[];
export function withRootJoin(filters: readonly FilterNode[], join: FilterJoinOperator | undefined): readonly FilterNode[];
export function withRootJoin(filters: readonly FilterNode[], join: FilterJoinOperator | undefined): readonly FilterNode[] {
  if (join !== "or" || filters.length < 2) return filters;
  let wrapped = orRoots.get(filters);
  // the public FilterGroup.filters is mutable; the wrapper never writes to it, and a copy would break the per-list identity
  if (!wrapped) orRoots.set(filters, (wrapped = [{ join: "or", filters: filters as FilterNode[] }]));
  return wrapped;
}

const TEXT_VALUE_OPERATORS: ReadonlySet<string> = new Set(["contains", "notContains", "equals", "notEquals", "startsWith", "endsWith", "gt", "gte", "lt", "lte"]);

/**
 * Whether a filter that takes a value has none yet: `""` or only accent marks (U+0300 to U+036F), an empty list, or a range with two empty bounds.
 * The grid ignores such a filter until it gets a value. `parseServerSpec` and the query layer ignore `""`, text of only
 * those marks, `[]` and `["", ""]`. For a value that is not text, or a list or range that is not an array, `parseServerSpec`
 * throws a `ServerSpecError`. The query layer answers `invalid-value` for a number, boolean or object value, and ignores
 * a `null` or missing one. A custom operator filter with `""`, an empty list or range, or no `value` at all is blank, unless it has `requiresValue: false`.
 */
export function hasBlankOperand(spec: FilterSpec): boolean {
  const { operator, value } = spec;
  if (operator === "isAnyOf" || operator === "isNoneOf") return !Array.isArray(value) || value.length === 0;
  if (operator === "isBetween") return !Array.isArray(value) || ((value[0] ?? "") === "" && (value[1] ?? "") === "");
  // A value of only marks U+0300 to U+036F folds to "" under ignoreDiacritics, so it is blank in every mode.
  if (TEXT_VALUE_OPERATORS.has(operator)) return typeof value !== "string" || stripDiacritics(value) === "";
  if (operator === "empty" || operator === "notEmpty" || spec.requiresValue === false) return false;
  if (value == null) return true;
  if (typeof value === "string") return stripDiacritics(value) === "";
  return Array.isArray(value) && (value.length === 0 || (value.length === 2 && value[0] === "" && value[1] === ""));
}

/** Whether a filter node is a group of filters. */
export function isFilterGroup(node: FilterNode): node is FilterGroup {
  return "filters" in node;
}

/** The children of a group; a controlled `filterState` can carry a non-array, which reads as empty. */
export function groupChildren(group: FilterGroup): FilterNode[] {
  return Array.isArray(group.filters) ? group.filters : [];
}

/** Calls `visit` for every {@link FilterSpec} row at every level. */
export function forEachFilterSpec(nodes: readonly FilterNode[], visit: (spec: FilterSpec) => void): void {
  for (const node of nodes) {
    if (isFilterGroup(node)) forEachFilterSpec(groupChildren(node), visit);
    else visit(node);
  }
}

/** Whether a filter on `columnId` narrows the rows; a filter with a blank operand does not. */
export function hasFilterOnColumn(nodes: readonly FilterNode[], columnId: string): boolean {
  return nodes.some((node) => (isFilterGroup(node) ? hasFilterOnColumn(groupChildren(node), columnId) : node.columnId === columnId && !hasBlankOperand(node)));
}

const activeLists = new WeakMap<readonly FilterNode[], readonly FilterNode[]>();

/** The tree without the filters that have a {@link hasBlankOperand blank operand}, and without the groups they leave empty; the result keeps its identity per list. */
export function activeFilters(nodes: FilterNode[]): FilterNode[];
export function activeFilters(nodes: readonly FilterNode[]): readonly FilterNode[];
export function activeFilters(nodes: readonly FilterNode[]): readonly FilterNode[] {
  let active = activeLists.get(nodes);
  if (!active) activeLists.set(nodes, (active = pruneFilterSpecs(nodes, (spec) => !hasBlankOperand(spec))));
  return active;
}

/** Whether any filter of the tree narrows the rows: one without a {@link hasBlankOperand blank operand}. */
export function hasActiveFilters(nodes: readonly FilterNode[]): boolean {
  return nodes.some((node) => (isFilterGroup(node) ? hasActiveFilters(groupChildren(node)) : !hasBlankOperand(node)));
}

/** The number of single filters in a filter tree; groups do not count. */
export function countFilterSpecs(nodes: readonly FilterNode[]): number {
  let count = 0;
  forEachFilterSpec(nodes, () => (count += 1));
  return count;
}

/**
 * Keeps the rows `keep` accepts at every level and drops groups left empty. Returns the input array
 * itself when nothing changes, so a stable tree stays a stable reference. With `dropLossyNegated`, a negated group that loses any descendant goes whole, because fewer terms inside a negation match other rows.
 */
export function pruneFilterSpecs(nodes: FilterNode[], keep: (spec: FilterSpec) => boolean, dropLossyNegated?: boolean): FilterNode[];
export function pruneFilterSpecs(nodes: readonly FilterNode[], keep: (spec: FilterSpec) => boolean, dropLossyNegated?: boolean): readonly FilterNode[];
export function pruneFilterSpecs(nodes: readonly FilterNode[], keep: (spec: FilterSpec) => boolean, dropLossyNegated = false): readonly FilterNode[] {
  let changed = false;
  const next: FilterNode[] = [];
  for (const node of nodes) {
    if (!isFilterGroup(node)) {
      if (keep(node)) next.push(node);
      else changed = true;
      continue;
    }
    const children = groupChildren(node);
    const kept = pruneFilterSpecs(children, keep, dropLossyNegated);
    if ((kept.length === 0 && children.length > 0) || (dropLossyNegated && node.not === true && kept !== children)) changed = true;
    else if (kept !== children) {
      next.push({ ...node, filters: kept });
      changed = true;
    } else next.push(node);
  }
  return changed ? next : nodes;
}
