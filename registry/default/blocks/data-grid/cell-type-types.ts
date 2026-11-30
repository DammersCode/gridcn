import type { ComponentType } from "react";
import type { ColumnDef, Method } from "./types";
import type { AnyColumnDef } from "./store/types";
import type { BuiltInFilterOperator, FilterOperator, CustomFilterOperator, FilterSpec, FilterValue } from "./filter-spec";

/**
 * Editor contract: the editor holds its own draft. `commitValue(value, movement?)` validates and applies a value, closes the
 * editor, and moves the active cell. `onChange(value)` stashes a draft that a later `commit(movement?)` applies; a `commit()`
 * with no `onChange` or `commitValue` since the editor opened closes the editor and moves without validating or writing, so
 * call `onChange` only after a change by the user. A rejected value stays stashed, so stash the shown draft again before the next
 * `commit()`. `cancel()` discards everything.
 */
export type CellEditorProps<TData, TValue, TOptions = unknown> = {
  /** The cell's committed value, also one the app writes while the editor is open (seed your initial draft from its first render). NOT your in-progress draft — that lives in your editor's local state. */
  value: TValue;
  /** Initial text seed when editing started by typing (type-to-replace); undefined for Enter/F2. */
  initialText?: string | undefined;
  /** The full data row this cell belongs to. */
  row: TData;
  /** The row's `getRowId()` value — stable row identity. */
  rowId: string;
  /** The id of the column being edited. */
  columnId: string;
  /** The column's `options`, typed through `TOptions` (your declared options type) when the cell type is parameterized with it. */
  options?: TOptions | undefined;
  // `column`'s own validate erases independently (3rd param `any`) — same reasoning as
  // CellRenderProps.column in types.ts.
  column: ColumnDef<TData, TValue, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  /** Stash the current draft. Takes effect on the next `commit` — it never writes the store by itself. */
  onChange: (value: TValue) => void;
  /** Validate and apply the last stashed value, close the editor, and move the active cell by the given delta (Enter = {0,1}, blur/click-away = {0,0}). With nothing stashed, it only closes and moves. */
  commit: (movement?: { dx: number; dy: number }) => void;
  /** `onChange(value)` and `commit(movement)` in one call. */
  commitValue: (value: TValue, movement?: { dx: number; dy: number }) => void;
  /** Discard the edit without emitting a change. */
  cancel: () => void;
  /**
   * True while an async Standard Schema `validate` is awaiting its result for THIS commit attempt
   * (see interaction/use-async-validate.ts) — editing is still open. Built-in editors set their
   * input `readOnly` (not `disabled` — a disabled input can't receive Escape/blur) while pending;
   * a custom editor may ignore this or style it differently. Always `false`/`undefined` for the
   * function form and sync schemas.
   */
  pending?: boolean | undefined;
  /**
   * Increments on every rejected commit attempt (sync or async) for this cell, and resets to 0
   * when a new edit session starts. A built-in editor's own one-shot commit guard (see
   * interaction/use-commit-guard.ts) must re-arm on a REJECTION specifically — not on every
   * `pending` transition to false, which also happens on Escape/cancel right before the editor
   * unmounts; re-arming there would let the unmount's own blur event fire a second, stale commit
   * through the now-unguarded path.
   */
  rejectionCount?: number | undefined;
};

/** Which built-in value-input widget the filter row renders for a cell type. */
export type CellTypeValueInput = "text" | "number" | "date" | "boolean" | "choices";

/**
 * Props of a custom filter value input (a component in `CellTypeFilter.valueInput`). `value` is a
 * string, an `isBetween` pair, or an `isAnyOf` / `isNoneOf` list, depending on `operator`.
 */
export type FilterValueInputProps = {
  column: AnyColumnDef;
  operator: FilterOperator;
  value: string | [string, string] | string[] | undefined;
  onValueChange: (value: string | [string, string] | string[]) => void;
};

/**
 * Filter capabilities a cell type declares instead of the toolbar's name-derived defaults:
 * `operators` beats the type-name operator table, `match` replaces the built-in text matcher
 * (it receives the cell's RAW value, the spec, and the column `options`, and returns whether the row passes; a throw fails
 * the row; a custom operator uses its own `match`; `isAnyOf` and `isNoneOf` reach it only when the
 * same `filter` lists them in `operators`), `compare` orders cell text against a filter bound for
 * `gt`, `gte`, `lt`, `lte`, and `isBetween` (a NaN result or a throw falls back to the default order
 * for that pair), and `valueInput` picks the filter row's widget: a built-in one by name, or a
 * component that renders for every operator with a value. `ColumnDef.filter` takes the same shape
 * and wins per member.
 */
export type CellTypeFilter<TOptions = unknown> = {
  operators?: readonly (BuiltInFilterOperator | CustomFilterOperator)[] | undefined;
  match?: Method<(value: unknown, filter: FilterSpec, options?: TOptions) => boolean> | undefined;
  compare?: ((text: string, bound: string) => number) | undefined;
  valueInput?: CellTypeValueInput | ComponentType<FilterValueInputProps> | undefined;
  /** The built-in text and set operators, and the header filter's value list, respect letter case. Default `false`. */
  matchCase?: boolean | undefined;
  /**
   * The set values one cell holds (from its raw value and the column `options`), for the header filter and the `isAnyOf` value list: the list counts each entry once per row,
   * and an empty result counts as a blank. Entries sort by `filter.compare` over their `value`, else by `label`. With
   * `setValues`, the header filter writes `isAnyOf` when the column allows it, else `isNoneOf`; it keeps an `isNoneOf` row of the column as `isNoneOf`,
   * several set rows keep their operator, and it writes nothing until a value is toggled. Declare `filter.match` for `isAnyOf` and `isNoneOf` beside it: the built-in set
   * match reads the whole cell text.
   */
  setValues?: Method<(value: unknown, options: TOptions | undefined) => readonly FilterValue[]> | undefined;
};

/** The filter capabilities of one column: the shape of {@link CellTypeFilter}. */
export type ColumnFilter<TOptions = unknown> = CellTypeFilter<TOptions>;
