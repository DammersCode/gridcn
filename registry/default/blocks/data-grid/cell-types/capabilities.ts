import type { ComponentType } from "react";
import type { AnyColumnDef } from "../store/types";
import { DEFAULT_LABELS, type DataGridLabels } from "../labels";
import type { CellValidateContext } from "../validation/validate-context";
import type { BuiltInFilterOperator, CellType, CellTypeValueInput, CustomFilterOperator, FilterOperator, FilterOperatorInput, FilterSpec, FilterValueInputProps } from "../types";
import { isBuiltInOperator } from "../sort-filter/matches-filter";
import { reportColumnOnce } from "../store/write-ack";
import { composeValidate, lonelyContext, withIssueJoin, type CellValidate } from "../validation/validate-cell";

type TypeValidateContext = CellValidateContext & { options: unknown; labels: DataGridLabels };
import { withValidateMany } from "../validation/validate-batch";

/** The operators of text columns: `text`, `longText`, `url`, and untyped. */
export const TEXT_FILTER_OPERATORS: readonly BuiltInFilterOperator[] = [
  "contains",
  "notContains",
  "equals",
  "notEquals",
  "startsWith",
  "endsWith",
  "empty",
  "notEmpty",
];

/** Set-membership operators (`isAnyOf`, `isNoneOf`). */
export const SET_FILTER_OPERATORS: readonly BuiltInFilterOperator[] = ["isAnyOf", "isNoneOf"];

/** Comparison operators added only for orderable types (gt/lt only for number/date). */
export const COMPARISON_FILTER_OPERATORS: readonly BuiltInFilterOperator[] = ["gt", "gte", "lt", "lte", "isBetween"];

const EQUALITY_FILTER_OPERATORS: readonly BuiltInFilterOperator[] = ["equals", "notEquals"];
const BLANK_FILTER_OPERATORS: readonly BuiltInFilterOperator[] = ["empty", "notEmpty"];

/**
 * The operator list for a type name whose cell type declares no `filter.operators`: number and date
 * get equality, comparison, blank, and set operators; select gets equality, blank, and set operators;
 * checkbox gets equality and blank operators; text and an untyped column get text and set operators;
 * any other name gets the text operators.
 */
export function operatorsForColumnType(columnType: string | undefined): BuiltInFilterOperator[] {
  if (columnType === "number" || columnType === "date") return [...EQUALITY_FILTER_OPERATORS, ...COMPARISON_FILTER_OPERATORS, ...BLANK_FILTER_OPERATORS, ...SET_FILTER_OPERATORS];
  if (columnType === "select") return [...EQUALITY_FILTER_OPERATORS, ...BLANK_FILTER_OPERATORS, ...SET_FILTER_OPERATORS];
  if (columnType === "checkbox") return [...EQUALITY_FILTER_OPERATORS, ...BLANK_FILTER_OPERATORS];
  if (columnType === "text" || columnType === undefined) return [...TEXT_FILTER_OPERATORS, ...SET_FILTER_OPERATORS];
  return [...TEXT_FILTER_OPERATORS];
}

/** `column.filter.operators ?? cellType.filter.operators ??` the type-name default. */
export function resolveFilterOperators<TData = unknown, TValue = unknown, TOptions = unknown>(
  column: AnyColumnDef,
  cellType: CellType<TData, TValue, TOptions> | undefined,
): readonly FilterOperator[] {
  const declared = column.filter?.operators ?? cellType?.filter?.operators;
  // the every() guard proves strings, but the narrowing does not reach the array type
  if (declared) return declared.every((operator) => typeof operator === "string") ? declared : declared.map((operator) => (typeof operator === "string" ? operator : operator.id));
  return operatorsForColumnType(column.type);
}

const typeOf = (column: AnyColumnDef, cellTypes: Record<string, CellType> | undefined) => (column.type ? cellTypes?.[column.type] : undefined);

/** Whether the column's filters respect letter case: `column.filter.matchCase ?? cellType.filter.matchCase ?? false`; `false` for no column. */
export function resolveFilterMatchCase(column: AnyColumnDef | undefined, cellTypes: Record<string, CellType> | undefined): boolean {
  return column ? (column.filter?.matchCase ?? typeOf(column, cellTypes)?.filter?.matchCase ?? false) : false;
}

/**
 * The `filter.match` that evaluates `operator`: the column's, else its cell type's. A `match` sees
 * `isAnyOf` and `isNoneOf` only when its own `filter` lists them in `operators`; otherwise the built-in
 * set match evaluates them on the cell text, the same text the header filter lists.
 */
export function resolveFilterMatch(
  column: AnyColumnDef | undefined,
  cellTypes: Record<string, CellType> | undefined,
  operator: FilterOperator,
  errorScope?: object,
): ((value: unknown, filter: FilterSpec) => boolean) | undefined {
  if (!column) return undefined;
  const owner = column.filter?.match ? column.filter : typeOf(column, cellTypes)?.filter;
  if (!owner?.match) return undefined;
  if (SET_FILTER_OPERATORS.includes(operator as BuiltInFilterOperator) && !owner.operators?.includes(operator as BuiltInFilterOperator)) return undefined; // custom operators are plain strings; this is the built-in subset check
  const { match } = owner;
  // reports on the grid or on `match` itself, since this wrapper is new for each view build
  return (value, filter) => {
    try {
      return match(value, filter, column.options);
    } catch (error) {
      reportColumnOnce(errorScope, match, column.id, "filter.match", error);
      return false;
    }
  };
}

/** The custom operators a column registers in `filter.operators` (or its cell type does), by id; a built-in id never shadows. */
export function resolveCustomFilterOperators<TData = unknown, TValue = unknown, TOptions = unknown>(
  column: AnyColumnDef,
  cellType: CellType<TData, TValue, TOptions> | undefined,
): ReadonlyMap<string, CustomFilterOperator> {
  const custom = new Map<string, CustomFilterOperator>();
  for (const operator of column.filter?.operators ?? cellType?.filter?.operators ?? []) {
    if (typeof operator !== "string" && !isBuiltInOperator(operator.id) && !custom.has(operator.id)) custom.set(operator.id, operator);
  }
  return custom;
}

/** The value shape of `operator`: built-ins by name, a custom operator by its `input` (default `"single"`). */
export function filterOperatorInput(operator: FilterOperator, custom?: ReadonlyMap<string, CustomFilterOperator>): FilterOperatorInput {
  if (operator === "empty" || operator === "notEmpty") return "none";
  if (operator === "isBetween") return "range";
  if (operator === "isAnyOf" || operator === "isNoneOf") return "list";
  return custom?.get(operator)?.input ?? "single";
}

/** Whether the column is filterable and offers a set operator, which is what the header filter needs. */
export function offersSetFilter(column: AnyColumnDef, cellType: CellType | undefined): boolean {
  if (column.filterable === false) return false;
  const operators = resolveFilterOperators(column, cellType);
  return SET_FILTER_OPERATORS.some((operator) => operators.includes(operator));
}

/** The filter row's value widget: `column.filter.valueInput ?? cellType.filter.valueInput`, else the type-name default. */
export function resolveFilterValueInput<TData = unknown, TValue = unknown, TOptions = unknown>(
  column: AnyColumnDef,
  cellType: CellType<TData, TValue, TOptions> | undefined,
): CellTypeValueInput | ComponentType<FilterValueInputProps> {
  const declared = column.filter?.valueInput ?? cellType?.filter?.valueInput;
  if (declared) return declared;
  if (column.type === "number" || column.type === "date") return column.type;
  if (column.type === "checkbox") return "boolean";
  if (column.type === "select") return "choices";
  return "text";
}

const boundTypeValidates = new WeakMap<AnyColumnDef, { source: unknown; columnSource: unknown; labels: DataGridLabels | undefined; bound: CellValidate }>();

/**
 * The validator every validation path uses: a function-form type `validate` runs first, then the
 * column's own `validate`, so a column rule keeps the type's bound (the `longText` `maxLength`).
 * A Standard Schema type `validate` applies only to a column without its own.
 * Generic over the cell type's params so a specialized `CellType<TData, TValue, TOptions>`
 * is accepted without an erasure cast.
 */
export function resolveColumnValidate<TData = unknown, TValue = unknown, TOptions = unknown>(
  column: AnyColumnDef,
  cellType?: CellType<TData, TValue, TOptions>,
  labels?: DataGridLabels,
): CellValidate {
  const base = labels ? withIssueJoin(resolveBaseValidate(column, cellType, labels), labels.grid.validationIssues) : resolveBaseValidate(column, cellType);
  const many = column.validateMany;
  if (!many) return base;
  const cached = manyValidates.get(column);
  if (cached && cached.base === base && cached.many === many) return cached.bound;
  const bound = withValidateMany(base, many);
  manyValidates.set(column, { base, many, bound });
  return bound;
}

const manyValidates = new WeakMap<AnyColumnDef, { base: CellValidate; many: unknown; bound: CellValidate }>();

function resolveBaseValidate<TData, TValue, TOptions>(column: AnyColumnDef, cellType?: CellType<TData, TValue, TOptions>, labels?: DataGridLabels): CellValidate {
  const typeValidate = cellType?.validate;
  if (typeof typeValidate !== "function") return column.validate ?? typeValidate;
  const cached = boundTypeValidates.get(column);
  if (cached?.source === typeValidate && cached.columnSource === column.validate && cached.labels === labels) return cached.bound;
  // validation always receives the cell's own value, so the TValue-narrowed function takes the unknown-input form
  const run = typeValidate as (value: unknown, row: unknown, ctx: TypeValidateContext) => string | null;
  // one extended ctx per write and column, as the plain ctx is
  const typeContexts = new WeakMap<CellValidateContext, TypeValidateContext>();
  const typeBound = (value: unknown, row: unknown, ctx: CellValidateContext = lonelyContext(row, value)) => {
    let typeCtx = typeContexts.get(ctx);
    if (!typeCtx) typeContexts.set(ctx, (typeCtx = { ...ctx, options: column.options, labels: labels ?? DEFAULT_LABELS }));
    return run(value, row, typeCtx);
  };
  const bound = column.validate ? composeValidate(typeBound, column.validate) : typeBound;
  boundTypeValidates.set(column, { source: typeValidate, columnSource: column.validate, labels, bound });
  return bound;
}
