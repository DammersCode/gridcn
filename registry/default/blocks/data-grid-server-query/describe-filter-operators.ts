import { type ColumnMap, type ColumnOperator, mapOf } from "./column-map";

/** The name of a filter operator that the grid ships with. */
export type BuiltInOperatorName =
  | "contains" | "notContains" | "equals" | "notEquals" | "startsWith" | "endsWith" | "empty" | "notEmpty"
  | "gt" | "gte" | "lt" | "lte" | "isBetween" | "isAnyOf" | "isNoneOf";

/** What the client can offer for one column. */
export type ColumnDescriptor = {
  operators: (BuiltInOperatorName | ColumnOperator)[];
  filterable: boolean;
  sortable: boolean;
};

/** Serializable; the columns the client sees, by id. */
export type ColumnMapDescriptor = Record<string, ColumnDescriptor>;

const TEXT: readonly BuiltInOperatorName[] = ["contains", "notContains", "equals", "notEquals", "startsWith", "endsWith", "empty", "notEmpty"];
const COMPARISON: readonly BuiltInOperatorName[] = ["gt", "gte", "lt", "lte", "isBetween"];
const SET: readonly BuiltInOperatorName[] = ["isAnyOf", "isNoneOf"];
const EQUALITY: readonly BuiltInOperatorName[] = ["equals", "notEquals"];
const BLANK: readonly BuiltInOperatorName[] = ["empty", "notEmpty"];
/** Operators that compare text, so a number, date, or checkbox column refuses them. */
export const TEXT_ONLY = new Set<string>(["contains", "notContains", "startsWith", "endsWith"]);
/** Operators that order values, so a checkbox, select, or native column refuses them. */
export const ORDERING = new Set<string>(COMPARISON);
const CELL_TYPES = new Set(["text", "url", "longText", "number", "checkbox", "select", "date"]);

/** The operator list the client defaults to for a cell-type name (`operatorsForColumnType`). */
export function defaultOperatorsFor(typeName: string): BuiltInOperatorName[] {
  if (typeName === "number" || typeName === "date") return [...EQUALITY, ...COMPARISON, ...BLANK, ...SET];
  if (typeName === "select") return [...EQUALITY, ...BLANK, ...SET];
  if (typeName === "checkbox") return [...EQUALITY, ...BLANK];
  if (typeName === "text") return [...TEXT, ...SET];
  return [...TEXT];
}

/**
 * Lists, for each column the client sees, the operators the server accepts. Pass an entry's `operators` as
 * `ColumnDef.filter.operators`, so the filter UI offers nothing the server refuses.
 */
export function describeFilterOperators(columns: ColumnMap): ColumnMapDescriptor {
  const out: ColumnMapDescriptor = {};
  for (const column of mapOf(columns).visible) {
    const typeName = CELL_TYPES.has(column.type) ? column.type : column.kind;
    const operators = defaultOperatorsFor(typeName).filter((operator) => {
      if ((column.kind === "number" || column.kind === "date" || column.kind === "checkbox") && TEXT_ONLY.has(operator)) return false;
      if ((column.kind === "checkbox" || column.kind === "select" || column.native !== undefined) && ORDERING.has(operator)) return false;
      return true;
    });
    const value: ColumnDescriptor = { operators: [...operators, ...column.operators.values()], filterable: column.filterable, sortable: column.sortable };
    // A plain assignment to `__proto__` sets the prototype instead of the column's key.
    Object.defineProperty(out, column.id, { value, enumerable: true, writable: true, configurable: true });
  }
  return out;
}
