import { sortCollator } from "./sort-collator";

// A value of another type that would throw (a symbol, a null-prototype object, a bigint beside a number) gives NaN, which hands the pair to the text order.

/** The built-in `number` cell type's `compare`; the keyed sort recognizes a column that uses it by identity. */
export function compareNumbers(a: number | null, b: number | null): number {
  if (a == null && b == null) return 0;
  if (a == null) return -1;
  if (b == null) return 1;
  try {
    // the sign, not the difference: -5 - -Infinity is Infinity, which the sort reads as unordered
    return Math.sign(a - b);
  } catch {
    return NaN;
  }
}

/** The built-in `text` cell type's `compare`; the keyed sort recognizes a column that uses it by identity. */
export function compareLocaleText(a: string, b: string): number {
  if (typeof a !== "string" || typeof b !== "string") return NaN;
  return sortCollator().compare(a, b);
}

/** The built-in `date` cell type's `compare`; ISO date strings order by code unit. */
export function compareIsoDates(a: string | null, b: string | null): number {
  if (a == null && b == null) return 0;
  if (a == null) return -1;
  if (b == null) return 1;
  try {
    return a < b ? -1 : a > b ? 1 : 0;
  } catch {
    return NaN;
  }
}

/** The built-in `checkbox` cell type's `compare`; `false` orders before `true`. */
export function compareChecked(a: unknown, b: unknown): number {
  try {
    return Number(a) - Number(b);
  } catch {
    return NaN;
  }
}
