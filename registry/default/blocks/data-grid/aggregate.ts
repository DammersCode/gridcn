import type { AggregateReducer } from "./group-types";

export type { AggregateReducer, AggregateSpecs } from "./group-types";

/** Whether `count` counts a value: anything but `null`, `undefined`, `""`, and an empty array. */
export const isCounted = (value: unknown): boolean => value !== null && value !== undefined && value !== "" && !(Array.isArray(value) && value.length === 0);

/** The number a reducer reads from `value`: a finite number, or for `min` and `max` also the time of a valid `Date`. */
function readNumber(reducer: string, value: unknown): number | undefined {
  if (typeof value === "number") return Number.isFinite(value) ? value : undefined;
  if (value instanceof Date && (reducer === "min" || reducer === "max")) {
    const time = value.getTime();
    return Number.isNaN(time) ? undefined : time;
  }
  return undefined;
}

/** Reduces the `value` of each of `rows` like {@link aggregateValues}, without building an array for a named reducer. */
export function aggregateRows<TData = unknown>(reducer: AggregateReducer<TData>, rows: readonly number[], value: (row: number) => unknown, rowAt?: (row: number) => unknown): unknown {
  if (typeof reducer === "function") return reducer(rows.map((row) => value(row)), rows.map((row) => rowAt?.(row) as TData));
  let counted = 0;
  let total = 0;
  let min = Infinity;
  let max = -Infinity;
  let dates = false;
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
    if (n < min) min = n;
    if (n > max) max = n;
    if (v instanceof Date) dates = true;
  }
  return finish(reducer, counted, total, min, max, dates);
}

/**
 * Reduces `values` (one per source row, in row order) with `reducer`. `count` counts values that are
 * not `null`, `undefined`, `""`, or an empty array. `sum`, `avg`, `min`, and `max` read finite numbers and skip the rest; `min` and `max` also read a valid `Date` and give a `Date`.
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
  let dates = false;
  for (const value of values) {
    const n = readNumber(reducer, value);
    if (n === undefined) continue;
    counted++;
    total += n;
    if (n < min) min = n;
    if (n > max) max = n;
    if (value instanceof Date) dates = true;
  }
  return finish(reducer, counted, total, min, max, dates);
}

function finish(reducer: string, counted: number, total: number, min: number, max: number, dates: boolean): unknown {
  if (reducer === "count") return counted;
  if (counted === 0) return null;
  switch (reducer) {
    case "sum":
      return total;
    case "avg":
      return total / counted;
    case "min":
      return dates ? new Date(min) : min;
    case "max":
      return dates ? new Date(max) : max;
    default:
      return null;
  }
}
