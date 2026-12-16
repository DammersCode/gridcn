"use client";

import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import { useQueryState } from "nuqs";
import {
  useDataGridActions,
  useDataGridAllColumns,
  useDataGridFilterState,
  useDataGridSearchText,
  useDataGridSortState,
} from "@/registry/default/blocks/data-grid/data-grid";
import { MAX_SPEC_SEARCH_LENGTH, pruneFilterSpecs, requestedGroupByOf, resolveCustomFilterOperators, setFilterListBound, setFilterValuesOf, useDataGridSelector, useDataGridStoreApi } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import type { ColumnLayout, FilterOperatorInput } from "@/registry/default/blocks/data-grid/data-grid";
import { serializeSortState, parseSortState } from "./sort-param";
import { serializeGroupBy, parseGroupBy } from "./group-param";
import { parseLayoutPart, serializeLayoutPart, type UrlLayoutPart } from "./layout-param";
import { serializeFilterState, parseFilterState } from "./filter-param";
import { parseLegacyJoin } from "./join-param";
import { prefixedKey, useWarnSharedPrefix } from "./prefixed-key";
// file-local declaration, so the literal below typechecks in consumers without @types/node
declare const process: { env: { NODE_ENV?: string | undefined } };

/** A part of the view spec that the URL state carries. */
export type UrlSpecPart = "sort" | "filter" | "search" | "group";

type UrlParams = Record<"sort" | "group" | "pivot" | "filter" | "join" | "q" | UrlLayoutPart, string>;

// Filter values and search text can hold personal data; a URL leaks them into history, logs, and Referer, so they sync only on request.
const DEFAULT_SPEC_PARTS: readonly UrlSpecPart[] = ["sort", "group"];

function choiceBoundsOf(columns: readonly { id: string; options?: unknown }[], state: Parameters<typeof setFilterListBound>[0]): Map<string, number | undefined> {
  return new Map(columns.map((c) => [c.id, setFilterListBound(state, c)]));
}

const DEFAULT_LAYOUT_PARTS: readonly UrlLayoutPart[] = ["order", "hidden"];

const LAYOUT_KEYS: Record<UrlLayoutPart, string> = { order: "cols", hidden: "hide", widths: "widths", pins: "pins" };
const isUrlLayoutPart = (part: string): part is UrlLayoutPart => Object.hasOwn(LAYOUT_KEYS, part);

function readUrlParams(prefix: string | undefined): UrlParams {
  const query = new URLSearchParams(window.location.search);
  const read = (key: string) => query.get(prefixedKey(prefix, key)) ?? "";
  return { sort: read("sort"), group: read("group"), pivot: read("pivot"), filter: read("filter"), join: read("join"), q: read("q"), order: read(LAYOUT_KEYS.order), hidden: read(LAYOUT_KEYS.hidden), widths: read(LAYOUT_KEYS.widths), pins: read(LAYOUT_KEYS.pins) };
}

function unknownLayoutIdsOf(part: Partial<ColumnLayout>, known: ReadonlySet<string>): string[] {
  const ids = part.order ?? part.hidden ?? Object.keys(part.widths ?? part.pins ?? {});
  return ids.filter((id) => !known.has(id));
}

/** Dev-only warning, core's `warnDev` pattern with this add-on's own prefix (import-boundary rule: add-ons import only from core's block-root barrel). */
function warnDev(message: string): void {
  if (process.env.NODE_ENV !== "production") console.warn(`[data-grid-url-state] ${message}`);
}

/** Options for {@link useDataGridUrlState}. */
export type UseDataGridUrlStateOptions = {
  /** Namespaces the `sort`/`group`/`pivot`/`filter`/`join`/`q` URL keys and the layout keys (`cols`, `hide`, `widths`, `pins`) as `<prefix>_<key>`, so multiple grids can coexist on one page. */
  prefix?: string | undefined;
  /**
   * View-spec parts synced to the URL: `sort` (`sort`), `group` (`group`: the `groupBy` columns, and `pivot`: the pivot column; expanded groups stay out), `filter` (`filter` and the top-level `join`), and `search` (`q`).
   * `[]` turns spec sync off. Default `["sort", "group"]`: filter values and search text reach the URL, browser history, server logs, and `Referer` only when you list `"filter"` and `"search"`.
   */
  spec?: readonly UrlSpecPart[] | undefined;
  /**
   * Layout parts synced to the URL under `cols` (`order`), `hide` (`hidden`), `widths`, and `pins`.
   * A part is written only while it differs from the layout the grid started with. `[]` turns
   * layout sync off. Default `["order", "hidden"]`.
   */
  layout?: readonly UrlLayoutPart[] | undefined;
  /**
   * Applies the URL to the grid when the user navigates back or forward (`popstate`), as `applyFromUrl()` does.
   * Set `false` to apply the URL yourself. Default `true`.
   */
  enableNavigationSync?: boolean | undefined;
};

/** Result of {@link useDataGridUrlState}. */
export type UseDataGridUrlStateResult = {
  /**
   * Re-applies the current URL params to the store. A dropped param warns once per column and text. Unlike
   * the mount apply, a param missing from the URL clears its sort, filter, or search, and a
   * missing layout param resets that synced layout part to the layout the grid started with. Call
   * it when the URL changed outside the grid's own writes —
   * back/forward, a framework `setSearchParams`, or a query-only route change — since mount
   * applies exactly once and the store is the source of truth afterwards. Back and forward call it
   * already unless `enableNavigationSync` is `false`.
   */
  applyFromUrl: () => void;
};

/** Every URL param as nuqs state with its setter; a missing param reads as `""`. */
function useUrlParams(prefix: string | undefined) {
  const queryOptions = { defaultValue: "", parse: (v: string) => v, serialize: (v: string) => v, history: "replace" } as const;
  const [sortParam, setSortParam] = useQueryState(prefixedKey(prefix, "sort"), queryOptions);
  const [groupParam, setGroupParam] = useQueryState(prefixedKey(prefix, "group"), queryOptions);
  const [pivotParam, setPivotParam] = useQueryState(prefixedKey(prefix, "pivot"), queryOptions);
  const [filterParam, setFilterParam] = useQueryState(prefixedKey(prefix, "filter"), queryOptions);
  const [joinParam, setJoinParam] = useQueryState(prefixedKey(prefix, "join"), queryOptions);
  const [searchParam, setSearchParam] = useQueryState(prefixedKey(prefix, "q"), queryOptions);
  const [orderParam, setOrderParam] = useQueryState(prefixedKey(prefix, LAYOUT_KEYS.order), queryOptions);
  const [hiddenParam, setHiddenParam] = useQueryState(prefixedKey(prefix, LAYOUT_KEYS.hidden), queryOptions);
  const [widthsParam, setWidthsParam] = useQueryState(prefixedKey(prefix, LAYOUT_KEYS.widths), queryOptions);
  const [pinsParam, setPinsParam] = useQueryState(prefixedKey(prefix, LAYOUT_KEYS.pins), queryOptions);
  const params: UrlParams = { sort: sortParam, group: groupParam, pivot: pivotParam, filter: filterParam, join: joinParam, q: searchParam, order: orderParam, hidden: hiddenParam, widths: widthsParam, pins: pinsParam };
  const setters = { setSortParam, setGroupParam, setPivotParam, setFilterParam, setJoinParam, setSearchParam, layout: { order: setOrderParam, hidden: setHiddenParam, widths: setWidthsParam, pins: setPinsParam } };
  return { params, setters };
}

type UrlParamState = ReturnType<typeof useUrlParams>;

type ApplyUrlInput = {
  actions: ReturnType<typeof useDataGridActions>;
  storeApi: ReturnType<typeof useDataGridStoreApi>;
  allColumns: ReturnType<typeof useDataGridAllColumns>;
  operatorInput: (columnId: string, operator: string) => FilterOperatorInput | undefined;
  layoutParts: string;
  syncSort: boolean;
  syncGroup: boolean;
  syncFilter: boolean;
  syncSearch: boolean;
};

/** Distinct warned texts a grid remembers; past it a new text stays silent, as `warnDevOnce` does. */
const MAX_WARNED_TEXTS = 100;

/** The apply of the URL params to the store; `keepMountDefaults` keeps the grid's state for an absent param. */
function useUrlApplier({ actions, storeApi, allColumns, operatorInput, layoutParts, syncSort, syncGroup, syncFilter, syncSearch }: ApplyUrlInput) {
  const warnedTexts = useRef(new Set<string>());
  return useCallback((keepMountDefaults: boolean, params: UrlParams) => {
    // A back or forward step can apply the same stale param again, so each text warns once.
    const warnOnce = (message: string, key = message) => {
      if (warnedTexts.current.has(key) || warnedTexts.current.size >= MAX_WARNED_TEXTS) return;
      warnedTexts.current.add(key);
      warnDev(message);
    };
    const initialLayout = storeApi.getInitialState().columnLayout;
    const knownIds = new Set(allColumns.map((c) => c.id));
    const layoutPatch: Partial<ColumnLayout> = {};
    const unknownLayoutIds: string[] = [];
    for (const part of layoutParts ? layoutParts.split(",").filter(isUrlLayoutPart) : []) {
      const parsed = parseLayoutPart(part, params[part]);
      if (parsed[part] !== undefined) {
        unknownLayoutIds.push(...unknownLayoutIdsOf(parsed, knownIds));
        Object.assign(layoutPatch, parsed);
      } else if (!keepMountDefaults) {
        Object.assign(layoutPatch, { [part]: initialLayout[part] });
      }
    }
    if (process.env.NODE_ENV !== "production" && unknownLayoutIds.length > 0) warnOnce(`dropped ${unknownLayoutIds.length} URL layout entries for removed columns`, `layout ${unknownLayoutIds.join(" ")}`);
    // Drop specs a shared link must not apply: a removed column, or one the integrator excluded from sorting, filtering, or grouping. Each drop dev-warns.
    const sortableIds = new Set(allColumns.filter((c) => c.sortable !== false).map((c) => c.id));
    const filterableIds = new Set(allColumns.filter((c) => c.filterable !== false).map((c) => c.id));
    const parsedSorts = parseSortState(params.sort);
    const sorts = parsedSorts.filter((spec) => {
      if (sortableIds.has(spec.columnId)) return true;
      if (process.env.NODE_ENV !== "production") warnOnce(`dropped URL sort spec for removed or unsortable column "${spec.columnId}"`);
      return false;
    });
    const groupableIds = new Set(allColumns.filter((c) => c.groupable !== false).map((c) => c.id));
    const groups = parseGroupBy(params.group).filter((id) => {
      if (groupableIds.has(id)) return true;
      if (process.env.NODE_ENV !== "production") warnOnce(`dropped URL group for removed or ungroupable column "${id}"`);
      return false;
    });
    const choiceBounds = choiceBoundsOf(allColumns, storeApi.getState());
    const unknownChoices = new Map<string, number>();
    const parsedFilters = parseFilterState(params.filter, {
      maxChoices: (columnId) => choiceBounds.get(columnId),
      operatorInput,
      choiceValues: setFilterValuesOf(storeApi.getState()),
      onUnknownChoices: (columnId, count) => unknownChoices.set(columnId, (unknownChoices.get(columnId) ?? 0) + count),
    });
    for (const [columnId, count] of unknownChoices) {
      if (process.env.NODE_ENV !== "production") warnOnce(`dropped ${count} URL filter values outside the column choices and data values of "${columnId}"`, `choices ${columnId} ${count}`);
    }
    const rootJoin = parseLegacyJoin(params.join);
    const filters = pruneFilterSpecs(parsedFilters, (spec) => {
      if (filterableIds.has(spec.columnId)) return true;
      if (process.env.NODE_ENV !== "production") warnOnce(`dropped URL filter spec for removed or unfilterable column "${spec.columnId}"`);
      return false;
    }, true);
    // On mount an absent param keeps the grid's initial state; a re-apply mirrors the URL, so a removed param clears its state.
    if (syncSort && (sorts.length > 0 || !keepMountDefaults)) actions.setSortState(sorts);
    if (syncGroup && storeApi.getState().groupingEnabled && (groups.length > 0 || !keepMountDefaults)) actions.setGroupBy(groups);
    const pivotId = parseGroupBy(params.pivot)[0];
    const pivot = pivotId !== undefined && groupableIds.has(pivotId) && !groups.includes(pivotId) ? pivotId : undefined;
    if (process.env.NODE_ENV !== "production" && pivotId !== undefined && pivot === undefined) warnOnce(`dropped URL pivot for removed, ungroupable, or grouped column "${pivotId}"`);
    if (syncGroup && storeApi.getState().groupingEnabled && (pivot !== undefined || !keepMountDefaults)) actions.setPivot({ columnIds: pivot === undefined ? [] : [pivot] });
    if (syncFilter && (filters.length > 0 || rootJoin === "or" || !keepMountDefaults)) {
      actions.setFilterState(filters);
      actions.setFilterJoin(rootJoin);
    }
    if (syncSearch && (params.q || !keepMountDefaults)) actions.setSearchText(params.q.slice(0, MAX_SPEC_SEARCH_LENGTH));

    if (Object.keys(layoutPatch).length > 0) actions.setColumnLayout(layoutPatch);
  }, [actions, allColumns, operatorInput, storeApi, syncSort, syncGroup, syncFilter, syncSearch, layoutParts]);
}

type ApplyUrl = ReturnType<typeof useUrlApplier>;

/** Applies the URL on mount and on back or forward; refs to the latest nuqs setters, and `noteWrite`, which records the query a write leaves. */
function useUrlNavigationSync({ params, setters }: UrlParamState, applyUrl: ApplyUrl, prefix: string | undefined, enableNavigationSync: boolean) {
  // The nuqs setters change on an external URL change (back, forward, setSearchParams). Refs keep them
  // out of the write-back deps, so an external change does not re-run a write-back that stomps the new
  // URL value before applyFromUrl reads it.
  const settersRef = useRef(setters);
  // The query of the last popstate or of the last write: a popstate with the same query (a hash-only navigation) changes nothing.
  const seenSearchRef = useRef<string | null>(null);
  const noteWrite = (written: Promise<unknown>) => void written.then(() => (seenSearchRef.current = window.location.search), () => {});
  const applyUrlRef = useRef(applyUrl);
  const currentParamsRef = useRef(params);
  useLayoutEffect(() => {
    settersRef.current = setters;
    applyUrlRef.current = applyUrl;
    currentParamsRef.current = params;
  });
  const applyFromUrl = useCallback(() => applyUrlRef.current(false, currentParamsRef.current), []);

  // apply URL -> store exactly once on mount; afterwards the store is the source of truth and
  // this effect's own writes below must not be re-read back as if they were external URL edits.
  const appliedRef = useRef(false);
  useEffect(() => {
    if (appliedRef.current) return;
    appliedRef.current = true;
    applyUrl(true, params);
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!enableNavigationSync) return;
    if (seenSearchRef.current === null) seenSearchRef.current = window.location.search;
    const onPopState = () => {
      if (window.location.search === seenSearchRef.current) return;
      seenSearchRef.current = window.location.search;
      applyUrlRef.current(false, readUrlParams(prefix));
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [enableNavigationSync, prefix]);
  return { settersRef, noteWrite, appliedRef, applyFromUrl };
}

type UrlWriteBackInput = Pick<ApplyUrlInput, "storeApi" | "allColumns" | "operatorInput" | "layoutParts" | "syncSort" | "syncGroup" | "syncFilter" | "syncSearch"> & {
  latest: ReturnType<typeof useUrlNavigationSync>;
  sortState: ReturnType<typeof useDataGridSortState>;
  groupBy: ReturnType<typeof requestedGroupByOf>;
  pivotColumnIds: readonly string[];
  filterState: ReturnType<typeof useDataGridFilterState>;
  filterJoin: "and" | "or";
  searchText: string;
  columnLayout: ColumnLayout;
};

/** Writes each synced store part back to its URL param after the mount apply. */
function useUrlWriteBack(input: UrlWriteBackInput): void {
  const { storeApi, allColumns, operatorInput, layoutParts, syncSort, syncGroup, syncFilter, syncSearch, latest } = input;
  const { sortState, groupBy, pivotColumnIds, filterState, filterJoin, searchText, columnLayout } = input;
  const { settersRef, noteWrite, appliedRef } = latest;
  useEffect(() => {
    if (!appliedRef.current || !syncSort) return;
    noteWrite(settersRef.current.setSortParam(serializeSortState(sortState) || null));
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [sortState]);

  useEffect(() => {
    if (!appliedRef.current || !syncGroup) return;
    noteWrite(settersRef.current.setGroupParam(serializeGroupBy(groupBy) || null));
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [groupBy]);

  useEffect(() => {
    if (!appliedRef.current || !syncGroup) return;
    noteWrite(settersRef.current.setPivotParam(serializeGroupBy(pivotColumnIds) || null));
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [pivotColumnIds]);

  useEffect(() => {
    if (!appliedRef.current || !syncFilter) return;
    const choiceBounds = choiceBoundsOf(allColumns, storeApi.getState());
    noteWrite(settersRef.current.setFilterParam(serializeFilterState(filterState, { operatorInput, maxChoices: (columnId) => choiceBounds.get(columnId) }) || null));
    noteWrite(settersRef.current.setJoinParam(filterJoin === "or" ? "or" : null));
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [filterState, filterJoin]);

  const lastWrittenLayoutRef = useRef<Partial<Record<UrlLayoutPart, string>> | null>(null);
  useEffect(() => {
    if (!appliedRef.current) return;
    const initialLayout = storeApi.getInitialState().columnLayout;
    const previous = lastWrittenLayoutRef.current;
    const next: Partial<Record<UrlLayoutPart, string>> = {};
    for (const part of layoutParts ? layoutParts.split(",").filter(isUrlLayoutPart) : []) {
      const value = serializeLayoutPart(part, columnLayout);
      next[part] = value === serializeLayoutPart(part, initialLayout) ? "" : value;
      if (previous && part in previous && previous[part] !== next[part]) noteWrite(settersRef.current.layout[part](next[part] || null));
    }
    lastWrittenLayoutRef.current = next;
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [columnLayout, layoutParts]);

  // The search text is already debounced by the input; the adapter coalesces the writes, so none is waited for here.
  useEffect(() => {
    if (!appliedRef.current || !syncSearch) return;
    noteWrite(settersRef.current.setSearchParam(searchText.slice(0, MAX_SPEC_SEARCH_LENGTH) || null));
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [searchText]);
}

/**
 * Syncs the grid store's sort and group state, and with `spec` its filter and search state, with the URL via
 * nuqs: applies any URL params to the store once on mount, then writes store changes back to the
 * URL (replacing, never pushing, history entries). Requires a `NuqsAdapter` (or the testing
 * adapter) above it in the tree — nuqs itself is router-agnostic. Writes are not delayed: the search
 * input debounces typing and nuqs coalesces the `history.replaceState` calls. A filter group lives inside the `filter` param. The join of the top-level
 * list is the `join` param: `join=or` when the list joins with "or", absent for "and".
 *
 * The URL→store direction runs on mount and on back/forward (`enableNavigationSync`); otherwise the store
 * wins. `applyFromUrl()` re-runs the apply when the URL changed outside the grid's own writes.
 */
export function useDataGridUrlState(options: UseDataGridUrlStateOptions = {}): UseDataGridUrlStateResult {
  const { prefix, layout = DEFAULT_LAYOUT_PARTS, spec: specParts = DEFAULT_SPEC_PARTS, enableNavigationSync = true } = options;
  const syncSort = specParts.includes("sort");
  const syncGroup = specParts.includes("group");
  const syncFilter = specParts.includes("filter");
  const syncSearch = specParts.includes("search");
  useWarnSharedPrefix("useDataGridUrlState", prefix);
  const layoutParts = layout.join(",");
  const actions = useDataGridActions();
  const storeApi = useDataGridStoreApi();
  const allColumns = useDataGridAllColumns();
  const operatorInput = useCallback(
    (columnId: string, operator: string): FilterOperatorInput | undefined => {
      const column = allColumns.find((c) => c.id === columnId);
      if (!column) return undefined;
      const custom = resolveCustomFilterOperators(column, column.type ? storeApi.getState().cellTypes[column.type] : undefined).get(operator);
      return custom && (custom.input ?? "single");
    },
    [allColumns, storeApi],
  );
  const sortState = useDataGridSortState();
  const groupBy = useDataGridSelector(requestedGroupByOf);
  const pivotColumnIds = useDataGridSelector((s) => s.pivotColumnIds);
  const filterState = useDataGridFilterState();
  const filterJoin = useDataGridSelector((s) => s.filterJoin);
  const searchText = useDataGridSearchText();
  const columnLayout = useDataGridSelector((s) => s.columnLayout);

  const url = useUrlParams(prefix);
  const sync = { storeApi, allColumns, operatorInput, layoutParts, syncSort, syncGroup, syncFilter, syncSearch };
  const applyUrl = useUrlApplier({ ...sync, actions });
  const latest = useUrlNavigationSync(url, applyUrl, prefix, enableNavigationSync);
  useUrlWriteBack({ ...sync, latest, sortState, groupBy, pivotColumnIds, filterState, filterJoin, searchText, columnLayout });

  return { applyFromUrl: latest.applyFromUrl };
}
