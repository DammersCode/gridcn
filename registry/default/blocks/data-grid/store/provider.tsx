"use client";

import { createContext, use, useEffect, useId, useImperativeHandle, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import type { StoreApi } from "zustand/vanilla";
import { useStore } from "zustand";
import { useStoreWithEqualityFn } from "zustand/traditional";
import { apiHandleOf } from "./api";
import { DataGridStoreContext, DataPropRowsContext } from "./store-context";
import { checkDevGuardrails, checkDuplicateColumnIds, checkUnresolvableColumnTypes, warnExternalStoreSyncPropsOnce, type GuardrailWarnings } from "./commit";
import { holeRowId, rowIdAtViewRow } from "./compute";
import { emitFromListener } from "./data-write-core";
import { getInternalActions } from "./internal-actions";
import { createDataGridStore } from "./create-store";
import { watchClientViewOverHoles } from "./hole-view-guard";
import { useStableLabels } from "./stable-labels";
import { applyServerWiring } from "./server-wiring";
import { withRenamedHandlers } from "./renamed-names";
import { createWarnOnce } from "../is-dev";
import { toInternalSyncProps } from "./types";
import { withDefaultColumn } from "./default-column";
import { useCheckedRowIds } from "./checked-row-ids";
import { applyFunctionSeeds } from "./function-seed";
import type { AnyColumnDef, DataGridActions, DataGridProviderProps, DataGridStoreState, DataGridStoreStateOf, DataGridSyncProps, ExternalStoreProps, InternalSyncProps, RowIdProps } from "./types";
import type { ViewCellRef, ViewCoord } from "../types";
import { dataIndexAt } from "./view-rows";
import { fieldOf } from "../lib/typed";

/** The event payload for a cursor: the record's stable id (the index-derived placeholder id for an unloaded hole) plus its view position. */
function activeCellEvent(s: DataGridStoreState, coord: ViewCoord): ViewCellRef {
  const dataRowIndex = dataIndexAt(s, coord.row);
  const row = dataRowIndex === undefined ? undefined : s.data[dataRowIndex];
  return {
    rowId: dataRowIndex === undefined ? "" : row === undefined ? holeRowId(dataRowIndex) : s.getRowId(row, dataRowIndex),
    columnId: s.visibleColumns[coord.col]?.id ?? "",
    viewRowIndex: coord.row,
    viewColumnIndex: coord.col,
  };
}

/**
 * Wires `onActiveCellChange`: one `storeApi.subscribe` on `state.activeCell` that fires on a coord
 * move (the cursor following its record or column included), a clear, or a different record or
 * column under the cursor (a lazy load, a clamp). Re-selecting the same cell on the same record and
 * column does not fire.
 */
function subscribeActiveCellChange(store: StoreApi<DataGridStoreState>): () => void {
  return store.subscribe((state, prevState) => {
    if (!state.onActiveCellChange) return;
    const next = state.activeCell;
    const prev = prevState.activeCell;
    const viewChanged =
      state.viewIndex !== prevState.viewIndex || state.data !== prevState.data || state.getRowId !== prevState.getRowId;
    const columnsChanged = state.visibleColumns !== prevState.visibleColumns;
    if (next === prev && !viewChanged && !columnsChanged) return;
    if (next !== null && prev !== null && next.row === prev.row && next.col === prev.col) {
      const columnMoved = columnsChanged && prevState.visibleColumns[prev.col]?.id !== state.visibleColumns[next.col]?.id;
      const recordMoved = viewChanged && rowIdAtViewRow(prevState, prev.row) !== rowIdAtViewRow(state, next.row);
      if (!columnMoved && !recordMoved) return;
    } else if (next === prev) {
      return;
    }
    const onActiveCellChange = state.onActiveCellChange;
    const event = next === null ? null : activeCellEvent(state, next);
    emitFromListener("onActiveCellChange", () => onActiveCellChange(event));
  });
}

const GridInstanceIdContext = createContext<string>("");

/**
 * This provider instance's id (a React `useId` value, stamped on the grid's root and toolbar
 * as `data-grid-instance`). Two grids on one page each get a distinct id, so DOM scoping checks
 * (the toolbar's mod+F capture) match this grid only.
 */
export function useDataGridInstanceId(): string {
  const instanceId = use(GridInstanceIdContext);
  if (instanceId === "") {
    throw new Error("[data-grid] this hook must be used inside a <DataGridProvider>.");
  }
  return instanceId;
}

/**
 * Mounts one store instance per grid (multiple grids per page each get their
 * own instance) and keeps it in sync with the consumer's live props.
 *
 * The public override for code OUTSIDE the provider's subtree: an `onDataChange` closure,
 * a WebSocket handler, or a sibling control can hold the returned `actions` (stable for the
 * store's lifetime) and the full zustand `StoreApi` without rendering a capture component inside
 * the provider. Pass the returned `store` to `DataGridProvider`'s `store` prop to feed the grid;
 * the sync loop stays here, so pass the same live props to this hook that the grid renders from.
 *
 * Generic over the consumer's row type `TData` — pass real `ColumnDef<TData, TValue>[]`
 * and a real `getRowId` without an unsafe cast; the internal store stays row-agnostic.
 */
export function useDataGridStoreProps<TData>(props: DataGridSyncProps<TData> & RowIdProps<TData>): {
  store: StoreApi<DataGridStoreState>;
  actions: DataGridActions<TData>;
} {
  const { store, actions } = useGridStoreCore(props, undefined);
  return { store, actions };
}

/** The recompute-phase slice: the inputs of derived state (`_syncProps` rebuilds the view index and search matches over them). */
const RECOMPUTE_KEYS = ["data", "columns", "getRowId", "cellTypes", "sortState", "sortMode", "sortLocale", "ignoreDiacritics", "filterMode", "filterState", "filterJoin", "searchText", "searchMode", "selection", "defaultColumn", "columnLayout", "columnGroups", "locale", "totalRowCount", "pageSize", "page", "groupBy", "expanded", "groupMode", "groupLayout", "pivot", "getParentId", "getRowHeight", "detailHeight", "hasDetail", "detailExpanded"] as const satisfies readonly (keyof DataGridSyncProps)[];
/** Seed-only props: applied once at store creation, ignored on later renders — in neither sync phase. */
const SEED_KEYS = ["defaultData", "defaultCheckedRowIds", "defaultColumnLayout", "defaultSelection", "defaultSortState", "defaultFilterState", "defaultFilterJoin", "defaultSearchText", "defaultPageSize", "defaultPage", "defaultGroupBy", "defaultExpanded", "defaultPivot", "defaultDetailExpanded", "tree", "checkSubtree", "detail"] as const satisfies readonly (keyof DataGridSyncProps)[];
/** The config-phase slice: everything that feeds no derived state — `readOnly`, `keymap`, the `enable*` flags, and every callback. */
const CONFIG_KEYS = [
  "readOnly",
  "checkedRowIds",
  "onCheckedRowIdsChange",
  "locale",
  "keymap",
  "onDataChange",
  "validateRow",
  "processCellForClipboard",
  "processCellFromClipboard",
  "processPaste",
  "sanitizeClipboardFormulas",
  "copyHeaders",
  "rowMarkers",
  "enableRowSelection",
  "enableMultiRowSelection",
  "enableMultiSort",
  "isRowSelectable",
  "selectableFilter",
  "enableRowDelete",
  "enablePasteNewRows",
  "checkedRowsLifetime",
  "totalRowCount",
  "announceResults",
  "onBeforeDeleteRows",
  "inputDebounceMs",
  "maxWriteCells",
  "onPageSizeChange",
  "pageSizeOptions",
  "onPageChange",
  "gateTimeoutMs",
  "onRowActionSkipped",
  "onGateAborted",
  "onSave",
  "saveTimeoutMs",
  "onSaveRejected",
  "resolveSaveConflict",
  "onError",
  "fetchFilterValues",
  "enableColumnSelection",
  "enableRangeSelection",
  "enableMultiRange",
  "enableColumnResize",
  "enableColumnReorder",
  "enableColumnPinning",
  "headerClickBehavior",
  "labels",
  "createRow",
  "spareRow",
  "spareColumn",
  "enablePasteNewColumns",
  "columnActions",
  "onBeforeDeleteColumns",
  "duplicateRow",
  "commands",
  "onSortStateChange",
  "onFilterStateChange",
  "onSortChange",
  "onFilterChange",
  "onFilterJoinChange",
  "onSearchTextChange",
  "plugins",
  "autosizeOnMount",
  "onColumnLayoutChange",
  "onColumnResizing",
  "onSelectionChange",
  "onActiveCellChange",
  "onBeforeEditStart",
  "onEditStart",
  "onEditEnd",
  "onEditRejected",
  "onValidationError",
  "onCellDoubleClick",
  "onCellContextMenu",
  "onCellClick",
  "onCellKeyDown",
  "onRenderedRowsChange", "onGroupByChange", "onExpandedChange", "isExpandedByDefault", "onPivotChange", "serverHeld", "atResultEnd", "serverPageSize", "treeToggleColumn", "onDetailExpandedChange", "detailToggleColumn", "keepDetailsMounted", "renderDetail",
] as const satisfies readonly (keyof InternalSyncProps)[];

/** Fails the compile when a new sync prop lands in no slice list (a silently-unsynced prop). */
const _syncSliceExhaustive: (Exclude<keyof DataGridSyncProps, (typeof RECOMPUTE_KEYS)[number] | (typeof SEED_KEYS)[number] | (typeof CONFIG_KEYS)[number]> extends never ? true : never) = true;
void _syncSliceExhaustive;

/** True when any of `keys` differs by reference between `last` and `next`. */
function sliceChanged(last: InternalSyncProps, next: InternalSyncProps, keys: readonly (keyof InternalSyncProps)[]): boolean {
  for (const key of keys) {
    if (key === "labels" ? !sameLabels(last.labels, next.labels) : last[key] !== next[key]) return true;
  }
  return false;
}

/** Structural equality for a labels object: nested plain objects by content, strings by value, functions by identity. */
export function sameLabels(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every((key) => Object.hasOwn(b, key) && sameLabels(fieldOf(a, key), fieldOf(b, key)));
}

function once<T>(make: () => T): () => T {
  let made: { value: T } | null = null;
  return () => (made ??= { value: make() }).value;
}

/**
 * The store-ownership core shared by {@link useDataGridStoreProps} and `DataGridProvider`'s
 * default (self-creating) path — one sync loop, guardrail checks, and subscription wiring for
 * both. When `externalStore` is set the hook owns nothing: no creation, no sync, no
 * subscriptions; the consumer's own `useDataGridStoreProps` call drives the store, and this
 * instance only supplies the context value.
 *
 * The sync runs in two phases, each with no deps array (the slice compare against the last
 * synced slice is the gate): a layout effect writes the config slice so a `readOnly` flip is
 * live before the browser paints or dispatches the next event, and a passive effect writes the
 * recompute slice so the O(n log n) view rebuild stays off the layout-effect path.
 */
function useGridStoreCore<TData>(
  props: DataGridSyncProps<TData>,
  externalStore: StoreApi<DataGridStoreState> | undefined,
): { store: StoreApi<DataGridStoreState>; actions: DataGridActions } {
  const stableLabels = useStableLabels(props.labels);
  // defaultColumn folds into columns here, so an inline object with equal fields changes nothing.
  const [warnRenamedOnce] = useState(createWarnOnce);
  // After the wiring: a hook's handler joins once, and an old-name prop after the spread joins it.
  const internalInit = toInternalSyncProps(withRenamedHandlers(applyServerWiring({ ...props, labels: stableLabels, columns: withDefaultColumn(props.columns, props.defaultColumn), defaultColumn: undefined }), warnRenamedOnce));
  // Lazy: a shell with an external store must not build the initial view over the full dataset.
  // StrictMode runs a useState initializer twice, so it only makes the thunk; one store, one view build.
  const [ownedStore] = useState(() =>
    once(() => {
      const created = createDataGridStore(internalInit);
      getInternalActions(created)._armPageReset(false);
      return created;
    }),
  );
  const store = externalStore ?? ownedStore();
  const prevColumns = useRef<readonly AnyColumnDef[] | undefined>(undefined);
  const prevData = useRef<readonly unknown[] | undefined>(undefined);
  const warnedColumnTypes = useRef<Set<string>>(new Set());
  const warnedDuplicateColumnIds = useRef<Set<string>>(new Set());
  const guardrailWarnings = useRef<GuardrailWarnings>(new Set());
  const lastConfig = useRef<InternalSyncProps | null>(null);
  const lastRecompute = useRef<InternalSyncProps | null>(null);

  // One subscription per own store; an external store's owner subscribes it, or onSelectionChange fires twice.
  // Runs after every descendant's mount effect, so a URL or saved-view apply on mount stays quiet.
  useEffect(() => {
    getInternalActions(store)._armResultsAnnouncement();
    getInternalActions(store)._armPageReset(true);
  }, [store]);
  // A layout effect: before the paint, and before a descendant's passive mount restore (URL state), which then wins.
  useLayoutEffect(() => {
    if (!externalStore) applyFunctionSeeds(store, internalInit);
    // The seeds apply once per store.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [store, externalStore]);
  useEffect(() => {
    if (externalStore) return;
    return getInternalActions(store)._subscribeSelection();
  }, [store, externalStore]);
  useEffect(() => {
    if (externalStore) return;
    return subscribeActiveCellChange(store);
  }, [store, externalStore]);
  useEffect(() => {
    if (externalStore) return;
    return watchClientViewOverHoles(store);
  }, [store, externalStore]);
  useEffect(() => {
    if (externalStore) return;
    return getInternalActions(store)._subscribeEditEnd();
  }, [store, externalStore]);

  useEffect(() => {
    if (externalStore) return;
    getInternalActions(store)._syncPluginClaims();
  });
  useEffect(() => {
    if (externalStore) return;
    getInternalActions(store)._armWrites();
    return () => {
      getInternalActions(store)._disposeWrites();
      getInternalActions(store)._releasePluginClaims();
    };
  }, [store, externalStore]);

  // Config phase: the slice that feeds no derived state. The layout timing closes the write
  // window between the commit and the passive effects, so a `readOnly` flip blocks a keydown
  // that arrives right after the commit.
  useLayoutEffect(() => {
    if (externalStore) return;
    const last = lastConfig.current;
    if (last !== null && !sliceChanged(last, internalInit, CONFIG_KEYS)) return;
    lastConfig.current = internalInit;
    getInternalActions(store)._syncConfig(internalInit);
  });

  // Recompute phase: the derived-state inputs, off the layout-effect path.
  useEffect(() => {
    if (externalStore) return;
    const last = lastRecompute.current;
    if (last !== null && !sliceChanged(last, internalInit, RECOMPUTE_KEYS)) return;
    lastRecompute.current = internalInit;
    checkDevGuardrails(internalInit, prevColumns.current, prevData.current, guardrailWarnings.current);
    checkDuplicateColumnIds(internalInit.columns, warnedDuplicateColumnIds.current);
    prevColumns.current = internalInit.columns;
    prevData.current = internalInit.data;
    getInternalActions(store)._syncProps(internalInit);
    checkUnresolvableColumnTypes(internalInit.columns, store.getState().cellTypes, warnedColumnTypes.current);
  });
  // After the recompute effect, so controlled ids resolve against the data of the same render.
  useCheckedRowIds(store, props.checkedRowIds, props.selection !== undefined, !externalStore);

  return { store, actions: store.getState().actions };
}

/**
 * Provides the grid's store to the component subtree. By default it self-creates the store via
 * the same ownership core as {@link useDataGridStoreProps}; pass `store` to serve a
 * consumer-created store instead — then this component is a pure context shell and the sync
 * loop lives on the consumer's `useDataGridStoreProps` call. `ref` receives the grid's imperative handle.
 */
export function DataGridProvider<TData>(props: DataGridProviderProps<TData> & (ExternalStoreProps | RowIdProps<TData>)): ReactNode {
  const { store: externalStore, children, ref, ...syncProps } = props;
  const [shellWarnings] = useState<GuardrailWarnings>(() => new Set());
  // The prop union makes a sync prop next to `store` a compile error; this catches a cast/untyped caller.
  if (externalStore && Object.values(syncProps).some((v) => v !== undefined)) {
    warnExternalStoreSyncPropsOnce(shellWarnings);
  }
  // The rest's external-store branch types the sync keys as never; the core reads none of them when `externalStore` is set.
  const { store } = useGridStoreCore<TData>(syncProps as DataGridSyncProps<TData>, externalStore);
  const [mountedWithoutData] = useState(() => syncProps.data === undefined && syncProps.defaultData === undefined);
  const dataPropRows = externalStore || (syncProps.data?.length ?? 0) === 0 ? "none" : mountedWithoutData ? "adoptable" : "rows";
  useImperativeHandle(ref, () => apiHandleOf<TData>(store), [store]);
  // useId is hydration-safe and distinct per provider instance — two grids on one page each get their own id.
  const instanceId = useId();
  return (
    <DataGridStoreContext.Provider value={store}>
      <DataPropRowsContext.Provider value={dataPropRows}>
        <GridInstanceIdContext.Provider value={instanceId}>{children}</GridInstanceIdContext.Provider>
      </DataPropRowsContext.Provider>
    </DataGridStoreContext.Provider>
  );
}

/** Whether the `data` prop holds rows that the store has not adopted yet: the provider syncs it in a passive effect. */
export function useDataPropPending(): boolean {
  const dataPropRows = use(DataPropRowsContext);
  // A store mounted without data takes the first prop rows unless it wrote rows itself; its own emitted array waits for nothing.
  const storeEmpty = useDataGridStore((s) => (s.dataControlled || (dataPropRows === "adoptable" && s.dataWrite.lastEmittedData === null)) && s.data.length === 0 && s.data !== s.dataWrite.lastEmittedData && !s.dataWrite.echoes.seqOf.has(s.data));
  return dataPropRows !== "none" && storeEmpty;
}

/** Resolves the current grid's store, throwing with a clear message outside the provider. */
function useDataGridStoreApiInternal(): StoreApi<DataGridStoreState> {
  const store = use(DataGridStoreContext);
  if (!store) {
    throw new Error("[data-grid] this hook must be used inside a <DataGridProvider>.");
  }
  return store;
}

/** Selector hook that returns `null` outside a `DataGridProvider` instead of throwing. */
export function useOptionalDataGridStore<T>(selector: (state: DataGridStoreState) => T): T | null {
  const store = use(DataGridStoreContext);
  return useSyncExternalStore(
    store ? store.subscribe : noopSubscribe,
    () => (store ? selector(store.getState()) : null),
    () => (store ? selector(store.getState()) : null),
  );
}

function noopSubscribe(): () => void {
  return () => {};
}

export function useDataGridStore<T>(selector: (state: DataGridStoreState) => T): T {
  return useStore(useDataGridStoreApiInternal(), selector);
}

/**
 * Typed raw store selector for the current grid: `TData` types `state.data`, so a selector that
 * reads rows gets them back typed (the same erasure-boundary guarantee as the provider — every
 * row in `state.data` originated from this grid's own `TData`-typed `data`/`defaultData` prop).
 * Both type arguments are explicit at the call (`useDataGridSelector<Row, readonly Row[]>((s) => s.data)`);
 * prefer {@link createDataGridSelector}, which fixes `TData` at the factory and infers the result.
 * `eq` (default `Object.is`) controls re-renders, like `useStore`.
 */
export function useDataGridSelector<TData, TResult>(
  selector: (state: DataGridStoreStateOf<TData>) => TResult,
  eq?: (a: TResult, b: TResult) => boolean,
): TResult {
  return useStoreWithEqualityFn(useDataGridStoreApiInternal(), (s) => selector(s as DataGridStoreStateOf<TData>), eq); // the store is row-erased; the selector sees the caller's TData
}

/**
 * Creates a typed raw store selector with `TData` fixed at the factory call: the returned hook
 * hands its selector `state.data` typed as `readonly ReadonlyRow<TData>[]` and infers the result type, so the
 * common one-type-argument form compiles without a second annotation. `eq` (default `Object.is`)
 * controls re-renders, like `useStore`.
 */
export function createDataGridSelector<TData>() {
  return function useDataGridSelector<TResult>(
    selector: (state: DataGridStoreStateOf<TData>) => TResult,
    eq?: (a: TResult, b: TResult) => boolean,
  ): TResult {
    return useStoreWithEqualityFn(useDataGridStoreApiInternal(), (s) => selector(s as DataGridStoreStateOf<TData>), eq); // same row-erased store
  };
}

/**
 * Override for internal engine components that need imperative `getState()`
 * access in event handlers. Not for consumer use.
 * @internal
 */
export function useDataGridRawStore(): StoreApi<DataGridStoreState> {
  return useDataGridStoreApiInternal();
}
