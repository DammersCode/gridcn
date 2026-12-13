import { resolveCustomFilterOperators, resolveFilterMatchCase } from "../cell-types/capabilities";
import { groupChildren, isFilterGroup } from "../sort-filter/filter-tree";
import type { CellType, FilterGroup, FilterNode, FilterSpec } from "../types";
import type { AnyColumnDef } from "./types";

function optionalValue(column: AnyColumnDef | undefined, cellTypes: Record<string, CellType>, operator: string): boolean {
  const custom = column && resolveCustomFilterOperators(column, column.type ? cellTypes[column.type] : undefined).get(operator);
  return custom !== undefined && (custom.requiresValue === false || custom.input === "none");
}

const holds = (on: boolean, flag: unknown, onValue: unknown): boolean => (on ? flag === onValue : flag === undefined);

/**
 * Sets `matchCase: true` on each filter row of a column whose filters respect letter case, and `requiresValue: false` on each row
 * whose custom operator needs no value; drops both on every other row. Returns `nodes` when nothing changes.
 */
export function withFilterFlags(nodes: FilterNode[], columns: readonly AnyColumnDef[], cellTypes: Record<string, CellType>): FilterNode[] {
  if (nodes.length === 0) return nodes;
  const byId = new Map(columns.map((column) => [column.id, column] as const));
  const mark = (spec: FilterSpec): FilterSpec => {
    const column = byId.get(spec.columnId);
    const matchCase = resolveFilterMatchCase(column, cellTypes);
    const optional = optionalValue(column, cellTypes, spec.operator);
    if (holds(matchCase, spec.matchCase, true) && holds(optional, spec.requiresValue, false)) return spec;
    const { matchCase: _case, requiresValue: _value, ...rest } = spec;
    return { ...rest, ...(matchCase ? { matchCase: true } : null), ...(optional ? { requiresValue: false } : null) };
  };
  const walk = (list: FilterNode[]): FilterNode[] => {
    let changed = false;
    const next = list.map((node) => {
      const marked = isFilterGroup(node) ? markGroup(node, walk) : mark(node);
      if (marked !== node) changed = true;
      return marked;
    });
    return changed ? next : list;
  };
  return walk(nodes);
}

function markGroup(group: FilterGroup, walk: (list: FilterNode[]) => FilterNode[]): FilterNode {
  const children = groupChildren(group);
  const marked = walk(children);
  return marked === children ? group : { ...group, filters: marked };
}
