import { dateCellType } from "@/registry/default/blocks/data-grid/data-grid";
import { readsAsPlainNumber, type ImportColumnMapping } from "./build-imported-rows";
import { cellOriginOf } from "./cell-origin";

/** The basic cell type guessed for an {@link ImportNewColumn}. */
export type ImportNewColumnType = "text" | "number" | "date";

/** A file column that the import adds to the grid as a new column. */
export type ImportNewColumn = {
  /** The column id, and the row field that holds the values. Derived from the header in camelCase, unique among the grid's column ids and row fields. */
  id: string;
  /** The header text of the file column. */
  header: string;
  /** `number` or `date` when every non-empty value of the first 1,000 rows reads as one; otherwise `text`. */
  type: ImportNewColumnType;
  /** The 0-based index of the file column. */
  importColumnIndex: number;
};

/** Longest id {@link importColumnId} derives from a header, before a number suffix. */
export const MAX_IMPORT_COLUMN_ID_LENGTH = 64;

const MAX_HEADER_SCAN = 1_000;
const TYPE_SAMPLE_ROWS = 1_000;

const capitalize = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

/** The id of a new column from its header: camelCase letters and digits, with the first free number added when `taken` holds it. */
export function importColumnId(header: string, importColumnIndex: number, taken: ReadonlySet<string>): string {
  const words = header.slice(0, MAX_HEADER_SCAN).normalize("NFKD").replace(/\p{M}/gu, "").split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const camel = words
    .map((word, index) => {
      const cased = word === word.toUpperCase() ? word.toLowerCase() : word;
      return index === 0 ? cased.charAt(0).toLowerCase() + cased.slice(1) : capitalize(cased);
    })
    .join("")
    .slice(0, MAX_IMPORT_COLUMN_ID_LENGTH)
    .replace(/[\uD800-\uDBFF]$/, "");
  const base = camel === "" ? `column${importColumnIndex + 1}` : camel;
  let id = base;
  // an Object.prototype name reads through to the prototype on a row that lacks the field
  for (let suffix = 2; taken.has(id) || id in Object.prototype; suffix++) id = `${base}${suffix}`;
  return id;
}

function tryRead(read: () => unknown): boolean {
  try {
    read();
    return true;
  } catch {
    return false;
  }
}

function readsAs(row: readonly string[], index: number, text: string): ImportNewColumnType {
  const origin = cellOriginOf(row, index, row[index] ?? "");
  if (typeof origin === "number") return "number";
  if (origin instanceof Date) return "date";
  // a leading zero is a code, such as a postal code, not a number
  if (/^0\d/.test(text)) return "text";
  if (readsAsPlainNumber(text)) return "number";
  return tryRead(() => dateCellType.fromText(text, undefined)) ? "date" : "text";
}

/** `number` or `date` when every non-empty value of the first 1,000 rows reads as one; otherwise `text`. */
export function guessImportColumnType(rows: readonly (readonly string[])[], importColumnIndex: number): ImportNewColumnType {
  let type: ImportNewColumnType | undefined;
  for (let index = 0; index < Math.min(rows.length, TYPE_SAMPLE_ROWS); index++) {
    const row = rows[index] ?? [];
    const text = (row[importColumnIndex] ?? "").trim();
    if (text === "") continue;
    const read = readsAs(row, importColumnIndex, text);
    if (read === "text" || (type !== undefined && read !== type)) return "text";
    type = read;
  }
  return type ?? "text";
}

// A mapping edit keeps the rows array, so each column is guessed once per file; the WeakMap frees the guesses with the rows.
const guessedTypes = new WeakMap<readonly (readonly string[])[], Map<number, ImportNewColumnType>>();

function cachedGuess(rows: readonly (readonly string[])[], importColumnIndex: number): ImportNewColumnType {
  let byColumn = guessedTypes.get(rows);
  if (!byColumn) guessedTypes.set(rows, (byColumn = new Map<number, ImportNewColumnType>()));
  let type = byColumn.get(importColumnIndex);
  if (type === undefined) byColumn.set(importColumnIndex, (type = guessImportColumnType(rows, importColumnIndex)));
  return type;
}

/** One {@link ImportNewColumn} per mapping entry with `newColumn`, its id clear of `taken` and of the ids before it. */
export function importNewColumns(mapping: readonly ImportColumnMapping[], headers: readonly string[], rows: readonly (readonly string[])[], taken: ReadonlySet<string>): ImportNewColumn[] {
  const used = new Set(taken);
  const columns: ImportNewColumn[] = [];
  for (const { importColumnIndex, newColumn } of mapping) {
    if (!newColumn) continue;
    const header = headers[importColumnIndex] ?? "";
    const id = importColumnId(header, importColumnIndex, used);
    used.add(id);
    columns.push({ id, header, type: cachedGuess(rows, importColumnIndex), importColumnIndex });
  }
  return columns;
}

/** The mapping with each `newColumn` entry pointed at its new column id. */
export function withNewColumnIds(mapping: readonly ImportColumnMapping[], newColumns: readonly ImportNewColumn[]): ImportColumnMapping[] {
  if (newColumns.length === 0) return [...mapping];
  const idOf = new Map(newColumns.map((column) => [column.importColumnIndex, column.id] as const));
  return mapping.map((entry) => (entry.newColumn ? { ...entry, gridColumnId: idOf.get(entry.importColumnIndex) ?? null } : entry));
}
