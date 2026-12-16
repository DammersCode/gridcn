import type { AnyColumnDef } from "./types";

/** A column whose cells hold few distinct primitive values: the distinct values, and each row's index into them. */
export type ColumnDictionary = { values: unknown[]; codes: Uint16Array };

/** Most distinct values a dictionary holds; a column with more is read cell by cell. */
export const MAX_DICTIONARY_VALUES = 4096;
/** Most cells (rows x columns) the dictionaries of one grid hold. */
export const MAX_DICTIONARY_CELLS = 12_000_000;

type Slot = { data: readonly unknown[]; byColumn: Map<AnyColumnDef, ColumnDictionary | null>; cells: number };

const slots = new WeakMap<object, Slot>();
const NEGATIVE_ZERO = Symbol("negative zero");

const isPrimitiveKey = (value: unknown): boolean => value == null || typeof value === "string" || typeof value === "boolean" || typeof value === "number";

/** The dictionary of `rowCount` cells read through `read`; null when a cell is not a primitive or more than {@link MAX_DICTIONARY_VALUES} values are distinct. */
export function buildDictionary(rowCount: number, read: (row: number) => unknown): ColumnDictionary | null {
  const codes = new Uint16Array(rowCount);
  const values: unknown[] = [];
  const codeOf = new Map<unknown, number>();
  for (let row = 0; row < rowCount; row++) {
    const value = read(row);
    if (!isPrimitiveKey(value)) return null;
    // a Map key cannot tell -0 from 0, but a cell type can format them apart
    const key = value === 0 && 1 / value < 0 ? NEGATIVE_ZERO : value;
    let code = codeOf.get(key);
    if (code === undefined) {
      if (values.length >= MAX_DICTIONARY_VALUES) return null;
      code = values.length;
      codeOf.set(key, code);
      values.push(value);
    }
    codes[row] = code;
  }
  return { values, codes };
}

/** The dictionary of `column` over `data`, built at the first call and kept for `scope` while `data` and the column stay the same; null for a column read cell by cell. */
export function dictionaryOf(scope: object, data: readonly unknown[], column: AnyColumnDef, read: (row: number) => unknown): ColumnDictionary | null {
  let slot = slots.get(scope);
  if (!slot || slot.data !== data) slots.set(scope, (slot = { data, byColumn: new Map(), cells: 0 }));
  const known = slot.byColumn.get(column);
  if (known !== undefined) return known;
  const dictionary = slot.cells + data.length <= MAX_DICTIONARY_CELLS ? buildDictionary(data.length, read) : null;
  if (dictionary) slot.cells += data.length;
  slot.byColumn.set(column, dictionary);
  return dictionary;
}

/** Drops the dictionaries of `scope`, when its grid unmounts. */
export function releaseDictionaries(scope: object): void {
  slots.delete(scope);
}

/** How many columns of `scope` hold a dictionary now; for tests. */
export function dictionaryCount(scope: object): number {
  const slot = slots.get(scope);
  return slot ? [...slot.byColumn.values()].filter((dictionary) => dictionary !== null).length : 0;
}
