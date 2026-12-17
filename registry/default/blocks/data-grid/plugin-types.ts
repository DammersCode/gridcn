import type { ComponentType, ReactNode } from "react";
import type { CellRef, ColumnLayout, DataChange, GridCommand, Keymap, BivariantMethod, SelectionState, ReadonlyRow } from "./types";
import type { ColumnActionRecord, DataGridActions, ReadableStoreState } from "./store/types";
import type { DataGridSelectedRows } from "./store/selected-rows";
import type { RowBandRenderCtx } from "./layout-context";
import type { OverlayPluginCtx } from "./overlays";
import type { PluginCellMenuItems } from "./plugin-menu-types";

/**
 * The imperative handle of one grid: the stable actions object, the read-only store, non-reactive
 * state reads, and the two DOM gestures (scroll, focus). Obtain it from `<DataGrid ref>`, from
 * `<DataGridProvider ref>`, or from `useDataGridApi` anywhere under the provider.
 */
export type DataGridApi<TData> = {
  /** The same stable object `useDataGridActions` returns (public actions only), with its row parameters typed as `TData`. */
  actions: DataGridActions<TData>;
  /** The read-only store view `useDataGridStoreApi` returns: no `setState` — the consumer's writable store is `useDataGridStoreProps` (row-agnostic — `getRow` and `getRowAt` are the typed reads). */
  store: DataGridStoreWrapper;
  /** Scrolls the cell named by the ref into view; a ref that no longer resolves no-ops (dev-warned once per grid). */
  scrollTo(ref: CellRef): void;
  /** Focuses the active cell's element, first scrolling an off-window active cell into view; with no active cell it focuses the grid (whose focus onboarding seeds (0,0)). No-ops while an edit session is open — focusing would blur the editor and commit it. */
  focus(): void;
  /**
   * Runs what the key bound to `action` runs, whether or not a key is bound: a `commands` entry with its
   * `when` and `scope`, else the built-in with its guards (`readOnly`, checked-row targets, `createRow`).
   * During an edit it runs only a command with `scope: "editing"` or `"always"` whose `when` passes, and never
   * a built-in. Outside an edit a `scope: "editing"` command runs nothing. Does nothing before the grid mounts.
   */
  runShortcut(action: keyof Keymap): void;
  /** A non-reactive snapshot of the current selection in stable {@link CellRef} terms. */
  getSelection(): SelectionState;
  /** The checked rows for a bulk action, the same value `useDataGridSelectedRows()` returns: the remembered hidden checked rows included, or "all matching except these ids". */
  getSelectedRows(): DataGridSelectedRows;
  /** The data row with this row id, shown or not (a filter, a page, or a closed parent can hide it); `undefined` for an id not in `data`. */
  getRow(rowId: string): ReadonlyRow<TData> | undefined;
  /** The data row at a view (display) row index — the same read `useDataGridRow` performs, without a subscription. */
  getRowAt(viewRowIndex: number): ReadonlyRow<TData> | undefined;
  /** A copy of the committed column layout (a resize drag counts once released); `actions.setColumnLayout` restores it. */
  getColumnLayout(): ColumnLayout;
  /**
   * The row id of every view row, in view order, like `useDataGridRowIds`; with `pageSize`, the rows of the shown page only. A group row gets its group id
   * (`isGroupRowId`), and an unloaded row (a hole of a lazy source) its placeholder id, so entry `i` is the id of view row `i`. `{ loaded: true }` leaves the placeholders out.
   */
  getViewRowIds(options?: { loaded?: boolean | undefined }): readonly string[];
};

/**
 * The store state as plugins and the `api.store` handle see it: an allowlist of the state and the configuration
 * that add-ons read, with no `on*` callback of the props. A field that the store gains later stays out until it
 * is listed here. State reads return the store's live objects (`data`, `selection`, `columns`);
 * the arrays are `readonly`. Never change a field: the grid hands out no copy, which would cost O(n) per read on the hot path.
 */
export type DataGridReadState = Pick<
  ReadableStoreState,
  | "actions" | "activeCell" | "allMatching" | "announceResults" | "autosizeOnMount" | "cellErrors" | "cellTypes" | "checkSubtree"
  | "checkedRowIds" | "checkedRowsLifetime" | "columnGroupModel" | "columnGroups" | "columnLayout" | "columnOrder" | "columnWidths" | "columns"
  | "commands" | "copyHeaders" | "createRow" | "data" | "detailExpanded" | "detailToggleColumn" | "duplicateRow" | "editing"
  | "editingError" | "enableColumnPinning" | "enableColumnReorder" | "enableColumnResize" | "enableColumnSelection" | "enableMultiRange" | "enableMultiRowSelection" | "enablePasteNewRows" | "enableRangeSelection"
  | "enableRowDelete" | "enableRowSelection" | "expanded" | "fetchFilterValues" | "filterJoin" | "filterMode" | "filterState" | "flashingCells"
  | "gateTimeoutMs" | "gatesPending" | "getRowId" | "groupBy" | "groupLayout" | "groupMode" | "groupingEnabled"
  | "headerClickBehavior" | "hiddenCheckedRowIds" | "hiddenColumns" | "inputDebounceMs" | "isRowSelectable" | "keepDetailsMounted" | "keymap" | "labels" | "liveAnnouncement"
  | "locale" | "maxWriteCells" | "page" | "pageSize" | "pageSizeOptions" | "pendingSaveCount" | "pivot" | "pivotColumnIds"
  | "processCellFromClipboard" | "readOnly" | "requestedGroupBy" | "rowGeometry" | "rowMarkers" | "rowMoveAnnouncement" | "sanitizeClipboardFormulas" | "saveStatus"
  | "saveTimeoutMs" | "searchMatchRows" | "searchMatches" | "searchMatchesCapped" | "searchMode" | "searchOptions" | "searchText" | "selection"
  | "serverHeld" | "sortLocale" | "sortMode" | "sortState" | "staleRowIds" | "totalRowCount" | "treeChecks" | "treeToggleColumn"
  | "validateRow" | "viewIndex" | "viewStale" | "visibleColumns"
>;

/**
 * The read-only store view behind `DataGridApi.store` and `useDataGridStoreApi`: `getState`, `getInitialState`, and
 * `subscribe` only — `setState` does not exist on it. The consumer's writable store (the
 * store-ownership path) is `useDataGridStoreProps`.
 */
export type DataGridStoreWrapper = {
  getState(): DataGridReadState;
  getInitialState(): DataGridReadState;
  subscribe(listener: (state: DataGridReadState, prevState: DataGridReadState) => void): () => void;
};

/**
 * One entry of the `plugins` prop: an add-on that reaches into the grid. Members are optional;
 * `name` is the React key of the plugin's components and its identity — unique per grid (when two
 * plugins share a name, a dev warning fires and the later plugin is ignored). `Overlay` renders into the overlay layer (after the
 * built-in range layers, before the active-cell ring); `rowBands` contributes to the top/bottom
 * row bands; `onDataChange` observes every data change AFTER the store write and the consumer's
 * `onDataChange`; `commands`/`keymap` join the grid's command and keymap merges; `Mount` renders
 * inside `DataGridRoot` after its children for engine work (pointer handlers, listeners). Array
 * order is the paint order, the observer order, and the precedence: the first plugin keeps a command name
 * and a key that a later plugin also takes. A plugin object attaches to ONE grid.
 */
export type DataGridPlugin<TData = unknown> = {
  /** Unique per grid: the React key of the plugin's components and its identity in the store. A later plugin with a taken name is ignored, with all its members. */
  name: string;
  /** A component rendered by `DataGridOverlays` with the overlay ctx (window clamp + pin-zone helpers). */
  Overlay?: ComponentType<OverlayPluginCtx> | undefined;
  /** Row-band contribution: which rows land in which band plus the painter. */
  rowBands?: PluginRowBands | undefined;
  /** Observes every data change after the store write and the consumer's `onDataChange`; a throw goes to `reportError` and does not stop the others. */
  onDataChange?: BivariantMethod<(next: readonly ReadonlyRow<TData>[], change: DataChange<TData>, ctx: DataGridPluginCtx<TData>) => void> | undefined;
  /** Observes each column change that a `columnActions` callback applied; undo and redo of `useDataGridHistory` report none. A throw goes to `reportError`. */
  onColumnAction?: BivariantMethod<(record: ColumnActionRecord, ctx: DataGridPluginCtx<TData>) => void> | undefined;
  /** This plugin's commands, merged into the grid's command map (the consumer's `commands` win; a built-in action name is dropped). */
  commands?: Record<string, GridCommand<TData>> | undefined;
  /** Binds keys to this plugin's own commands. An entry for any other name is dropped, dev-warned; a key another action already holds is dropped, dev-warned. An entry is the action's full binding list: it replaces the action's default bindings, and an empty list or `undefined` unbinds the action. */
  keymap?: Keymap | undefined;
  /** A component rendered inside `DataGridRoot` after its children (no props — read the grid through `useDataGridApi`). */
  Mount?: ComponentType | undefined;
  /** Items this plugin adds to the cell menu, after the built-in items and in plugin order; the consumer's `getCellMenuItems` resolver then sees the set. A throwing function adds no items. */
  cellMenuItems?: PluginCellMenuItems | undefined;
};

/** The row-band contribution of a {@link DataGridPlugin}. */
export type PluginRowBands = {
  /** Rows for the top band (above the first data row); omit for no top band. */
  top?: readonly unknown[] | undefined;
  /** Rows for the bottom band (below the last data row); omit for no bottom band. */
  bottom?: readonly unknown[] | undefined;
  /** Paints this plugin's rows of one band; called as a plain function during the root's render — a band that needs state renders a component inside the returned node. */
  render(ctx: RowBandRenderCtx): ReactNode;
};

/** What a {@link DataGridPlugin} `onDataChange` observer receives besides the change. */
export type DataGridPluginCtx<TData = unknown> = {
  /** The grid's imperative handle for the grid the change belongs to. */
  api: DataGridApi<TData>;
};
