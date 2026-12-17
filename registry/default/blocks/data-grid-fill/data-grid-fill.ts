/** Public entry point — the only module consumers/docs import from. */
import type { InteractionLayout, RowGeometry } from "@/registry/default/blocks/data-grid/data-grid-sdk";

export { useDataGridFill, type UseDataGridFillOptions, type UseDataGridFillResult, type ProcessFillContext } from "./use-data-grid-fill";
export { detectSeries, type SeriesDescriptor } from "./fill";
export type { FillStoreApi, FillStoreOptions, FillStoreState } from "./fill-store";
export type { FillHandleHandlers, UseFillHandleOptions } from "./use-fill-handle";
export type { InteractionLayout, RowGeometry };

// Relative on purpose: the shadcn CLI rewrites import paths, never augmentation module names.
declare module "../data-grid/types" {
  interface GridActions {
    fillDown: true;
    fillRight: true;
    fillSeriesDown: true;
    fillSeriesRight: true;
  }
}

/** Offers the `fillDown`/`fillRight` global-shortcut flags — this add-on is what makes them do anything. */
declare module "../data-grid/keyboard/global-shortcuts" {
  interface DataGridGlobalShortcutActions {
    fillDown: boolean;
    fillRight: boolean;
    fillSeriesDown: boolean;
    fillSeriesRight: boolean;
  }
}
