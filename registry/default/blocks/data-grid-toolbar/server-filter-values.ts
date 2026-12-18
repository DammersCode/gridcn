"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { AnyColumnDef, GridErrorEvent } from "@/registry/default/blocks/data-grid/data-grid";
import { emitAddonError, serverSpecOf, useDataGridSelector, useDataGridStoreApi } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { isRecord } from "@/registry/default/blocks/data-grid/data-grid-sdk-shared";
import { MAX_SET_FILTER_ENTRIES } from "./apply-set-filter";
import { columnMatchCase, customOperatorsOf, narrowingFilters } from "./distinct-values";
import type { SetFilterOption } from "./set-filter-list";
import { useToolbarLabels } from "./toolbar-labels";

const MAX_LABEL_LENGTH = 1000;

export type ServerFilterOption = SetFilterOption & { text: string };

export type ServerFilterValues = {
  /** `"loading"` keeps the previous `options` while a new search runs; `"error"` keeps them too. */
  status: "loading" | "ready" | "error";
  options: readonly ServerFilterOption[];
  /** Key to text of every value an answer showed since the first request: a search narrows `options`, not this. */
  known: ReadonlyMap<string, string>;
  capped: boolean;
};

/** Adds `options` to `known` and drops the first-seen entries beyond `MAX_SET_FILTER_ENTRIES`, never one of `options` or `pinned`. */
export function mergeKnownValues(
  known: ReadonlyMap<string, string>,
  options: readonly ServerFilterOption[],
  pinned: ReadonlyMap<string, unknown> = new Map(),
): Map<string, string> {
  const merged = new Map(known);
  for (const option of options) merged.set(option.key, option.text);
  const current = new Set(options.map((option) => option.key));
  for (const key of merged.keys()) {
    if (merged.size <= MAX_SET_FILTER_ENTRIES) break;
    if (!current.has(key) && !pinned.has(key)) merged.delete(key);
  }
  return merged;
}

/** Reads an untrusted provider response: string values only, one entry per lowercase value, at most {@link MAX_SET_FILTER_ENTRIES}. `capped` when the grid cut the list or the answer says `truncated: true`. `null` when the shape is wrong. */
export function sanitizeServerValues(response: unknown, matchCase = false): { options: ServerFilterOption[]; capped: boolean } | null {
  if (!isRecord(response)) return null;
  const values = response["values"];
  if (!Array.isArray(values)) return null;
  const byKey = new Map<string, ServerFilterOption>();
  let capped = response["truncated"] === true;
  for (const entry of values) {
    if (!isRecord(entry)) continue;
    const value = entry["value"];
    if (typeof value !== "string") continue;
    const text = value.slice(0, MAX_LABEL_LENGTH);
    const key = matchCase ? text : text.toLowerCase();
    if (byKey.has(key)) continue;
    if (byKey.size >= MAX_SET_FILTER_ENTRIES) {
      capped = true;
      break;
    }
    const label = entry["label"];
    const count = entry["count"];
    byKey.set(key, {
      key,
      label: typeof label === "string" ? label.slice(0, MAX_LABEL_LENGTH) : text,
      text,
      count: typeof count === "number" && Number.isSafeInteger(count) && count >= 0 ? count : undefined,
    });
  }
  return { options: [...byKey.values()], capped };
}

const hasChoices = (column: AnyColumnDef): boolean => {
  const choices = isRecord(column.options) ? column.options["choices"] : undefined;
  return Array.isArray(choices) && choices.length > 0;
};

/** The custom operators whose list rows stay out of a value list, or `undefined` when none do. */
function listOperatorsOf(column: AnyColumnDef, cellTypes: Parameters<typeof customOperatorsOf>[1], exclude: boolean) {
  return exclude ? customOperatorsOf(column, cellTypes) : undefined;
}

/** Whether the set-value lists of `column` come from `fetchFilterValues`; a column with declared choices never does. */
export function useServerFilterValuesEnabled(column: AnyColumnDef): boolean {
  return useDataGridSelector((s) => s.fetchFilterValues !== undefined) && !hasChoices(column);
}

/**
 * The server set values of `column` for `search`, or `null` when the provider is absent or the column has
 * `choices`. A new `search`, a column switch, and unmount abort the request in flight; a stale result is dropped.
 */
export function useServerFilterValues(
  column: AnyColumnDef,
  search: string,
  pinned?: ReadonlyMap<string, unknown>,
  excludeCustomLists = true,
  onError?: (event: GridErrorEvent) => void,
): ServerFilterValues | null {
  const enabled = useServerFilterValuesEnabled(column);
  const storeApi = useDataGridStoreApi();
  const { headerFilterBlanks: blanks, headerFilterError } = useToolbarLabels().toolbar;
  const [result, setResult] = useState<ServerFilterValues>({ status: "loading", options: [], known: new Map(), capped: false });
  const columnId = column.id;
  const pinnedRef = useRef(pinned);
  const onErrorRef = useRef(onError);
  const errorTextRef = useRef(headerFilterError);
  useLayoutEffect(() => {
    pinnedRef.current = pinned;
    onErrorRef.current = onError;
    errorTextRef.current = headerFilterError;
  });

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    setResult((previous) => ({ ...previous, status: "loading" }));
    const fail = (error: unknown) => {
      setResult((previous) => ({ ...previous, status: "error" }));
      emitAddonError(onErrorRef.current, storeApi, { code: "filter-values-load-failed", message: errorTextRef.current, columnId, error });
    };
    const load = async () => {
      try {
        const state = storeApi.getState();
        const fetchValues = state.fetchFilterValues;
        if (!fetchValues) return;
        const custom = listOperatorsOf(column, state.cellTypes, excludeCustomLists);
        const filters = narrowingFilters(state, columnId, custom);
        const { searchByWord } = serverSpecOf(state);
        const response = await fetchValues({ columnId, query: search, filters, filterJoin: state.filterJoin, searchText: state.searchText, searchByWord, searchMode: state.searchMode, signal: controller.signal });
        if (controller.signal.aborted) return;
        const clean = sanitizeServerValues(response, columnMatchCase(column, state.cellTypes));
        if (!clean) {
          fail(new TypeError("fetchFilterValues resolved an answer without a values array"));
          return;
        }
        setResult((previous) => ({
          status: "ready",
          capped: clean.capped,
          options: clean.options,
          known: mergeKnownValues(previous.known, clean.options, pinnedRef.current),
        }));
      } catch (error) {
        if (!controller.signal.aborted) fail(error);
      }
    };
    // a microtask lets a StrictMode remount abort this run before it sends a request
    queueMicrotask(() => {
      if (!controller.signal.aborted) void load();
    });
    return () => controller.abort();
  }, [enabled, storeApi, column, columnId, search, excludeCustomLists]);

  const options = useMemo(
    () => result.options.map((option) => (option.key === "" ? { ...option, label: blanks } : option)),
    [result.options, blanks],
  );
  return enabled ? { ...result, options } : null;
}
