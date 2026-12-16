import type { StoreApi } from "zustand/vanilla";
import type { ColumnBindings } from "./column-bindings";
import type { EditStart } from "./edit-start";
import type { GateTracker } from "./gate-signal";
import type { InitSeed } from "./init-seed";
import type { UnknownColumnDrops } from "./known-columns";
import type { createStreamQueue } from "./stream-queue";
import type { SyncMemory, SyncPhaseDeps } from "./sync-props";
import type { DataGridStoreState, InternalSyncProps } from "./types";
import type { createViewFollow } from "./view-follow";
import type { ViewRebuild } from "./view-rebuild";

/** What one store resolves before zustand creates it: the props, the sync memory, and the helpers its actions share. */
export type StoreScope = SyncPhaseDeps &
  ColumnBindings &
  ViewRebuild &
  UnknownColumnDrops &
  Pick<ReturnType<typeof createViewFollow>, "carryRows" | "remapEditing"> & {
    rawInit: InternalSyncProps;
    init: InternalSyncProps;
    seed: InitSeed;
    memory: SyncMemory;
    gates: GateTracker;
    edits: EditStart;
    streamQueue: ReturnType<typeof createStreamQueue>;
    /** Whether the grid is a tree; the init props answer until the store exists. */
    isTree: () => boolean;
    /** Set once the grid asked for the results announcements. */
    results: { armed: boolean };
    /** Whether a spec change (sort, filter, search, group, pivot) goes back to page 1; a provider holds it off until its mount effects ran, so a URL or saved-view restore keeps the page. */
    pageReset: { armed: boolean };
  };

/** A store scope with the zustand store access its actions write through. */
export type StoreKit = StoreScope & {
  set: StoreApi<DataGridStoreState>["setState"];
  get: StoreApi<DataGridStoreState>["getState"];
  api: StoreApi<DataGridStoreState>;
};
