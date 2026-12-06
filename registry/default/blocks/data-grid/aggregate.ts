import type { AggregateReducer } from "./group-types";

export type { AggregateReducer, AggregateSpecs } from "./group-types";

/** Whether `count` counts a value: anything but `null`, `undefined`, `""`, and an empty array. */
export const isCounted = (value: unknown): boolean => value !== null && value !== undefined && value !== "" && !(Array.isArray(value) && value.length === 0);

const ISO_DATE = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;

/** The number a reducer reads from `value`: a finite number, or for `min` and `max` also the time of a valid `Date` or ISO date text. */
function readNumber(reducer: string, value: unknown): number | undefined {
  if (typeof value === "number") return Number.isFinite(value) ? value : undefined;
  if (reducer !== "min" && reducer !== "max") return undefined;
  const time = value instanceof Date ? value.getTime() : typeof value === "string" && ISO_DATE.test(value) ? Date.parse(value) : NaN;
  return Number.isNaN(time) ? undefined : time;
}

/** Reduces the `value` of each of `rows` like {@link aggregateValues}, without building an array for a named reducer. */
export function aggregateRows<TData = unknown>(reducer: AggregateReducer<TData>, rows: readonly number[], value: (row: number) => unknown, rowAt?: (row: number) => unknown): unknown {
  if (typeof reducer === "function") return reducer(rows.map((row) => value(row)), rows.map((row) => rowAt?.(row) as TData)); // the store's rows are erased; without rowAt the entries are undefined, which TData does not show
  let counted = 0;
  let total = 0;
  let min = Infinity;
  let max = -Infinity;
  let minValue: unknown;
  let maxValue: unknown;
  for (const row of rows) {
    const v = value(row);
    if (reducer === "count") {
      if (isCounted(v)) counted++;
      continue;
    }
    const n = readNumber(reducer, v);
    if (n === undefined) continue;
    counted++;
    total += n;
    if (n < min) [min, minValue] = [n, v];
    if (n > max) [max, maxValue] = [n, v];
  }
  return finish(reducer, counted, total, minValue, maxValue);
}

/** The number a named `reducer` reads from `value`, NaN when it reads none; `count` reads 1 from a counted value. */
export function aggregateNumber(reducer: Extract<AggregateReducer, string>, value: unknown): number {
  if (reducer === "count") return isCounted(value) ? 1 : Number.NaN;
  return readNumber(reducer, value) ?? Number.NaN;
}

/**
 * Reduces like {@link aggregateRows} over the data indexes `rows`, from `numbers` (by data index, see {@link aggregateNumber}).
 * `value` reads the original value a `min` or `max` gives. The same order and comparisons give the same result to the last bit.
 */
export function aggregateNumbers(reducer: Extract<AggregateReducer, string>, rows: readonly number[], numbers: Float64Array, value: (row: number) => unknown): unknown {
  let counted = 0;
  let total = 0;
  let min = Infinity;
  let max = -Infinity;
  let minRow = -1;
  let maxRow = -1;
  for (const row of rows) {
    const n = numbers[row] ?? Number.NaN;
    if (Number.isNaN(n)) continue;
    counted++;
    total += n;
    if (n < min) [min, minRow] = [n, row];
    if (n > max) [max, maxRow] = [n, row];
  }
  return finish(reducer, counted, total, minRow < 0 ? undefined : value(minRow), maxRow < 0 ? undefined : value(maxRow));
}

/**
 * Reduces `values` (one per source row, in row order) with `reducer`. `count` counts values that are
 * not `null`, `undefined`, `""`, or an empty array. `sum`, `avg`, `min`, and `max` read finite numbers and skip the rest; `min` and `max` also read a valid `Date` or ISO date text (`2024-05-01`, `2024-05-01T10:00:00Z`) and give the earliest or latest value as it was.
 * A reducer with no counted value gives `null` (`count` gives `0`). A function receives every value and
 * its rows, empty values included, and owns its result; a function that throws throws out of this call.
 */
export function aggregateValues<TData = unknown>(reducer: AggregateReducer<TData>, values: readonly unknown[], rows: readonly TData[] = []): unknown {
  if (typeof reducer === "function") return reducer(values, rows);
  if (reducer === "count") {
    let counted = 0;
    for (const value of values) if (isCounted(value)) counted++;
    return counted;
  }
  let total = 0;
  let min = Infinity;
  let max = -Infinity;
  let counted = 0;
  let minValue: unknown;
  let maxValue: unknown;
  for (const value of values) {
    const n = readNumber(reducer, value);
    if (n === undefined) continue;
    counted++;
    total += n;
    if (n < min) [min, minValue] = [n, value];
    if (n > max) [max, maxValue] = [n, value];
  }
  return finish(reducer, counted, total, minValue, maxValue);
}

function finish(reducer: string, counted: number, total: number, min: unknown, max: unknown): unknown {
  if (reducer === "count") return counted;
  if (counted === 0) return null;
  switch (reducer) {
    case "sum":
      return total;
    case "avg":
      return total / counted;
    case "min":
      return min;
    case "max":
      return max;
    default:
      return null;
  }
}
