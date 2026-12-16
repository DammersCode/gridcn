import type { CellCtx, DataGridApi, Keymap } from "../types";
import type { ColumnDefOf } from "./types";

/** The ctx of `onCellKeyDown`. */
export type DataGridKeyDownCtx<TData = unknown> = {
  /** The keydown event. */
  event: KeyboardEvent;
  /** The action the grid runs for the key, a built-in or the name of a custom command, after the RTL arrow swap and the Enter and Space translations; `null` when it runs none, as for a key that only moves the focus into, out of, or among the controls of a cell. */
  action: keyof Keymap | null;
  /** The active cell, in the shape the mouse callbacks get; `null` on a header, a group row, an unloaded row, or without an active cell. */
  cell: CellCtx<TData> | null;
  /** The column of the focused header, else of the active cell; `null` without one. */
  column: ColumnDefOf<TData> | null;
  /** Whether an edit session is open. */
  editing: boolean;
  /** The grid's imperative handle. */
  api: DataGridApi<TData>;
};

/**
 * Called once per keydown on the grid, before the grid acts on the key. Return `false` to stop the grid: it runs no
 * action and calls no `preventDefault`, so the browser default stays with the app. To override a key, run your own
 * action through `ctx.api` and return `false`. A column's hook runs first; its `false` skips the grid's hook.
 */
export type OnCellKeyDown<TData = unknown> = (ctx: DataGridKeyDownCtx<TData>) => boolean | void;

/** The grid props of the per-event key hook. */
export type DataGridKeyProps<TData = unknown> = {
  /** {@link OnCellKeyDown}: vetoes or overrides a grid key per event. An inline function is fine. */
  onCellKeyDown?: OnCellKeyDown<TData> | undefined;
};
