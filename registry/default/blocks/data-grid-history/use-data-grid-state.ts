"use client";

import { useCallback, useLayoutEffect, useRef, useState } from "react";
import type { DataChange, DataGridPlugin } from "@/registry/default/blocks/data-grid/data-grid";
import { defaultGetRowId, objectIdOf, registerServerWiring, useStableByKey, type ServerWiring } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { useDataGridHistory, type RecordedChange, type UseDataGridHistoryOptions } from "./use-data-grid-history";

/** Options for {@link useDataGridState}: every `useDataGridHistory` option, plus `getRowId` and `plugins`. */
export type UseDataGridStateOptions<TData> = UseDataGridHistoryOptions<TData> & {
  /** Row identity; defaults to the row's `id` field, like `DataGrid`'s `getRowId`. Required for a row type without an `id`, or with an optional one. An inline function is fine: the returned `getRowId` keeps one identity and calls the latest function. */
  getRowId?: ((row: TData, index: number) => string) | undefined;
  /** Other plugins of the grid. The returned `plugins` holds them, then the history plugin, so the spread stays complete. An inline array is fine: equal entries keep the identity. An inline plugin object is a new plugin on every render, so define it at module scope or memoize it. */
  plugins?: readonly DataGridPlugin<TData>[] | undefined;
};

/** Return value of {@link useDataGridState}, spreadable straight onto `<DataGrid {...grid} />`. */
export type UseDataGridStateResult<TData> = {
  data: readonly TData[];
  getRowId: (row: TData, index: number) => string;
  /** Writes the grid's next array back into the hook-owned state — the controlled-data echo the undo/redo flow relies on. */
  onDataChange: (next: readonly TData[], change: DataChange<TData>) => void;
  /** The grid's `plugins` prop: the `plugins` option, then the history plugin (observer + `undo`/`redo` commands + api stash). */
  plugins: readonly DataGridPlugin<TData>[];
  /**
   * For a toolbar's undo/redo buttons, outside the spreadable `DataGrid` props. `clear` empties
   * both stacks for an imperative reset — it lives on this sub-object, not the
   * spreadable top level, to avoid a future prop-name collision on the `<DataGrid {...grid} />`
   * spread.
   */
  history: {
    canUndo: boolean;
    canRedo: boolean;
    /** Number of entries on the undo stack; 0 when there is nothing to undo. */
    historySize: number;
    undo: () => void;
    redo: () => void;
    clear: () => void;
    /**
     * Applies a programmatic change (the consumer-built operation batch) to the grid AND registers it as
     * one undo entry — one `commitChange` write, recorded by the history plugin's observer.
     * Returns the same result as `useDataGridHistory`'s `record`.
     */
    record: (change: RecordedChange<TData>, label?: string) => boolean;
    /** Reverts a change whose save failed; see `useDataGridHistory`'s `rollback`. */
    rollback: (change: DataChange<TData>) => void;
    /**
     * Replaces the rows, for example after a reload. It is not an edit: it records no undo entry and calls no `onDataChange`.
     * Clears both stacks unless `keepHistory` is `true`, such as after the app's own save. An undo whose rows are gone
     * applies nothing and calls `onSkip` with `"rows-gone"`, or `"unloaded-rows"` when `data` holds a part of the result.
     * The rows change through React state, so an undo, redo, or `commitChange` in the same tick still reads the old rows:
     * call them after the next render. Stable for the hook's lifetime.
     */
    reset: (rows: readonly TData[], opts?: { keepHistory?: boolean | undefined }) => void;
  };
};

const NO_PLUGINS: readonly never[] = [];
const keepSave: ServerWiring["wrapSave"] = (save) => save;

// Keyed by entry identity, so a new inline entry on every render keeps the held array.
function useStableEntries<T extends object>(entries: readonly T[]): readonly T[] {
  return useStableByKey(entries.map(objectIdOf).join(","), entries);
}

/**
 * Quick-start grid state with undo/redo: wires `useState` + {@link useDataGridHistory}
 * into one spreadable object.
 *
 * The hook owns the array between renders and spreads it into the grid as a controlled `data` prop.
 * Do not pass `defaultData` or your own `data` alongside the spread. `useDataGridHistory` alone
 * also gives undo/redo to a grid that owns `defaultData`. `defaultRows` seeds the state once; later
 * changes to it are ignored. Call `history.reset` to replace the rows.
 *
 * ```tsx
 * const grid = useDataGridState(rows, { getRowId: (r) => r.id });
 * <DataGrid {...grid} columns={columns} />
 * ```
 */
export function useDataGridState<TData extends { id: string | number }>(defaultRows: readonly TData[], opts?: UseDataGridStateOptions<TData>): UseDataGridStateResult<TData>;
export function useDataGridState<TData>(defaultRows: readonly TData[], opts: UseDataGridStateOptions<TData> & { getRowId: (row: TData, index: number) => string }): UseDataGridStateResult<TData>;
export function useDataGridState<TData>(
  defaultRows: readonly TData[],
  opts: UseDataGridStateOptions<TData> = {},
): UseDataGridStateResult<TData> {
  const { getRowId, plugins: extraPlugins = NO_PLUGINS, ...historyOptions } = opts;
  // a copy: the wiring is keyed by array identity, and the caller can pass the same rows to another grid
  const [data, setData] = useState<readonly TData[]>(() => defaultRows.slice());
  const history = useDataGridHistory<TData>(historyOptions);
  const latestGetRowId = useRef(getRowId);
  useLayoutEffect(() => {
    latestGetRowId.current = getRowId;
  }, [getRowId]);
  // stable identity: the grid rebuilds its row id map on each new getRowId, so an inline one stays fast
  const wrappedGetRowId = useCallback((row: TData, index: number) => {
    const current = latestGetRowId.current;
    if (current === undefined) throw new Error("[data-grid-history] getRowId was removed while the grid still reads row ids");
    return current(row, index);
  }, []);
  const gridGetRowId = getRowId ? wrappedGetRowId : defaultGetRowId;

  const onDataChange = useCallback((next: readonly TData[]) => {
    setData(next);
  }, []);

  const clearHistory = history.clear;
  const reset = useCallback(
    (rows: readonly TData[], { keepHistory = false }: { keepHistory?: boolean | undefined } = {}) => {
      setData(rows.slice());
      if (!keepHistory) clearHistory();
    },
    [clearHistory],
  );

  const historyPlugin = history.plugin;
  // the config phase keys its sync on array identity, so equal entries keep the last array
  const plugins = useStableEntries([...extraPlugins, historyPlugin]);

  const historyApi = {
    canUndo: history.canUndo,
    canRedo: history.canRedo,
    historySize: history.historySize,
    undo: history.undo,
    redo: history.redo,
    clear: history.clear,
    record: history.record,
    rollback: history.rollback,
    reset,
  };
  // `history` marks a spread, so a grid that gets only `data` joins nothing
  registerServerWiring(data, { props: { onDataChange, plugins, history: historyApi }, wrapSave: keepSave });

  return { data, getRowId: gridGetRowId, onDataChange, plugins, history: historyApi };
}
