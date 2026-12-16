/** Public entry point — the only module consumers/docs import from. */

export { useDataGridHistory, type HistorySkip, type RecordedChange, type RecordSources, type UseDataGridHistoryOptions, type UseDataGridHistoryResult } from "./use-data-grid-history";
export { useDataGridState, type UseDataGridStateOptions, type UseDataGridStateResult } from "./use-data-grid-state";

// Relative on purpose: the shadcn CLI rewrites import paths, never augmentation module names.
declare module "../data-grid/types" {
  interface GridActions {
    undo: true;
    redo: true;
  }
}

/** Offers the `undo`/`redo` global-shortcut flags — this add-on is what makes them do anything. */
declare module "../data-grid/keyboard/global-shortcuts" {
  interface DataGridGlobalShortcutActions {
    undo: boolean;
    redo: boolean;
  }
}
