import type { StoreApi } from "zustand/vanilla";
import type { GateTracker } from "./gate-signal";
import type { ApplyCellUpdatesOptions } from "./action-types";
import type { DataGridActions, DataGridInternalActions, DataGridStoreState } from "./types";

/**
 * One actions table per store, kept OUT of the store state: `state.actions` (and the
 * `useDataGridActions()`/`api.actions`/`DataGridReadState` views of it) expose the public actions
 * only, while the `_`-prefixed internals the core wiring calls (`_syncProps`, `_register*`,
 * `_moveActiveCell`, …) live here. The accessor returns both merged into one stable object, so
 * internal call sites and tests get a single table. Reached only through {@link getInternalActions}
 * from inside the block — neither the consumer barrel nor the sdk barrel exports it.
 */
const internalActionsByStore = new WeakMap<StoreApi<DataGridStoreState>, DataGridInternalActions>();
const mergedActionsByStore = new WeakMap<StoreApi<DataGridStoreState>, DataGridInternalActions & DataGridActions>();

/** Records the store's internal-actions table (called once at store creation). */
export function registerInternalActions(store: StoreApi<DataGridStoreState>, actions: DataGridInternalActions): void {
  internalActionsByStore.set(store, actions);
}

/** Asks the app for `countOf()` columns; no ids for an object that is no grid store (a test double). */
export function growColumnsOf(store: object, countOf: () => number): Promise<string[]> {
  return internalActionsByStore.get(store as StoreApi<DataGridStoreState>)?._growColumns(countOf) ?? Promise.resolve([]); // the registry is keyed by the erased store type
}

/** Writes `updates` with the cursor and the selection left where the user has them. */
export function applyUpdatesInPlace(store: object, updates: { viewRowIndex: number; columnId: string; value: unknown }[], options: ApplyCellUpdatesOptions): void {
  internalActionsByStore.get(store as StoreApi<DataGridStoreState>)?._applyCellUpdates(updates, options, true); // the registry is keyed by the erased store type
}

/** The async-gate tracker of a real grid store; `undefined` for any other object (a test double). */
export function gateTrackerOf(store: object): GateTracker | undefined {
  return internalActionsByStore.get(store as StoreApi<DataGridStoreState>)?._gates(); // the registry is keyed by the erased store type
}

/**
 * The store's actions table, public and internal. Built lazily on first access (the registration
 * runs inside the store's initializer, before state exists), and cached: both source tables keep
 * their identity for the store's lifetime, so the merge does too.
 */
export function getInternalActions(store: StoreApi<DataGridStoreState>): DataGridInternalActions & DataGridActions {
  let merged = mergedActionsByStore.get(store);
  if (!merged) {
    const internal = internalActionsByStore.get(store);
    if (!internal) throw new Error("[data-grid] no internal actions registered for this store");
    merged = { ...store.getState().actions, ...internal };
    mergedActionsByStore.set(store, merged);
  }
  return merged;
}
