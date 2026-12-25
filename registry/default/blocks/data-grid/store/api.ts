import type { StoreApi } from "zustand/vanilla";
import type { DataGridApi, DataGridStoreWrapper } from "../types";
import type { ColumnActionRecord, DataGridStoreState } from "./types";
import type { ColumnReplayResult } from "./column-actions";
import { holeRowId } from "./compute";
import type { ApplyCellUpdatesOptions } from "./action-types";
import { applyUpdatesInPlace, getInternalActions } from "./internal-actions";
import { resolveRefOrWarn } from "./data-write-core";
import { warnDevOnce } from "../is-dev";
import { readSelectedRows } from "./selected-rows";
import { firstIndexOfIds } from "../interaction/history";
import { takenIdUpdates } from "./row-id-claims";
import type { DataChange } from "../types";
import { dataIndexAt, rowIdAtViewRow } from "./view-rows";
import { blankColumnCount, growColumnsUpTo } from "./blank-columns";
import { blankRowCount, spareRowShown } from "./spare-row-view";
import { createSpareRows } from "./spare-row";
import type { GateRun } from "./gate-signal";

// file-local declaration, so the literal below typechecks in consumers without @types/node
declare const process: { env: { NODE_ENV?: string | undefined } };

const handles = new WeakMap<StoreApi<DataGridStoreState>, DataGridApi<unknown>>();
const wrappers = new WeakMap<StoreApi<DataGridStoreState>, DataGridStoreWrapper>();
const storesByWrapper = new WeakMap<DataGridStoreWrapper, StoreApi<DataGridStoreState>>();

/**
 * The grid's read-only store view ({@link DataGridStoreWrapper}), one identity per store.
 * `useDataGridStoreProps` owns the writable store; this is what `api.store` and the sdk's
 * `useDataGridStoreApi` expose to consumers and plugins.
 * @internal
 */
export function gridStoreWrapper(store: StoreApi<DataGridStoreState>): DataGridStoreWrapper {
  let wrapper = wrappers.get(store);
  if (!wrapper) {
    wrapper = {
      getState: () => store.getState(),
      getInitialState: () => store.getInitialState(),
      subscribe: (listener) => store.subscribe(listener),
    };
    wrappers.set(store, wrapper);
    storesByWrapper.set(wrapper, store);
  }
  return wrapper;
}

/**
 * Registers what `reconcileView()` and `reorder: "immediate"` call on a server grid; `null` removes it. The hook
 * `useDataGridServerRows` registers its reshape here.
 * @internal
 */
export function setServerReshapeHandler(wrapper: DataGridStoreWrapper, handler: ((trigger: "urgent" | "stale") => void) | null): void {
  const store = storesByWrapper.get(wrapper);
  if (store) store.getState().dataWrite.reshape = handler;
}

/**
 * The data index of each id in `rowIds` (its first row) in the current `data` of the grid behind `store` (`api.store`). It reads
 * no row id while the row id map of the grid is current, and scans the loaded rows while it is not, such as after an
 * insert, a delete, a move or new `data`. The map can hold more ids than asked.
 */
export function dataIndexesOf(store: DataGridStoreWrapper, rowIds: readonly string[]): ReadonlyMap<string, number> {
  const s = storesByWrapper.get(store)?.getState();
  if (!s) return new Map();
  return s.dataWrite.rowIndexCache.peek(s.data) ?? firstIndexOfIds(s.data, new Set(rowIds), s.getRowId);
}

/** The view row of the spare row while it shows, else `null`. */
export function spareRowOf(store: DataGridStoreWrapper): number | null {
  const s = storesByWrapper.get(store)?.getState();
  return s && spareRowShown(s) ? s.viewIndex.length : null;
}

/** How many blank rows a fill can reach after the last row; 0 for the classic spare row. */
export function blankRowsOf(store: DataGridStoreWrapper): number {
  const s = storesByWrapper.get(store)?.getState();
  return s ? blankRowCount(s) : 0;
}

/** How many blank columns a fill can reach after the last column. */
export function blankColumnsOf(store: DataGridStoreWrapper): number {
  const s = storesByWrapper.get(store)?.getState();
  return s ? blankColumnCount(s) : 0;
}

/** Asks the app for the blank columns up to `end`, the first column index that stays blank. `true` when they now follow the columns that were there. */
export function addBlankColumnsOf(store: DataGridStoreWrapper, end: number): Promise<boolean> {
  const raw = storesByWrapper.get(store);
  return raw ? growColumnsUpTo(raw, end) : Promise.resolve(false);
}

/** `applyCellUpdates` that leaves the cursor and the selection alone, for a write that lands after the user went on. */
export function applyCellUpdatesInPlace(store: DataGridStoreWrapper, updates: { viewRowIndex: number; columnId: string; value: unknown }[], options: ApplyCellUpdatesOptions): void {
  const raw = storesByWrapper.get(store);
  if (raw) applyUpdatesInPlace(raw, updates, options);
}

/** The rows a fill or paste into the spare row adds through `createRow` with `source`: results or promises of them; `null` when it threw or the grid has no `createRow`. */
export function createSpareRowsOf(store: DataGridStoreWrapper, count: number, source: "fill" | "paste", run: GateRun): unknown[] | null {
  const s = storesByWrapper.get(store)?.getState();
  return s ? createSpareRows(s, count, source, run) : null;
}

/** Undoes or redoes a column record through the grid's `columnActions`. `"unavailable"`: the grid has no callback for it. `onInserted` gets the recorded and the shown id of each column an insert adds. */
export function replayColumnAction(store: DataGridStoreWrapper, record: ColumnActionRecord, direction: "undo" | "redo", onInserted?: (recordedId: string, columnId: string) => void): Promise<ColumnReplayResult> {
  const raw = storesByWrapper.get(store);
  return raw ? getInternalActions(raw)._replayColumnAction(record, direction, onInserted) : Promise.resolve("unavailable");
}

/** The ids that updates of `change` would give their rows while another row holds them; `commitChange` skips those updates. */
export function takenRowIdsOf<TData>(store: DataGridStoreWrapper, change: DataChange<TData>): string[] {
  const s = storesByWrapper.get(store)?.getState();
  return s ? [...takenIdUpdates(s, change.ops).values()] : [];
}

/**
 * The grid's imperative handle, one identity per store. Its DOM gestures run through the impls
 * the mounted `DataGridRoot` registers, so it works anywhere under the provider.
 * @internal
 */
export function apiHandleOf<TData>(storeApi: StoreApi<DataGridStoreState>): DataGridApi<TData> {
  let api = handles.get(storeApi);
  if (!api) {
    api = buildApiHandle(storeApi);
    handles.set(storeApi, api);
  }
  return api as DataGridApi<TData>; // the handle is built row-erased and read back at the caller's TData
}

function buildApiHandle(storeApi: StoreApi<DataGridStoreState>): DataGridApi<unknown> {
  const read = () => storeApi.getState();
  const actions = read().actions;
  return {
    actions,
    store: gridStoreWrapper(storeApi),
    scrollTo(ref) {
      const s = read();
      const coord = resolveRefOrWarn(s.dataWrite, s, ref);
      if (coord) s.scrollToCellImpl?.(coord);
    },
    focus() {
      const s = read();
      if (s.editing) return;
      if (s.activeCell) s.scrollToCellImpl?.(s.activeCell);
      s.focusImpl?.();
    },
    runShortcut(action) {
      read().runShortcutImpl?.(action);
    },
    getSelection() {
      return getInternalActions(storeApi)._deriveSelection();
    },
    getSelectedRows() {
      return readSelectedRows(read());
    },
    getRow(rowId) {
      const s = read();
      if (typeof rowId !== "string") {
        if (process.env.NODE_ENV !== "production") warnDevOnce("getRow takes a row id, and a value that is not a string is not a row id. To read the row at a view index, call getRowAt.");
        return undefined;
      }
      const dataRowIndex = s.dataWrite.rowIndexCache.resolveOne(s.data, s.getRowId, rowId);
      return dataRowIndex === undefined ? undefined : s.data[dataRowIndex];
    },
    getRowAt(viewRowIndex) {
      const s = read();
      const dataRowIndex = dataIndexAt(s, viewRowIndex);
      return dataRowIndex === undefined ? undefined : s.data[dataRowIndex];
    },
    getColumnLayout() {
      const { widths, order, pins, hidden } = read().columnLayout;
      return { widths: { ...widths }, order: [...order], pins: { ...pins }, hidden: [...hidden] };
    },
    getViewRowIds(options) {
      const s = read();
      const ids: string[] = [];
      s.viewIndex.forEach((dataRowIndex, viewRow) => {
        const id = rowIdAtViewRow(s, viewRow);
        if (id !== undefined) ids.push(id);
        else if (!options?.loaded && dataRowIndex >= 0) ids.push(holeRowId(dataRowIndex));
      });
      return ids;
    },
  };
}
