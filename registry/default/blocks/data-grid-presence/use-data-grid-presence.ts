"use client";

import { useEffect, useMemo, useRef, useState, type ComponentType, type ReactNode } from "react";
import { useDataGridRowIdToViewRow, useDataGridVisibleColumns, type DataGridPlugin, type OverlayPluginCtx } from "@/registry/default/blocks/data-grid/data-grid";
import { isThenable, useDataGridStoreApi, viewRowsMoved, visibleColumnsMoved } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import {
  createPresenceStore,
  isRowIdPresenceHighlight,
  isRowIdRangePresenceHighlight,
  usePresenceHighlights,
  warnDev,
  type PresenceHighlightEntry,
  type PresenceStoreApi,
  type RowIdPresenceHighlight,
  type RowIdRangePresenceHighlight,
} from "./presence-store";
import { renderPresenceOverlay, resolveHighlights } from "./presence-overlay";
// file-local declaration, so the literal below typechecks in consumers without @types/node
declare const process: { env: { NODE_ENV?: string | undefined } };

/** Options for {@link useDataGridPresence}. */
export type UseDataGridPresenceOptions = {
  /** Cap on the rects one range entry may paint (default {@link MAX_RESOLVED_RECTS}, 1024). Lower it to protect a dense overlay, raise it for a known-large remote selection. */
  maxRects?: number | undefined;
  /**
   * Called after the overlay commits (not while it renders), once each time a range entry's
   * `(kept, total)` changes while its fragments exceed the cap — downsample the remote selection or
   * filter it. It is safe to set React state in it.
   */
  onExcessRects?: ((ctx: ExcessRectsContext) => void) | undefined;
};

/** What {@link UseDataGridPresenceOptions.onExcessRects} receives. */
export type ExcessRectsContext = {
  entry: RowIdRangePresenceHighlight;
  /** Rects painted: the `maxRects` cap. */
  kept: number;
  /** Rects the entry resolves to. */
  total: number;
};

/** Return value of {@link useDataGridPresence}. */
export type UseDataGridPresenceResult = {
  /** One entry of the grid's `plugins` prop — the plugin's `Overlay` paints the highlights, its `Mount` dev-warns once when rows/columns move under an active view-index entry. Stable for the component's lifetime. An inline `plugins={[plugin]}` is fine: re-resolution is gated on entry identity (name + member references), not on the array's. */
  plugin: DataGridPlugin<unknown>;
  /**
   * The real (imperative) mechanism: call directly from your websocket/CRDT handler. Replaces the whole list. Keeps the first
   * 1,000 entries and the first 10,000 ids of a range entry, cuts a label at 64 characters, and drops a malformed entry (dev-warned).
   */
  setPresenceHighlights(highlights: readonly PresenceHighlightEntry[]): void;
  /** Removes one entry by `id` (a peer's range closed) — prefer this over resending the whole snapshot. */
  removePresenceHighlight(id: string): void;
  /** Removes every entry (a peer disconnected or the session ended). */
  clearPresenceHighlights(): void;
  /** Opaque handle for {@link useDataGridPresenceHighlights} — pass it through if some other component needs the read-back subscription (e.g. an inspector panel); most consumers never need this. */
  storeApi: PresenceStoreApi;
};

/**
 * Multiplayer presence, as a single hook. Owns its own store — a plain Zustand vanilla store local
 * to this hook instance, NOT part of the grid's own store, so core stays entirely unaware of
 * presence past the generic `plugins` seam.
 *
 * Zero-cell-render contract preserved: `plugin`'s identity never changes across renders (memoized on the store), and the plugin's `Overlay` component's own
 * `usePresenceHighlights` subscription only re-renders `DataGridOverlays` (the component that
 * renders the `Overlay` inside its own tree) — never rows or cells.
 *
 * A hook (not a `<DataGridPresence>` component) is the simplest wiring here: the plugin must be
 * threaded into `plugins` on `DataGridProvider`, which sits ABOVE anywhere a child component
 * could register it — a hook called once in the consumer's own component (before rendering the
 * provider) avoids that inversion entirely, with no new context needed.
 */
export function useDataGridPresence(options: UseDataGridPresenceOptions = {}): UseDataGridPresenceResult {
  const [store] = useState(() => createPresenceStore());

  // the plugin closures are memoized once; option callbacks read through refs so a new callback
  // identity (a re-rendering consumer) never re-creates the plugin
  const maxRectsRef = useRef(options.maxRects);
  maxRectsRef.current = options.maxRects;
  const onExcessRectsRef = useRef(options.onExcessRects);
  onExcessRectsRef.current = options.onExcessRects;

  const plugin = useMemo<DataGridPlugin<unknown>>(
    () => ({
      name: "presence",
      Overlay: createPresenceOverlay(store, maxRectsRef, onExcessRectsRef),
      Mount: createPresenceMount(store),
    }),
    [store],
  );

  return {
    plugin,
    setPresenceHighlights: store.getState().setPresenceHighlights,
    removePresenceHighlight: store.getState().removePresenceHighlight,
    clearPresenceHighlights: store.getState().clearPresenceHighlights,
    storeApi: store,
  };
}

/** The plugin's overlay component, closed over the add-on's local store; its hooks subscribe only `DataGridOverlays` (the component rendering it). */
function createPresenceOverlay(
  store: PresenceStoreApi,
  maxRectsRef: { current: number | undefined },
  onExcessRectsRef: { current: ((ctx: ExcessRectsContext) => void) | undefined },
): ComponentType<OverlayPluginCtx> {
  // per-instance (per plugin closure) once-warns: the overlay re-runs on every DataGridOverlays
  // render, so a persistently hidden/unknown column must not re-warn on every render
  const warnedColumns = new Set<string>();
  const warnedRangeIssues = new Set<string>();
  const warnDroppedColumn = (entry: RowIdPresenceHighlight): void => {
    const key = `${entry.id}:${entry.columnId}`;
    if (warnedColumns.has(key)) return;
    warnedColumns.add(key);
    if (process.env.NODE_ENV !== "production") warnDev(`presence entry "${entry.id}" references column "${entry.columnId}" which is not in the visible columns (hidden or unknown); the entry is dropped`);
  };
  const warnUnresolvedColumns = (entry: RowIdRangePresenceHighlight, unresolvedCount: number): void => {
    const key = `unresolved:${entry.id}`;
    if (warnedRangeIssues.has(key)) return;
    warnedRangeIssues.add(key);
    if (process.env.NODE_ENV !== "production") warnDev(`presence entry "${entry.id}" has ${unresolvedCount} columnId(s) not in the visible columns (hidden or unknown); those cells are dropped`);
  };
  const reportedExcess = new Map<string, string>();
  const callExcessRects = (ctx: ExcessRectsContext): void => {
    const report = (error: unknown) => console.error("[data-grid-presence] onExcessRects threw", error);
    try {
      const result: unknown = onExcessRectsRef.current?.(ctx);
      if (isThenable(result)) void result.then(undefined, report);
    } catch (error) {
      report(error);
    }
  };
  const warnExcessRects = (entry: RowIdRangePresenceHighlight, kept: number, total: number): void => {
    const key = `excess:${entry.id}`;
    if (warnedRangeIssues.has(key)) return;
    warnedRangeIssues.add(key);
    if (process.env.NODE_ENV !== "production") warnDev(`presence entry "${entry.id}" resolves to ${total} fragments, above the ${kept}-rect budget; the excess is not painted (downsample the remote selection or filter it)`);
  };

  function PresenceOverlay(ctx: OverlayPluginCtx): ReactNode {
    const highlights = usePresenceHighlights(store);
    const rowIdToViewRow = useDataGridRowIdToViewRow();
    const visibleColumns = useDataGridVisibleColumns();
    // memoized on the inputs' identity: local selection/keystroke re-renders of DataGridOverlays
    // must not re-run the resolve math or re-allocate the rect objects the memoized overlay nodes
    // compare. maxRects is read through the ref but placed in the deps so a live change re-resolves
    // on the next overlay render.
    const maxRects = maxRectsRef.current;
    const { resolved, excess } = useMemo(() => {
      const excess: ExcessRectsContext[] = [];
      const resolved = resolveHighlights(
        highlights,
        rowIdToViewRow,
        visibleColumns,
        warnDroppedColumn,
        warnUnresolvedColumns,
        (entry, kept, total) => {
          warnExcessRects(entry, kept, total);
          excess.push({ entry, kept, total });
        },
        maxRects,
      );
      return { resolved, excess };
    }, [highlights, rowIdToViewRow, visibleColumns, warnDroppedColumn, warnUnresolvedColumns, warnExcessRects, maxRects]);
    useEffect(() => {
      const current = new Set<string>();
      for (const ctx of excess) {
        current.add(ctx.entry.id);
        const signature = `${ctx.kept}/${ctx.total}`;
        if (reportedExcess.get(ctx.entry.id) === signature) continue;
        reportedExcess.set(ctx.entry.id, signature);
        callExcessRects(ctx);
      }
      for (const id of reportedExcess.keys()) if (!current.has(id)) reportedExcess.delete(id);
    }, [excess]);
    return renderPresenceOverlay(resolved, ctx);
  }
  return PresenceOverlay;
}

/** The plugin's mount component: dev-warns once when a row-moving or column-moving store write lands while a view-index entry is active — that entry's highlight position is now stale (view-index entries follow their rect, not their rows). */
function createPresenceMount(store: PresenceStoreApi): ComponentType {
  function PresenceMount(): ReactNode {
    const gridStoreApi = useDataGridStoreApi();
    useEffect(() => {
      if (process.env.NODE_ENV === "production") return;
      let warned = false;
      const viewSpaceActive = () =>
        store.getState().highlights.some((entry) => !isRowIdPresenceHighlight(entry) && !isRowIdRangePresenceHighlight(entry));
      const unsubscribe = gridStoreApi.subscribe((s, prev) => {
        if (warned || !viewSpaceActive()) return;
        if (viewRowsMoved(prev, s.viewIndex, s.data, s.getRowId) || visibleColumnsMoved(prev.visibleColumns, s.visibleColumns)) {
          warned = true;
          warnDev("rows or columns moved while a view-space presence entry is active — its highlight position is now stale; use rowId-native presence entries for a live feed");
        }
      });
      return unsubscribe;
    }, [gridStoreApi, store]);
    return null;
  }
  return PresenceMount;
}

/** Read-back subscription (opt-in): re-renders ONLY the calling component on highlight changes — pass `storeApi` from {@link useDataGridPresence}'s return value. Use it to build your own UI (e.g. an inspector panel) off the same state the grid paints. */
export function useDataGridPresenceHighlights(storeApi: PresenceStoreApi): readonly PresenceHighlightEntry[] {
  return usePresenceHighlights(storeApi);
}
