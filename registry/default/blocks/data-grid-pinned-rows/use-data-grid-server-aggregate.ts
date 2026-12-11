"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useStore } from "zustand";
import { serverSpecKey, type GridErrorEvent, type ServerSpec } from "@/registry/default/blocks/data-grid/data-grid";
import { callIsolated, emitAddonError, serverSpecOf, useDataGridStoreApi } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { warnOnce } from "./use-data-grid-aggregate";
import { isRecord } from "@/registry/default/blocks/data-grid/data-grid-sdk-shared";

// file-local declaration, so the literal below typechecks in consumers without @types/node
declare const process: { env: { NODE_ENV?: string | undefined } };

/** Longest text a server value keeps: longer text is cut, and a longer decimal string drops, because a cut changes its value. */
const MAX_SERVER_AGGREGATE_TEXT = 1024;

const DECIMAL_TEXT = /^-?\d+(?:\.\d+)?$/;

/** What `fetchAggregates` receives. */
export type FetchAggregatesRequest = {
  /** The sort, filters, and quick-search text the grid holds now. */
  spec: ServerSpec;
  /** The column ids whose values the band shows. */
  columnIds: readonly string[];
  /** Aborted when a newer request replaces this one, and on unmount. */
  signal: AbortSignal;
};

/** `"loading"`: no values yet. `"stale"`: old values stay while a newer request runs. `"error"`: the last request failed; old values stay. */
export type ServerAggregateStatus = "loading" | "stale" | "ready" | "error";

/** Options for {@link useDataGridServerAggregate}. */
export type UseDataGridServerAggregateOptions = {
  /** Resolves `{ [columnId]: value }` for the whole result of `spec`, not for the rows the grid holds. */
  fetchAggregates: (request: FetchAggregatesRequest) => Promise<Record<string, unknown>>;
  /** Columns to ask for. Default: every column. */
  columnIds?: readonly string[] | undefined;
  /** Wait in ms before each request starts: on mount, after a filter, quick-search, or `columnIds` change, and after `refresh()` and `retry()`. `0` starts at once. Default `150`. */
  debounceMs?: number | undefined;
  /** Receives each failed request as an `aggregate-failed` event with `retry`, in place of the grid's `onError`. */
  onError?: ((event: GridErrorEvent) => void) | undefined;
  /** The `false | "settled"` subset of the server hooks' `refreshAfterSave` policy. `"settled"` (default) requests again once every save in flight has settled. `false` never does; call `refresh()` yourself. */
  refreshAfterSave?: false | "settled" | undefined;
};

/** Return value of {@link useDataGridServerAggregate}. */
export type ServerAggregateResult = {
  /** Sanitized values, ready for a pinned band's `topRows` or `bottomRows`. Identity changes only when a request lands. */
  row: Record<string, unknown>;
  status: ServerAggregateStatus;
  error: unknown;
  /** Requests the values again and keeps the old ones on screen until the answer lands. */
  refresh: () => void;
  /** True while the status is `"loading"` or `"stale"`. */
  loading: boolean;
  /** Requests again after a failure; does nothing without an error. */
  retry: () => void;
};

const EMPTY_ROW: Record<string, unknown> = {};

/** The result before the first request settles; start parent state from it. */
export const PENDING_SERVER_AGGREGATE: ServerAggregateResult = { row: EMPTY_ROW, status: "loading", error: null, loading: true, refresh: () => {}, retry: () => {} };

function aggregateKey(spec: ServerSpec): string {
  return serverSpecKey({ sorts: [], filters: spec.filters, ...(spec.filterJoin ? { filterJoin: spec.filterJoin } : null), searchText: spec.searchText, ...(spec.searchByWord === false ? { searchByWord: false as const } : null) });
}

function reportChange(onChange: (result: ServerAggregateResult) => void, result: ServerAggregateResult): void {
  callIsolated("DataGridServerAggregateReporter onChange threw:", () => onChange(result), "[data-grid-pinned-rows]");
}

function sanitizeAnswer(answer: unknown, columnIds: readonly string[], warnDropped: (columnId: string) => void): Record<string, unknown> {
  if (!isRecord(answer) || Array.isArray(answer)) {
    throw new TypeError("fetchAggregates must resolve an object of { [columnId]: value }");
  }
  const row: [string, unknown][] = [];
  for (const id of columnIds) {
    if (!Object.hasOwn(answer, id)) continue;
    const value = answer[id];
    if (typeof value === "string" && value.length <= MAX_SERVER_AGGREGATE_TEXT) row.push([id, value]);
    else if (typeof value === "string" && !DECIMAL_TEXT.test(value)) row.push([id, value.slice(0, MAX_SERVER_AGGREGATE_TEXT)]);
    else if ((typeof value === "number" && Number.isFinite(value)) || typeof value === "boolean" || value === null) row.push([id, value]);
    else warnDropped(id);
  }
  return Object.fromEntries(row);
}

/**
 * Pinned-row values from a server. Calls `fetchAggregates` with the current spec on mount and again
 * after each filter, quick-search, or `columnIds` change (a sort never changes the aggregated rows) and after the saves in flight settle, aborts the
 * request a newer one replaces, and drops its late answer. Pagination, scroll, and own-API grids
 * use it alike, because the request carries the spec and not the rows the grid holds. Answer
 * values are untrusted: unknown column ids are ignored, text is cut at 1,024 characters,
 * and anything but text, finite numbers, booleans, and null is dropped.
 * Must run inside the grid provider; see {@link DataGridServerAggregateReporter}.
 */
export function useDataGridServerAggregate(options: UseDataGridServerAggregateOptions): ServerAggregateResult {
  const { debounceMs = 150, refreshAfterSave = "settled" } = options;
  const storeApi = useDataGridStoreApi();
  const filters = useStore(storeApi, (s) => s.filterState);
  const filterJoin = useStore(storeApi, (s) => s.filterJoin);
  const sorts = useStore(storeApi, (s) => s.sortState);
  const searchText = useStore(storeApi, (s) => s.searchText);
  const byWord = useStore(storeApi, (s) => s.searchOptions.byWord !== false);
  const columns = useStore(storeApi, (s) => s.columns);

  const spec = useMemo<ServerSpec>(() => serverSpecOf({ sortState: sorts, filterState: filters, filterJoin, searchText, searchOptions: { byWord } }), [sorts, filters, filterJoin, searchText, byWord]);
  const key = aggregateKey(spec);
  const columnIds = useMemo(() => options.columnIds ?? columns.map((c) => c.id), [options.columnIds, columns]);
  const columnKey = columnIds.join("\u0000");

  const latest = useRef({ options, spec, columnIds });
  useLayoutEffect(() => {
    latest.current = { options, spec, columnIds };
  });

  const [state, setState] = useState<{ row: Record<string, unknown>; status: ServerAggregateStatus; error: unknown }>({
    row: EMPTY_ROW,
    status: "loading",
    error: null,
  });
  const hasValues = useRef(false);
  const warned = useRef(false);
  const warnDropped = useCallback((id: string) => {
    if (process.env.NODE_ENV === "production" || warned.current) return;
    warned.current = true;
    console.warn(`[data-grid-pinned-rows] useDataGridServerAggregate dropped the value of column "${id}": only text, finite numbers, booleans, and null are shown.`);
  }, []);
  const statusRef = useRef<ServerAggregateStatus>("loading");
  const [tick, setTick] = useState(0);

  const requestRef = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    requestRef.current = controller;
    setState((prev) => (prev.status === (hasValues.current ? "stale" : "loading") ? prev : { ...prev, status: hasValues.current ? "stale" : "loading", error: null }));
    const start = () => {
      const { options: o, spec: s, columnIds: ids } = latest.current;
      void new Promise<unknown>((resolve) => resolve(o.fetchAggregates({ spec: s, columnIds: ids, signal: controller.signal })))
        .then((answer) => {
          if (controller.signal.aborted) return;
          const row = sanitizeAnswer(answer, ids, warnDropped);
          hasValues.current = true;
          setState({ row, status: "ready", error: null });
        })
        .catch((error: unknown) => {
          if (controller.signal.aborted) return;
          setState((prev) => ({ ...prev, status: "error", error }));
          const { onError } = latest.current.options;
          emitAddonError(onError, storeApi, { code: "aggregate-failed", message: storeApi.getState().labels.grid.aggregateFailed, error, retry: () => {
            // a later request (a retry, a refresh, or a spec change) makes this event's retry stale
            if (requestRef.current === controller) setTick((t) => t + 1);
          } });
        });
    };
    if (debounceMs <= 0) {
      // a microtask lets a StrictMode remount abort this run before it sends a request
      queueMicrotask(() => {
        if (!controller.signal.aborted) start();
      });
      return () => controller.abort();
    }
    const timer = setTimeout(start, debounceMs);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [key, columnKey, tick, debounceMs, warnDropped, storeApi]);

  const refresh = useCallback(() => setTick((t) => t + 1), []);

  const pendingSaves = useStore(storeApi, (s) => s.pendingSaveCount);
  const previousPending = useRef(pendingSaves);
  useEffect(() => {
    const settled = previousPending.current > 0 && pendingSaves === 0;
    previousPending.current = pendingSaves;
    if (settled && refreshAfterSave !== false) refresh();
  }, [pendingSaves, refreshAfterSave, refresh]);
  useLayoutEffect(() => {
    statusRef.current = state.status;
  });
  const retry = useCallback(() => {
    if (statusRef.current === "error") setTick((t) => t + 1);
  }, []);
  const loading = state.status === "loading" || state.status === "stale";

  return useMemo(() => ({ ...state, loading, refresh, retry }), [state, loading, refresh, retry]);
}

/** Props for {@link DataGridServerAggregateReporter}. */
export type DataGridServerAggregateReporterProps = UseDataGridServerAggregateOptions & {
  /** Called when the row, status, or error changes; hold the result in the parent's state and pass its `row` to a pinned band. */
  onChange: (result: ServerAggregateResult) => void;
};

/**
 * Bridges {@link useDataGridServerAggregate} out of the grid provider, like
 * `DataGridAggregateReporter`: render it as a child of the grid and keep the reported result in the
 * parent's state. Renders nothing.
 * @deprecated Pin `serverAggregateRow(options)` in a band and read `serverAggregates` of `useDataGridPinnedRows`, or call {@link useDataGridServerAggregate} in a component under the provider. Warns once in development.
 */
export function DataGridServerAggregateReporter(props: DataGridServerAggregateReporterProps): ReactNode {
  const storeApi = useDataGridStoreApi();
  if (process.env.NODE_ENV !== "production") warnOnce(storeApi, "deprecated server reporter", "[data-grid-pinned-rows] `DataGridServerAggregateReporter` is deprecated: use `serverAggregateRow(options)` in a band and read `serverAggregates`, or `useDataGridServerAggregate` in a component under the provider.");
  const { onChange, ...options } = props;
  const result = useDataGridServerAggregate(options);
  const onChangeRef = useRef(onChange);
  useLayoutEffect(() => {
    onChangeRef.current = onChange;
  });
  const reported = useRef<ServerAggregateResult | null>(null);
  useLayoutEffect(() => {
    // a StrictMode remount re-runs this effect with the result already reported
    if (reported.current === result) return;
    reported.current = result;
    reportChange(onChangeRef.current, result);
  }, [result]);
  return null;
}
