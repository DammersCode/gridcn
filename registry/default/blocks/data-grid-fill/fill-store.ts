"use client";

import { createStore, type StoreApi } from "zustand/vanilla";
import { useStore } from "zustand";
import type { GridRect } from "@/registry/default/blocks/data-grid/data-grid";
import type { FillHandleHandlers, UseFillHandleOptions } from "./use-fill-handle";

/**
 * This add-on's own state slice: the in-progress drag preview rect, plus the live handlers the
 * plugin's `Overlay` and `commands` wire on (the pointerdown for the rendered handle square, the
 * mod+D/mod+R fill runs). Deliberately NOT part of the core store — core knows nothing about fill
 * past the generic `plugins` seam. The handlers are registered here (not read directly by the
 * plugin closures) because the plugin is created by `useDataGridFill` ABOVE `DataGridProvider`,
 * while the real handlers come from the plugin's `Mount`, which renders INSIDE `DataGridRoot`'s
 * own subtree — the store is what bridges them.
 */
export type FillStoreOptions = Pick<UseFillHandleOptions, "processFill" | "detectSeries"> & {
  /** `false` turns the whole fill feature off: the handle hides, and `fillDown` and `fillRight` do nothing. Default `true`. A read-only grid turns fill off whatever this is. */
  enableFill?: boolean | undefined;
};

/** The state and actions of the fill handle store. */
export type FillStoreState = {
  /** The hook's latest options; a store field, so the overlay and mount update when a compiled consumer changes them. */
  options: FillStoreOptions;
  setOptions(options: FillStoreOptions): void;
  fillPreview: GridRect | null;
  setFillPreview(rect: GridRect | null): void;
  onPointerDown: FillHandleHandlers["onPointerDown"] | null;
  setOnPointerDown(handler: FillHandleHandlers["onPointerDown"] | null): void;
  /** The mod+D/mod+R fill runs, registered by the plugin's `Mount`; `null` before it mounts. */
  fillDown: ((series?: boolean) => void) | null;
  fillRight: ((series?: boolean) => void) | null;
  setFillShortcuts(shortcuts: { fillDown: (series?: boolean) => void; fillRight: (series?: boolean) => void } | null): void;
};

/** The store API of the fill handle. */
export type FillStoreApi = StoreApi<FillStoreState>;

/** One store instance per `useDataGridFill()` call, mirroring core's one-store-per-grid pattern and `data-grid-presence`'s own local store. */
export function createFillStore(options: FillStoreOptions = {}): FillStoreApi {
  return createStore<FillStoreState>((set, get) => ({
    options,
    setOptions(next) {
      const current = get().options;
      if (current.enableFill !== next.enableFill || current.processFill !== next.processFill || current.detectSeries !== next.detectSeries) set({ options: next });
    },
    fillPreview: null,
    setFillPreview(rect) {
      set({ fillPreview: rect });
    },
    onPointerDown: null,
    setOnPointerDown(handler) {
      set({ onPointerDown: handler });
    },
    fillDown: null,
    fillRight: null,
    setFillShortcuts(shortcuts) {
      set(shortcuts ? { fillDown: shortcuts.fillDown, fillRight: shortcuts.fillRight } : { fillDown: null, fillRight: null });
    },
  }));
}

/** The in-progress fill-drag preview rect, or `null` when no drag is active. Consumed by the overlay plugin — never by row/cell subscriptions. */
export function useFillPreview(store: FillStoreApi): GridRect | null {
  return useStore(store, (s) => s.fillPreview);
}

/** The live pointerdown handler for the rendered fill handle, or `null` before the plugin's `Mount` mounts. */
export function useFillOnPointerDown(store: FillStoreApi): FillHandleHandlers["onPointerDown"] | null {
  return useStore(store, (s) => s.onPointerDown);
}
