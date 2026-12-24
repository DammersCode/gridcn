import { isRecord } from "../lib/typed";
import { warnDevOnce } from "../is-dev";
import { isPromise, refusePromise } from "../store/async-gate";
import type { AnyCellType } from "../store/types";
import type { AccessorKeyOf, CellOptionsOf, CellType, CellTypeKey, CellValueOf, ColumnDef, ColumnFilter } from "../types";
// file-local declaration, so the literal below typechecks in consumers without @types/node
declare const process: { env: { NODE_ENV?: string | undefined } };

/** Keys of `T` whose value extends `V` (nullable `V` also matches the non-null key type). */
export type KeysMatching<T, V> = {
  [K in keyof T]-?: T[K] extends V
    ? K
    : null extends V
      ? T[K] extends NonNullable<V>
        ? K
        : never
      : never;
}[keyof T] &
  string;

/**
 * A column definition whose `type` selects a {@link CellTypeKey}, narrowing
 * `options` and the inferred value type (and thus `accessorKey`) through
 * the `GridCellTypes` map. Omitting `type` behaves as `"text"`.
 */
export type TypedColumnDef<TData, K extends CellTypeKey> = Omit<
  ColumnDef<TData, CellValueOf<K>>,
  "type" | "options" | "accessorKey" | "filter"
> & {
  // `type` must be required for non-text branches, else an untyped column literal
  // structurally matches every branch of AnyTypedColumn (and defaults to "text" at runtime).
  type: K;
  options?: CellOptionsOf<K> | undefined;
  filter?: ColumnFilter<CellOptionsOf<K>> | undefined;
  accessorKey?: KeysMatching<TData, CellValueOf<K>> | undefined;
};

/** `TypedColumnDef` for the default "text" branch, where `type` can be omitted. */
export type TypedTextColumnDef<TData> = Omit<TypedColumnDef<TData, "text">, "type"> & {
  type?: "text" | undefined;
};

/** Custom cell types by name, as `defineColumns<Row, typeof extraTypes>()` takes them; no `GridCellTypes` augmentation needed. */
export type ExtraCellTypes = Record<string, AnyCellType>;

/** A column of the custom cell type named `K` in `TExtra`: `options` and the accessor follow that type's options and value. */
export type ExtraTypedColumnDef<TData, TExtra extends ExtraCellTypes, K extends keyof TExtra & string> =
  TExtra[K] extends CellType<infer _TData, infer V, infer O>
    ? Omit<ColumnDef<TData, V>, "type" | "options" | "accessorKey" | "filter"> & {
        type: K;
        options?: O | undefined;
        filter?: ColumnFilter<O> | undefined;
        accessorKey?: KeysMatching<TData, V> | undefined;
      }
    : never;

/** A `TypedColumnDef` for some cell-type key, used where the specific `K` need not be named. */
export type AnyTypedColumn<TData, TExtra extends ExtraCellTypes = {}> =
  | TypedTextColumnDef<TData>
  | { [K in Exclude<CellTypeKey, "text">]: TypedColumnDef<TData, K> }[Exclude<CellTypeKey, "text">]
  | { [K in Exclude<keyof TExtra & string, CellTypeKey>]: ExtraTypedColumnDef<TData, TExtra, K> }[Exclude<keyof TExtra & string, CellTypeKey>];

/**
 * Rejects excess properties: generic inference against a union constraint (as `defineColumns`
 * does against `AnyTypedColumn`) skips TypeScript's normal excess-property check on object
 * literals. An unknown key turns this into a required argument, so the call fails to compile and
 * the missing argument's type names the key.
 */
export type RejectExcessColumnKeys<TData, TExtra extends ExtraCellTypes, T extends readonly unknown[]> = {
  [I in keyof T]: Exclude<keyof T[I], keyof AnyTypedColumn<TData, TExtra>>;
}[number] extends infer Excess
  ? [Excess] extends [never]
    ? []
    : [unknownColumnKey: `unknown column key: ${Excess & string}`]
  : never;

/**
 * Identity helper that gives each column literal in the array its own
 * `TValue`/`options` inference (via `type`) while returning `columns`
 * unchanged at runtime. Pass the custom cell types as the second type argument
 * (`defineColumns<Row, typeof extraTypes>()`) and a column with `type: "currency"` gets that
 * type's value and options. In dev mode it warns on columns missing both
 * `accessorKey` and `accessorFn` (duplicate ids are warned once per instance
 * by the provider instead).
 */
export function defineColumns<TData, TExtra extends ExtraCellTypes = {}>(): <const T extends readonly AnyTypedColumn<TData, TExtra>[]>(
  columns: T,
  // A check on `columns` itself (`T & ...`) drops callback contextual typing on TypeScript 5.x.
  ...excessKeyCheck: RejectExcessColumnKeys<TData, TExtra, T>
) => T {
  return (columns, ..._excessKeyCheck) => {
    if (process.env.NODE_ENV !== "production") {
      for (const column of columns) {
        if (!column.accessorKey && !column.accessorFn) {
          warnDevOnce(`column "${column.id}" has neither accessorKey nor accessorFn: set one`);
        }
      }
    }
    return columns;
  };
}

/**
 * A minimal column shape covering both plain `ColumnDef` and the narrower
 * per-literal type `defineColumns`'s `const` inference produces (which keeps
 * only the accessor fields actually present in the literal, no TValue-bearing
 * member of its own).
 */
export type AccessorLike<TData> = {
  id: string;
  accessorKey?: AccessorKeyOf<TData> | undefined;
  accessorFn?: ((row: TData) => unknown) | undefined;
  setValue?: ((row: TData, value: never) => TData) | undefined;
};

/**
 * Resolves the value type a column reads/writes: `accessorFn`'s return type
 * if present, else the field type at `accessorKey`. Mirrors `getCellValue`'s
 * runtime precedence so it works on the narrow literal types `defineColumns`
 * produces (which carry no explicit TValue-bearing member).
 */
export type InferredValue<TData, TCol> = TCol extends { accessorFn: (row: TData) => infer TValue }
  ? TValue
  : TCol extends { accessorKey: infer K extends keyof TData }
    ? TData[K]
    : unknown;

/** Reads a column's value from `row` via `accessorFn`/`accessorKey`. */
export function getCellValue<TData, const TCol extends AccessorLike<TData>>(
  row: TData,
  column: TCol,
): InferredValue<TData, TCol> {
  if (column.accessorFn) return column.accessorFn(row) as InferredValue<TData, TCol>; // accessorFn returns the column's inferred value type
  // row as Record: AccessorKeyOf<TData> degrades to a bare `string` when TData=unknown (the
  // erasure-boundary case), which TS can no longer prove indexes `row` — sound because
  // a real (non-unknown) TData's accessorKey is still `keyof TData & string`, indexable directly.
  if (column.accessorKey) return (row as Record<string, unknown>)[column.accessorKey] as InferredValue<TData, TCol>;
  throw new Error(`[data-grid] column "${column.id}" has no accessorKey or accessorFn to read`);
}

/**
 * Writes `value` back onto `row` immutably: `setValue` if provided, else a
 * spread on `accessorKey`. Throws for accessorFn-only columns with no `setValue`.
 */
export function setCellValue<TData, const TCol extends AccessorLike<TData>>(
  row: TData,
  column: TCol,
  value: InferredValue<TData, TCol>,
): TData {
  if (column.setValue) {
    const next = column.setValue(row, value as never); // the store passes an unchecked cell value to the column's typed setValue
    if (isPromise(next)) refusePromise(next, `setValue of column "${column.id}" returned a promise, so the grid writes nothing. Return the new row synchronously, and save it in onSave.`);
    return next;
  }
  if (column.accessorKey) return { ...row, [column.accessorKey]: value };
  throw new Error(`[data-grid] column "${column.id}" is not writable (no setValue or accessorKey)`);
}

/**
 * Writes several cells of one row with one copy of the row. App code that saw the copy (`accessorFn`, `setValue`)
 * can cache by row identity, so the next write after such a call copies again; call `seal` before other app code gets it.
 */
export function rowWriter<TData>(start: TData) {
  let row = start;
  let own: Record<string, unknown> | null = null;
  return {
    row: () => row,
    seal(): void {
      own = null;
    },
    read(column: AccessorLike<TData>): unknown {
      if (column.accessorFn) own = null;
      return getCellValue(row, column);
    },
    write(column: AccessorLike<TData>, value: unknown): void {
      const key = column.setValue ? undefined : column.accessorKey;
      if (own && key && Object.hasOwn(own, key)) {
        own[key] = value;
        return;
      }
      row = setCellValue(row, column, value);
      own = key && isRecord(row) ? row : null;
    },
  };
}
