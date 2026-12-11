"use client";

import { useLayoutEffect, useRef, type ReactNode } from "react";
import { useStore } from "zustand";
import { getCellValue, type AnyColumnDef } from "@/registry/default/blocks/data-grid/data-grid";
import { aggregateNumber, aggregateNumbers, aggregateValues, callIsolated, leafViewOf, useDataGridStoreApi, type AggregateReducer, type AggregateSpecs, type DataGridReadState } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { shallowEqual } from "./pinned-row-source";
// file-local declaration, so the literal below typechecks in consumers without @types/node
declare const process: { env: { NODE_ENV?: string | undefined } };

export type { AggregateReducer, AggregateSpecs };

/** Options for {@link useDataGridAggregate}. */
export type UseDataGridAggregateOptions = {
  /** `"view"` (default) reduces over every row the sort and filter leave, all pages of a paged grid. `"page"` reduces over the shown page only. `"all"` reduces over the full `data` array, ignoring any active filter. */
  scope?: "view" | "page" | "all" | undefined;
};

function aggregateColumn<TData>(reducer: AggregateReducer<TData>, column: AnyColumnDef, rows: readonly unknown[]): unknown {
  // Boundary cast: the store keeps rows as unknown[], the user's reducer gets them typed.
  return aggregateValues(reducer, rows.map((row) => getCellValue(row, column)), rows as readonly TData[]);
}

const warnedKinds = new WeakMap<object, Set<string>>();

/** Dev-only warning, once per grid instance and kind. */
export function warnOnce(owner: object, kind: string, message: string): void {
  if (process.env.NODE_ENV === "production") return;
  const kinds = warnedKinds.get(owner) ?? new Set<string>();
  warnedKinds.set(owner, kinds);
  if (kinds.has(kind)) return;
  kinds.add(kind);
  console.warn(message);
}

function warnSparseData(owner: object, scope: "view" | "page" | "all", holes: number): void {
  if (process.env.NODE_ENV !== "production") warnOnce(
    owner,
    "sparse",
    `[data-grid-pinned-rows] useDataGridAggregate (scope "${scope}") skipped ${holes} unloaded row(s): the data array is sparse (lazy loading), so the result covers loaded rows only. Use server-side totals or compute them outside the grid.`,
  );
}

function warnUnknownSpecKey(owner: object, columnId: string): void {
  if (process.env.NODE_ENV !== "production") warnOnce(
    owner,
    "spec-key",
    `[data-grid-pinned-rows] useDataGridAggregate: spec key "${columnId}" matches no column id and is ignored (check for a typo)`,
  );
}

type NamedReducer = Extract<AggregateReducer, string>;
type ColumnNumbers = { column: AnyColumnDef; reducer: NamedReducer; numbers: Float64Array };
/** Per spec, the number each data row gives its reducer, so a write re-reads only the rows it replaced. */
type NumberCache = { data: readonly unknown[]; columns: Map<string, ColumnNumbers>; allRows: number[] };

/** The data indexes whose row `next` replaced, or `null` when every row must be read again. */
function replacedRows(prev: readonly unknown[], next: readonly unknown[]): number[] | null {
  if (prev === next) return [];
  if (prev.length !== next.length) return null;
  const replaced: number[] = [];
  for (let i = 0; i < next.length; i++) if (next[i] !== prev[i]) replaced.push(i);
  // A new array of the same row objects can hold rows changed in place.
  return replaced.length > 0 ? replaced : null;
}

const cellValue = (row: unknown, column: AnyColumnDef): unknown => getCellValue(row, column);

function numberAt(data: readonly unknown[], index: number, column: AnyColumnDef, reducer: NamedReducer): number {
  return data[index] === undefined ? Number.NaN : aggregateNumber(reducer, cellValue(data[index], column));
}

/** The numbers of `column` for `data`: the cached ones with the `replaced` rows re-read, or all of them read anew. */
function numbersOf(known: ColumnNumbers | undefined, replaced: readonly number[] | null, data: readonly unknown[], column: AnyColumnDef, reducer: NamedReducer): ColumnNumbers {
  if (known && replaced && known.column === column && known.reducer === reducer) {
    for (const index of replaced) known.numbers[index] = numberAt(data, index, column, reducer);
    return known;
  }
  const numbers = new Float64Array(data.length);
  for (let index = 0; index < data.length; index++) numbers[index] = numberAt(data, index, column, reducer);
  return { column, reducer, numbers };
}

function computeAggregate<TData>(owner: object, state: DataGridReadState, specs: AggregateSpecs<TData>, scope: "view" | "page" | "all", cache: NumberCache | null): { result: Record<string, unknown>; cache: NumberCache } {
  const { data } = state;
  const byId = new Map(state.columns.map((c) => [c.id, c] as const));
  const replaced = cache ? replacedRows(cache.data, data) : null;
  const allRows = cache && cache.allRows.length === data.length ? cache.allRows : scope === "all" ? Array.from({ length: data.length }, (_, index) => index) : [];
  // group rows (entries below 0) and unloaded holes of a lazy grid read as NaN, which every reducer skips
  const scoped = scope === "all" ? allRows : scope === "page" ? state.viewIndex : leafViewOf(state);
  if (process.env.NODE_ENV !== "production") {
    let holes = 0;
    for (const index of scoped) if (index >= 0 && data[index] === undefined) holes++;
    if (holes > 0) warnSparseData(owner, scope, holes);
  }
  let rows: unknown[] | undefined;
  const columns = new Map<string, ColumnNumbers>();
  const result: [string, unknown][] = [];
  for (const [columnId, reducer] of Object.entries(specs)) {
    const column = byId.get(columnId);
    if (!column) {
      warnUnknownSpecKey(owner, columnId);
      continue;
    }
    // A derived value can read more than its row, so only a plain field keeps its numbers across writes.
    if (typeof reducer === "function" || column.accessorFn || column.accessorKey === undefined) {
      rows ??= scoped.flatMap((index) => (index >= 0 && data[index] !== undefined ? [data[index]] : []));
      result.push([columnId, aggregateColumn(reducer, column, rows)]);
      continue;
    }
    const entry = numbersOf(cache?.columns.get(columnId), replaced, data, column, reducer);
    columns.set(columnId, entry);
    result.push([columnId, aggregateNumbers(reducer, scoped, entry.numbers, (index) => cellValue(data[index], column))]);
  }
  return { result: Object.fromEntries(result), cache: { data, columns, allRows } };
}

/**
 * Filter-aware aggregation for pinned totals/summary rows: reduces `specs` over the
 * grid's own state and returns a plain `{ [columnId]: value }` object, usable as a
 * `useDataGridPinnedRows` `topRows`/`bottomRows` entry. Pinned cells read it through each column's
 * `accessorKey`/`accessorFn` like a data row, so a total shows only where `accessorKey` equals the
 * column id; remap it for other columns. The object carries no row id, so
 * a pinned band gives it a band id when `getRowId` cannot resolve one. Values are resolved through
 * `getCellValue`, so `accessorFn` columns aggregate correctly, not just plain fields. Defaults to
 * `scope: "view"`, every row the sort and filter leave across all pages; `"page"` reduces over the
 * shown page only, and `"all"` over the raw `data`, ignoring the active filter. Recomputes only when `viewIndex`, `data`,
 * `scope`, or an entry of `specs` changes (a named reducer by name, a function by identity), so
 * scrolling never recomputes and an inline `specs` object of named reducers is fine. A named reducer
 * on an `accessorKey` column reads again only the rows that are new objects, as an edit or a stream
 * update makes them; a new `data` array of the same row objects reads every row again. A reducer
 * function defined in the render recomputes on every render; define it at module scope or memoize it.
 * `undefined` rows (unloaded holes of a lazy grid) are skipped and a dev warning fires once per grid — on a
 * lazy grid the result covers loaded rows only. A spec key that matches no column id is ignored
 * and a dev warning fires once per grid. `TData` types `rows` in custom reducers (see {@link AggregateReducer}).
 */
export function useDataGridAggregate<TData = unknown>(specs: AggregateSpecs<TData>, options: UseDataGridAggregateOptions = {}): Record<string, unknown> {
  const { scope = "view" } = options;
  const storeApi = useDataGridStoreApi();
  const cache = useRef<{ viewIndex: readonly number[]; data: readonly unknown[]; scope: string; specs: AggregateSpecs<TData>; result: Record<string, unknown> } | null>(null);
  const numbers = useRef<NumberCache | null>(null);

  return useStore(storeApi, (state) => {
    const c = cache.current;
    if (c && c.viewIndex === state.viewIndex && c.data === state.data && c.scope === scope && shallowEqual(c.specs, specs)) {
      return c.result;
    }
    const { result, cache: next } = computeAggregate(storeApi, state, specs, scope, numbers.current);
    numbers.current = next;
    cache.current = { viewIndex: state.viewIndex, data: state.data, scope, specs, result };
    return result;
  });
}

/** Props for {@link DataGridAggregateReporter}. */
export type DataGridAggregateReporterProps<TData = unknown> = {
  specs: AggregateSpecs<TData>;
  options?: UseDataGridAggregateOptions | undefined;
  /** Called with the aggregated row whenever it changes — feed it into a `useState` that becomes a pinned band's `topRows`/`bottomRows` entry. */
  onChange: (row: Record<string, unknown>) => void;
};

/**
 * Bridges {@link useDataGridAggregate} out of the store. The pinned rows reach the grid as a
 * plugin's `rowBands` through the `plugins` prop — evaluated in the PARENT before the store exists — so a component that needs the live, filter-aware
 * aggregate to feed back into it must sit INSIDE the provider and report out. Render this as a plain
 * child anywhere under `<DataGridProvider>` (e.g. next to `<DataGridRoot>`) and hold its `onChange`
 * result in the parent's own state; that state is what you pass into `useDataGridPinnedRows`'s
 * `topRows`/`bottomRows`. A layout effect (not a passive one) reports the result before the browser paints,
 * so the parent's second render lands in the same frame as the first — no flash of an empty band.
 * Renders nothing.
 * @deprecated Pin `aggregateRow(specs)` in a band, or call {@link useDataGridAggregate} in a component under the provider. Warns once in development.
 */
export function DataGridAggregateReporter<TData = unknown>(props: DataGridAggregateReporterProps<TData>): ReactNode {
  const storeApi = useDataGridStoreApi();
  if (process.env.NODE_ENV !== "production") warnOnce(storeApi, "deprecated reporter", "[data-grid-pinned-rows] `DataGridAggregateReporter` is deprecated: use `aggregateRow(specs)` in a band, or `useDataGridAggregate` in a component under the provider.");
  const { specs, options, onChange } = props;
  const row = useDataGridAggregate(specs, options);
  // Hold the latest callback in a ref and key the effect on `row` alone: an inline `onChange`
  // (fresh identity every parent render) would otherwise re-fire the effect on every render, and
  // a parent that stores the row with a spread (`{ ...prev, ...row }`) loops that forever.
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const reported = useRef<unknown>(undefined);
  useLayoutEffect(() => {
    // a StrictMode remount re-runs this effect with the row already reported
    if (reported.current === row) return;
    reported.current = row;
    callIsolated("DataGridAggregateReporter onChange threw:", () => onChangeRef.current(row), "[data-grid-pinned-rows]");
  }, [row]);
  return null;
}
