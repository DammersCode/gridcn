import type { ComponentType, ReactNode } from "react";
import type { RowBandRenderCtx } from "../layout-context";
import type { OverlayPluginCtx } from "../overlays";
import type { DataChange, DataGridApi, DataGridPlugin } from "../types";

/** The overlay contribution of one resolved plugin: the component plus its `name` (the React key). */
export type ResolvedPluginOverlay = { name: string; Overlay: ComponentType<OverlayPluginCtx> };

/** The root-mount contribution of one resolved plugin: the component plus its `name` (the React key). */
export type ResolvedPluginMount = { name: string; Mount: ComponentType };

/** One band segment of the resolved row bands: one plugin's rows plus its painter. Segments stack in plugin array order (top: header down; bottom: top to bottom). */
export type ResolvedBandSegment = {
  name: string;
  rows: readonly unknown[];
  render: (ctx: RowBandRenderCtx) => ReactNode;
};

/** A data-change observer resolved from a plugin's `onDataChange`: runs after the store write and the consumer's `onDataChange`, each in its own try/catch. */
export type PluginDataChangeObserver = (next: readonly unknown[], change: DataChange<unknown>, ctx: { api: DataGridApi<unknown> }) => void;
/**
 * The `plugins` sync prop resolved into what core consumes, written as ONE store field so the
 * config phase can keep its reference (and the merged `commands`/`keymap` that feed from it)
 * while the list is unchanged. `list` holds the kept plugins: the prop array without plugins
 * another grid holds and without later duplicate names (the prop array itself when it drops none).
 */
export type ResolvedPlugins = {
  list: readonly DataGridPlugin[];
  overlays: readonly ResolvedPluginOverlay[];
  bands: { top: readonly ResolvedBandSegment[]; bottom: readonly ResolvedBandSegment[] };
  mounts: readonly ResolvedPluginMount[];
  observers: readonly PluginDataChangeObserver[];
  columnObservers: readonly NonNullable<DataGridPlugin["onColumnAction"]>[];
  cellMenuItems: readonly NonNullable<DataGridPlugin["cellMenuItems"]>[];
};
