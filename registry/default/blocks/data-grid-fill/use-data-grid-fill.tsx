"use client";

import { useLayoutEffect, useMemo, useState, type ComponentType, type ReactNode } from "react";
import { useStore } from "zustand";
import { useDataGridEditing, useDataGridReadOnly, useDataGridSelection, type DataGridPlugin, type GridCommandCtx, type OverlayPluginCtx } from "@/registry/default/blocks/data-grid/data-grid";
import { useDataGridRootContext, useDataGridSelector } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { createFillStore, useFillOnPointerDown, useFillPreview, type FillStoreApi, type FillStoreOptions } from "./fill-store";
import { renderFillOverlay } from "./fill-overlay";
import { FillMount } from "./fill-mount";
import { FILL_KEYMAP } from "./fill-keymap";
import { detectSeries as detectSeriesBuiltIn } from "./detect-series";
import type { ProcessFillContext, UseFillHandleOptions } from "./use-fill-handle";

/** Options for {@link useDataGridFill}. */
export type UseDataGridFillOptions = FillStoreOptions;

/** Return value of {@link useDataGridFill}. */
export type UseDataGridFillResult = {
  /** One entry of the grid's `plugins` prop — the plugin's `Overlay` paints the fill preview/handle, its `Mount` runs the pointer engine inside `DataGridRoot`, and its `fillDown`/`fillRight` commands back mod+D/mod+R. Stable for the component's lifetime. An inline `plugins={[plugin]}` is fine: re-resolution is gated on entry identity (name + member references), not on the array's. */
  plugin: DataGridPlugin<unknown>;
};

const selectedRange = (ctx: GridCommandCtx) => ctx.api.store.getState().selection.current?.range ?? { width: 0, height: 0 };

/**
 * The fill handle, as a single hook. Owns its own store — a plain Zustand vanilla store local to
 * this hook instance, NOT part of the grid's own store, for the in-progress drag-preview rect and
 * the live handlers: the plugin's `Overlay` (pure rendering, painted by the core overlay layer)
 * and the plugin's `Mount` (the pointer engine, which needs `scrollRef` and column layout — only
 * available inside `DataGridRoot`'s own subtree, a level below where `plugins` is wired, on
 * `DataGridProvider`) both read/write that local store, which is what bridges the two ends.
 */
export function useDataGridFill(options: UseDataGridFillOptions = {}): UseDataGridFillResult {
  const [fillStore] = useState(() => createFillStore(options));

  useLayoutEffect(() => fillStore.getState().setOptions(options));

  const plugin = useMemo<DataGridPlugin<unknown>>(
    () => ({
      name: "fill",
      Overlay: createFillOverlay(fillStore),
      Mount: createFillMount(fillStore),
      commands: {
        fillDown: {
          when: (ctx) => fillStore.getState().options.enableFill !== false && (ctx.readOnly || selectedRange(ctx).height > 1),
          run: (ctx) => {
            if (!ctx.readOnly) fillStore.getState().fillDown?.();
          },
        },
        fillRight: {
          when: (ctx) => fillStore.getState().options.enableFill !== false && (ctx.readOnly || selectedRange(ctx).width > 1),
          run: (ctx) => {
            if (!ctx.readOnly) fillStore.getState().fillRight?.();
          },
        },
        fillSeriesDown: {
          when: (ctx) => fillStore.getState().options.enableFill !== false && (ctx.readOnly || selectedRange(ctx).height > 1),
          run: (ctx) => {
            if (!ctx.readOnly) fillStore.getState().fillDown?.(true);
          },
        },
        fillSeriesRight: {
          when: (ctx) => fillStore.getState().options.enableFill !== false && (ctx.readOnly || selectedRange(ctx).width > 1),
          run: (ctx) => {
            if (!ctx.readOnly) fillStore.getState().fillRight?.(true);
          },
        },
      },
      keymap: FILL_KEYMAP,
    }),
    [fillStore],
  );

  return { plugin };
}

/** The plugin's overlay component, closed over the add-on's local store (the hooks run inside `DataGridOverlays`' own fiber — a separate component, so only it re-renders on fill state). */
function createFillOverlay(fillStore: FillStoreApi): ComponentType<OverlayPluginCtx> {
  function FillOverlay(ctx: OverlayPluginCtx): ReactNode {
    const fillPreview = useFillPreview(fillStore);
    const onPointerDown = useFillOnPointerDown(fillStore);
    const selection = useDataGridSelection();
    const editing = useDataGridEditing();
    const optionsDisabled = useStore(fillStore, (s) => s.options.enableFill === false);
    // either disable source vetoes the fill, so the handle must vanish with it
    const disabled = useDataGridReadOnly() || optionsDisabled;
    const rowCount = useDataGridSelector((s) => s.viewIndex.length);
    const range = selection.current?.range;
    const { layout } = useDataGridRootContext();
    // a blank cell has no value to fill from
    const state = { columnsEnd: layout.totalWidth, fillPreview, onPointerDown, primaryRange: range && range.y < rowCount ? range : null, editing: editing !== null, disabled };
    return renderFillOverlay(state, ctx);
  }
  return FillOverlay;
}

/** The plugin's mount component: a fixed-identity wrapper over {@link FillMount} that reads the live options from the fill store. */
function createFillMount(fillStore: FillStoreApi): ComponentType {
  // stable callbacks that call the latest options, so an inline processFill does not re-render the mount
  const processFill: NonNullable<UseDataGridFillOptions["processFill"]> = (payload, ctx) => fillStore.getState().options.processFill?.(payload, ctx) ?? payload.cells;
  const detectSeries: NonNullable<UseDataGridFillOptions["detectSeries"]> = (values) => (fillStore.getState().options.detectSeries ?? detectSeriesBuiltIn)(values);
  function FillMountComponent(): ReactNode {
    const disabled = useStore(fillStore, (s) => s.options.enableFill === false);
    const hasProcessFill = useStore(fillStore, (s) => s.options.processFill !== undefined);
    const hasDetectSeries = useStore(fillStore, (s) => s.options.detectSeries !== undefined);
    return <FillMount fillStore={fillStore} disabled={disabled} processFill={hasProcessFill ? processFill : undefined} detectSeries={hasDetectSeries ? detectSeries : undefined} />;
  }
  return FillMountComponent;
}

export type { ProcessFillContext, UseFillHandleOptions };
export type { FillHandleHandlers } from "./use-fill-handle";
