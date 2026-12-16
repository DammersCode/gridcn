import type { AnyColumnDef, CellType, ColumnFilter, CustomFilterOperator, DataGridReadState, FilterNode, FilterValue } from "@/registry/default/blocks/data-grid/data-grid";
import { displayText, filterOperatorInput, hasBlankOperand, isFilterGroup, resolveCustomFilterOperators, makeFilterPredicate, pruneFilterSpecs, reportCallbackErrorOnce, rowAccessorFor, sortCollator, toSafeText, withSortLocale } from "@/registry/default/blocks/data-grid/data-grid-sdk";

export const DISTINCT_VALUES_CAP = 100_000;

/** `key` is the text the matcher groups by (lowercased unless the column's `filter.matchCase`); `text` is the first-seen original text a filter entry stores. */
export type DistinctValue = { key: string; text: string; label: string; count: number };

export type DistinctValues = { values: DistinctValue[]; capped: boolean; hasHoles: boolean };

export type DistinctValuesInput = Pick<DataGridReadState, "data" | "columns" | "cellTypes" | "filterState"> & { filterMode?: "client" | "server" | undefined; filterJoin?: "and" | "or" | undefined; sortLocale?: string | undefined };

/** The filters that narrow a column's value list: every top-level entry but its own set filter. Under a root `"or"` no entry narrows, because an `or` list only widens. */
export function narrowingFilters(state: { filterState: readonly FilterNode[]; filterJoin?: "and" | "or" | undefined }, columnId: string, custom?: ReadonlyMap<string, CustomFilterOperator>): FilterNode[] {
  return state.filterJoin === "or" ? [] : pruneFilterSpecs(state.filterState, (filter) => !hasBlankOperand(filter)).filter((node) => !isOwnSetFilter(node, columnId, custom));
}

/** A top-level set row of the column: `isAnyOf`, `isNoneOf`, or a registered custom operator with `input: "list"`. */
export const isOwnSetFilter = (node: FilterNode, columnId: string, custom?: ReadonlyMap<string, CustomFilterOperator>) =>
  !isFilterGroup(node) && node.columnId === columnId && filterOperatorInput(node.operator, custom) === "list";

/** The custom operators of `column` as the set-row check reads them. */
export const customOperatorsOf = (column: AnyColumnDef | undefined, cellTypes: Record<string, CellType>) =>
  column ? resolveCustomFilterOperators(column, column.type ? cellTypes[column.type] : undefined) : undefined;

function labelFor(cellType: CellType | undefined, raw: unknown, options: unknown): string {
  if (!cellType) return toSafeText(raw);
  try {
    return toSafeText(displayText(cellType, raw, options));
  } catch (error) {
    reportCallbackErrorOnce(cellType.toDisplayText ?? cellType.toText, "toText", "a cell type's toText threw, so the raw value is shown:", error, "[data-grid-toolbar]");
    return toSafeText(raw);
  }
}

/**
 * Counts the distinct values of `columnId`, grouped by the lowercased text the filter matcher sees.
 * Rows count when they pass every other top-level node; the column's own top-level set rows never
 * hide its own values, and a set row of the column inside a group counts as any other filter. Lazy holes are skipped and reported as `hasHoles`. Past {@link DISTINCT_VALUES_CAP} keys,
 * new keys stop counting and `capped` is set. A custom list row also stays out of the count unless `excludeCustomLists` is `false` (the header filter, which does not write that row).
 */
export function distinctColumnValues(state: DistinctValuesInput, columnId: string, excludeCustomLists = true): DistinctValues {
  return withSortLocale(state.sortLocale, () => collectDistinctValues(state, columnId, excludeCustomLists));
}

function collectDistinctValues(state: DistinctValuesInput, columnId: string, excludeCustomLists: boolean): DistinctValues {
  const column = state.columns.find((c) => c.id === columnId);
  if (!column) return { values: [], capped: false, hasHoles: false };
  const { data } = state;
  const accessor = rowAccessorFor(state.columns, data, state.cellTypes);
  const custom = excludeCustomLists ? customOperatorsOf(column, state.cellTypes) : undefined;
  const passes = makeFilterPredicate(accessor, state.filterMode === "server" ? [] : narrowingFilters(state, columnId, custom));

  const matchCase = accessor.filterMatchCase?.(columnId) ?? false;
  const cellType = column.type ? state.cellTypes[column.type] : undefined;
  const setValues = columnSetValues(column, state.cellTypes);
  if (setValues) {
    const entriesAt = (row: number): readonly FilterValue[] => {
      try {
        return setValues(accessor.getValue?.(row, columnId), column.options);
      } catch (error) {
        reportCallbackErrorOnce(setValues, "setValues", "setValues threw:", error, "[data-grid-toolbar]");
        return [];
      }
    };
    return collectSetEntries(data, passes, entriesAt, matchCase, column.filter?.compare ?? cellType?.filter?.compare);
  }
  const groups = new Map<string, { row: number; text: string; count: number }>();
  let capped = false;
  let hasHoles = false;
  for (let row = 0; row < data.length; row++) {
    if (data[row] === undefined) {
      hasHoles = true;
      continue;
    }
    if (!passes(row)) continue;
    const text = accessor.getText(row, columnId);
    const key = matchCase ? text : text.toLowerCase();
    const group = groups.get(key);
    if (group) group.count++;
    else if (groups.size < DISTINCT_VALUES_CAP) groups.set(key, { row, text, count: 1 });
    else capped = true;
  }

  const values: (DistinctValue & { row: number })[] = [];
  for (const [key, { row, text, count }] of groups) {
    values.push({ key, text, label: labelFor(cellType, accessor.getValue?.(row, columnId), column.options), count, row });
  }
  const compare = accessor.compare?.(columnId);
  values.sort(compare ? (a, b) => compare(a.row, b.row) : (a, b) => sortCollator().compare(a.label, b.label));
  return { values: values.map(({ key, text, label, count }) => ({ key, text, label, count })), capped, hasHoles };
}

// Array.isArray narrows to any[]; this keeps the element type of the declared array
const isList: (value: unknown) => value is readonly unknown[] = Array.isArray;

/** A throw or a non-array result reads as no entries, so the row counts as one blank. */
function safeEntriesAt(entriesAt: (row: number) => readonly FilterValue[], row: number): readonly FilterValue[] {
  try {
    const entries = entriesAt(row);
    return isList(entries) ? entries : [];
  } catch {
    return [];
  }
}

/** {@link collectDistinctValues} for a column with `setValues`: one key per entry, counted once per row. */
function collectSetEntries(
  data: readonly unknown[],
  passes: (row: number) => boolean,
  entriesAt: (row: number) => readonly FilterValue[],
  matchCase: boolean,
  compare: ((text: string, bound: string) => number) | undefined,
): DistinctValues {
  const groups = new Map<string, DistinctValue>();
  let capped = false;
  let hasHoles = false;
  const add = (key: string, text: string, label: string) => {
    const group = groups.get(key);
    if (group) group.count++;
    else if (groups.size < DISTINCT_VALUES_CAP) groups.set(key, { key, text, label, count: 1 });
    else capped = true;
  };
  for (let row = 0; row < data.length; row++) {
    if (data[row] === undefined) {
      hasHoles = true;
      continue;
    }
    if (!passes(row)) continue;
    const entries = safeEntriesAt(entriesAt, row);
    if (entries.length === 0) add("", "", "");
    // A single entry needs no duplicate check; most cells hold one.
    const seen = entries.length > 1 ? new Set<string>() : undefined;
    for (const entry of entries) {
      const text = toSafeText(entry?.value);
      const key = matchCase ? text : text.toLowerCase();
      if (seen?.has(key)) continue;
      seen?.add(key);
      add(key, text, toSafeText(entry?.label) || text);
    }
  }
  const byLabel = (a: DistinctValue, b: DistinctValue) => sortCollator().compare(a.label, b.label);
  const values = [...groups.values()];
  values.sort(compare ? (a, b) => {
    try {
      const order = compare(a.text, b.text);
      return Number.isNaN(order) ? byLabel(a, b) : order;
    } catch (error) {
      reportCallbackErrorOnce(compare, "filter.compare", "filter.compare threw:", error, "[data-grid-toolbar]");
      return byLabel(a, b);
    }
  } : byLabel);
  return { values, capped, hasHoles };
}

/** The column's `filter.setValues`, else its cell type's. */
export const columnSetValues = (column: AnyColumnDef, cellTypes: Record<string, CellType>): ColumnFilter["setValues"] =>
  column.filter?.setValues ?? (column.type ? cellTypes[column.type]?.filter?.setValues : undefined);

/** The column's `filter.matchCase`, else its cell type's; `false` by default. */
export const columnMatchCase = (column: AnyColumnDef, cellTypes: Record<string, CellType>): boolean =>
  column.filter?.matchCase ?? (column.type ? cellTypes[column.type]?.filter?.matchCase : undefined) ?? false;
