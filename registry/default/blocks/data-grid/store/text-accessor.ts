import type { CellType } from "../types";
import { defaultCompareText, type CellAccessor } from "../sort-filter";
import { builtinKeyPlan } from "../sort-filter/builtin-sort-keys";
import { EMPTY_SORT_VALUE, type SortKeyReader } from "../sort-filter/keyed-sort";
import { untypedSort } from "../sort-filter/untyped-sort";
import { resolveCustomFilterOperators, resolveFilterMatch, resolveFilterMatchCase } from "../cell-types/capabilities";
import { toSafeText } from "../cell-types/safe-text";
import { reportTextThrow } from "../cell-types/display-text";
import type { AnyColumnDef } from "./types";
import { reportColumnOnce, reportOnce } from "./write-ack";

const READ_THREW = Symbol("read threw");

/**
 * The column's quick-search text function: its declared type's `toSearchText`, else its `toText`.
 * Null when the column declares no registered type; such a column searches the raw `String(value)`.
 */
function searchTextFor(column: AnyColumnDef, cellTypes: Record<string, CellType> | undefined): ((value: unknown) => string) | null {
  const cellType = column.type ? cellTypes?.[column.type] : undefined;
  const toText = cellType?.toSearchText ?? cellType?.toText;
  if (!toText) return null;
  const options = column.options;
  return (value) => {
    // a value that does not match the declared type can throw in its toText; search must not crash the view
    try {
      return toSafeText(toText(value, options));
    } catch (error) {
      reportTextThrow(toText, error);
      return toSafeText(value);
    }
  };
}

/**
 * The `CellAccessor` the view pipeline reads through. `getText` is the raw `String(value)` the
 * filter matcher, the empty check, and the default sort read; `getSearchText` is the quick-search
 * text (the declared type's `toSearchText`, else its `toText`). A column's `sortCompare` and (when
 * `cellTypes` is wired) its cell type's `compare` supply the sort comparators, so a
 * `number`/`date`/`select` column sorts by its own semantics instead of collating `String(value)` —
 * the collator segments digit runs, so it orders 1.5 before 1.25 and all negatives backwards.
 * Omitting `cellTypes` keeps the pure-text behaviour (search has no comparator). With `errorScope` (the grid's
 * `dataWrite`), a throwing column function reports once per grid and column, else once per function.
 */
export function textAccessorFor(
  columns: readonly AnyColumnDef[],
  data: readonly unknown[],
  cellTypes?: Record<string, CellType>,
  errorScope?: object,
): CellAccessor {
  const byId = new Map(columns.map((c) => [c.id, c] as const));
  const searchById = new Map(columns.map((c) => [c.id, { column: c, toSearchText: searchTextFor(c, cellTypes) }] as const));
  /**
   * Raw cell value for the view. Mirrors `getCellValue`'s precedence but returns `undefined` for a column with
   * neither accessor, since the view runs over display-only columns too; a throwing `accessorFn` gives {@link READ_THREW}.
   */
  const readCell = (column: AnyColumnDef, row: unknown): unknown => {
    const { accessorFn } = column;
    if (!accessorFn) return column.accessorKey ? (row as Record<string, unknown>)[column.accessorKey] : undefined; // accessorKey indexes the row as a record when no accessorFn is set
    try {
      return accessorFn.call(column, row);
    } catch (error) {
      reportColumnOnce(errorScope, accessorFn, column.id, "accessorFn", error);
      return READ_THREW;
    }
  };
  const rawCellValue = (column: AnyColumnDef, row: unknown): unknown => {
    const value = readCell(column, row);
    return value === READ_THREW ? undefined : value;
  };
  const accessor: CellAccessor = {
    getText(rowIndex, columnId) {
      const column = byId.get(columnId);
      const row = data[rowIndex];
      if (!column || row === undefined) return "";
      const value = rawCellValue(column, row);
      return toSafeText(value);
    },
    getSearchText(rowIndex, columnId) {
      const entry = searchById.get(columnId);
      const row = data[rowIndex];
      if (!entry || row === undefined) return "";
      const value = rawCellValue(entry.column, row);
      if (value == null) return "";
      return entry.toSearchText ? entry.toSearchText(value) : toSafeText(value);
    },
    getValue(rowIndex, columnId) {
      const column = byId.get(columnId);
      const row = data[rowIndex];
      if (!column || row === undefined) return undefined;
      return rawCellValue(column, row);
    },
    readThrows(columnId) {
      const column = byId.get(columnId);
      if (!column?.accessorFn) return undefined;
      return (rowIndex) => {
        const row = data[rowIndex];
        return row !== undefined && readCell(column, row) === READ_THREW;
      };
    },
    filterMatchCase: (columnId) => resolveFilterMatchCase(byId.get(columnId), cellTypes),
    filterMatch: (columnId, operator) => resolveFilterMatch(byId.get(columnId), cellTypes, operator, errorScope),
    errorScope,
    filterCompare(columnId) {
      const column = byId.get(columnId);
      if (!column) return undefined;
      const cellType = column.type ? cellTypes?.[column.type] : undefined;
      return column.filter?.compare ?? cellType?.filter?.compare;
    },
    customFilterMatch(columnId, operator) {
      const column = byId.get(columnId);
      if (!column) return undefined;
      const cellType = column.type ? cellTypes?.[column.type] : undefined;
      const match = resolveCustomFilterOperators(column, cellType).get(operator)?.match;
      return match && ((text, filter) => match(text, filter, column.options));
    },
  };

  // Comparator chain: `sortCompare`, else the declared type's `compare`, else the untyped sort; without either input, pure text.
  if (!cellTypes && !columns.some((c) => c.sortCompare)) return accessor;

  const declaredType = (column: AnyColumnDef) => (column.type ? cellTypes?.[column.type] : undefined);

  accessor.compare = (columnId) => {
    const column = byId.get(columnId);
    if (!column) return undefined;
    // Resolution chain: column-level sortCompare > cell-type compare > default text.
    const columnCompare = column.sortCompare;
    if (columnCompare) {
      return (a, b) => {
        const rowA = data[a];
        const rowB = data[b];
        if (rowA === undefined || rowB === undefined) return 0;
        // A zero (or NaN/throwing) result defers the pair to the default text compare — `getText`
        // is the same raw-value read the comparator itself runs through, so the tie-break is
        // consistent with the pipeline's default ordering.
        try {
          const result = columnCompare(rowA, rowB);
          if (Number.isFinite(result) && result !== 0) return result;
        } catch (error) {
          reportColumnOnce(errorScope, columnCompare, column.id, "sortCompare", error, "sortCompare threw, so the pair sorts by text:");
        }
        return defaultCompareText(accessor.getText(a, columnId), accessor.getText(b, columnId));
      };
    }
    if (column.type === undefined) return untypedSort(column.id, data, (row) => rawCellValue(column, row)).compare;
    const compare = declaredType(column)?.compare;
    if (!compare) return undefined;
    return (a, b) => {
      const rowA = data[a];
      const rowB = data[b];
      if (rowA === undefined || rowB === undefined) return 0;
      const valueA = rawCellValue(column, rowA);
      const valueB = rawCellValue(column, rowB);
      // A value that does not match the column's declared type (a number in a `text` column, a
      // string in a `number` one) makes a comparator throw or return NaN. Neither must take the grid
      // down or make the order non-transitive, so fall back to the text ordering for that pair.
      try {
        const result = compare(valueA, valueB, column.options);
        if (Number.isFinite(result)) return result;
      } catch (error) {
        reportOnce(compare, "compare", error);
      }
      return defaultCompareText(toSafeText(valueA), toSafeText(valueB));
    };
  };

  accessor.sortKeys = (columnId) => {
    const column = byId.get(columnId);
    if (!column || column.sortCompare) return undefined;
    if (column.type === undefined) return untypedSort(column.id, data, (row) => rawCellValue(column, row)).sortKeys;
    const cellType = declaredType(column);
    const plan = cellType && builtinKeyPlan(cellType, column.options);
    if (!cellType || !plan) return undefined;
    const { value: mapValue, ...rest } = plan;
    const read = (rowIndex: number) => {
      const row = data[rowIndex];
      if (row === undefined) return EMPTY_SORT_VALUE;
      const value = rawCellValue(column, row);
      return cellType.isEmpty(value) ? EMPTY_SORT_VALUE : mapValue ? mapValue(value) : value;
    };
    return { ...rest, read } as SortKeyReader; // rest plus read makes up the sort key reader
  };

  accessor.isEmpty = (rowIndex, columnId) => {
    const column = byId.get(columnId);
    const row = data[rowIndex];
    if (!column || row === undefined) return true;
    const value = rawCellValue(column, row);
    // `isEmpty` is per-type semantics (number treats 0 as non-empty); fall back to the text rule.
    const cellType = declaredType(column);
    return cellType ? cellType.isEmpty(value) : value == null || toSafeText(value) === "";
  };

  return accessor;
}
