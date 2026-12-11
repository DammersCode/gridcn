import { useCallback, useEffect, useMemo, useRef } from "react";
import { useShallow } from "zustand/react/shallow";
import type { ColumnGroupModel } from "../columns/column-groups";
import type {
  CellRef,
  ViewCoord,
  CellType,
  FilterNode,
  GridAction,
  GridCommand,
  GridSelection,
  HeaderClickBehavior,
  Keymap,
  ReadonlyRow,
  RowMarkersMode,
  CheckedRowsLifetime,
  SortSpec,
} from "../types";
import type { DataGridLabels } from "../labels";
import { hasFilterOnColumn, type SearchMatch } from "../sort-filter";
import { isSelectionEmpty, selectionContainsCell } from "../selection";
import { colRangesEqual, selectedColRangesForRow, type ColRange } from "../selection/selected-col-ranges-for-row";
import { cellErrorKey, completeColumnOrder, flashKeyColumnId, flashKeyRowId, getRangeValues, splitCellErrorKey, holeRowId, rowIdAtViewRow, searchMatchKey } from "./compute";
import { apiHandleOf } from "./api";
import { createWarnOnce } from "../is-dev";
import { getInternalActions } from "./internal-actions";
import { bindingCanMatch } from "../keyboard/key-syntax";
import { DEFAULT_KEYMAP } from "../keyboard/default-keymap";
import { useDataGridStore, useDataGridRawStore, useOptionalDataGridStore } from "./provider";
import { savedColumnWidth } from "../columns/resolve-column-width";
import type { GateName } from "./gate-signal";
import type { RowSaveStatus } from "./write-ack";
import { readSelectedRows, sameSelectedRowsInputs, type DataGridSelectedRows } from "./selected-rows";
import { rememberedCount } from "./checked-rows";
import type { SelectionPointer } from "./types";
import type { AnyColumnDef, ColumnDefOf, DataGridActions, DataGridCellState, DataGridInternalActions, DataGridRowCellState, DataGridStoreState, LiveAnnouncement, ResolvedPlugins } from "./types";
import { dataIndexAt, rowIdsAtViewRows } from "./view-rows";
import { holdsAllSelectable } from "./selectable-rows";
import { groupRowMetaAt, type GroupRowMeta } from "./group-positions";

declare const process: { env: { NODE_ENV?: string | undefined } };

const gridWarnings = new WeakMap<object, ReturnType<typeof createWarnOnce>>();

/** A development warning once per grid and key, so each grid on a page reports its own misuse. */
function warnOnce(store: object, key: string, message: string): void {
  let once = gridWarnings.get(store);
  if (!once) gridWarnings.set(store, (once = createWarnOnce()));
  once(key, message);
}

/** The stable actions object for the current grid; never changes identity, so this hook never re-renders. */
export function useDataGridActions(): DataGridActions {
  return useDataGridStore((s) => s.actions);
}

/** @internal {@link useDataGridActions} plus the `_`-prefixed actions the core wiring calls — one stable object (the public table merged with the store-private internals table). */
export function useDataGridInternalActions(): DataGridInternalActions & DataGridActions {
  return getInternalActions(useDataGridRawStore());
}

/**
 * The resolved cell-type registry (the built-ins merged with the consumer's `cellTypes` prop) — the same
 * registry `cell.tsx` and the store's own edit/clipboard/fill resolution read, so tooling that
 * needs to resolve a column's `Cell`/`Editor` never has to guess whether a custom registry is in
 * play. The reference changes only when a `cellTypes` entry changes identity.
 *
 * The registry key is NOT checked against `ColumnDef.type` at the registry's type level
 * (`Record<string, AnyCellType>` is erased) — per-key type safety comes from `defineColumns` plus
 * a `GridCellTypes` interface extension. A `column.type` string that resolves to nothing renders
 * with the built-in `text` cell type and editing it no-ops.
 */
export function useDataGridCellTypes(): Record<string, CellType> {
  return useDataGridStore((s) => s.cellTypes);
}

/**
 * Imperative scroll-into-view for the cell named by a stable {@link CellRef}, honoring pinned
 * bands — the same mechanism keyboard nav uses internally, exposed as a public extension point for
 * add-ons that move the active cell from outside `DataGridRoot`'s subtree. No-op before
 * `DataGridRoot` mounts or after it unmounts, and a no-op (dev-warned) when the ref no longer
 * resolves.
 */
export function useDataGridScrollToCell(): (ref: CellRef) => void {
  return apiHandleOf(useDataGridRawStore()).scrollTo;
}

/** View-index variant of {@link useDataGridScrollToCell} for callers that hold a {@link ViewCoord}. */
export function useDataGridScrollToCellAt(): (coord: ViewCoord) => void {
  const storeApi = useDataGridRawStore();
  return useCallback((coord: ViewCoord) => storeApi.getState().scrollToCellImpl?.(coord), [storeApi]);
}

/**
 * The grid-wide `readOnly` flag (the provider's `readOnly` prop) — for add-on mutation surfaces
 * outside the root's subtree (e.g. the context-menu add-on) that need to hide or disable their own
 * actions on a read-only grid. Seeded from the provider's props, so it is live from the first
 * render, SSR included.
 */
export function useDataGridReadOnly(): boolean {
  return useDataGridStore((s) => s.readOnly);
}

/**
 * The grid's effective keymap — `DEFAULT_KEYMAP` merged with the plugins' keymaps, then the
 * provider's `keymap` prop over everything — the single source of truth for every bound action
 * (backs the `data-grid-keybindings` add-on's dialog so it never hardcodes a shortcut list). A binding that never matches (an unknown modifier, an unknown key name, an empty key) is left out.
 * Seeded from the provider's props, so it is live from the first render, SSR included.
 */
export function useDataGridKeymap(): Keymap {
  const keymap = useDataGridStore((s) => s.keymap);
  return useMemo(() => withoutDeadBindings(keymap), [keymap]);
}

function withoutDeadBindings(keymap: Keymap): Keymap {
  const live: Keymap = {};
  for (const [action, bindings] of Object.entries(keymap) as [GridAction, string[] | undefined][]) { // Object.entries loses the key union of the keymap record
    // a default binding is valid by test, so a mount checks only the app and plugin bindings
    if (bindings) live[action] = bindings === DEFAULT_KEYMAP[action] ? bindings : bindings.filter(bindingCanMatch);
  }
  return live;
}

/** The input that wrote the current selection. */
export function useDataGridSelectionPointer(): SelectionPointer {
  return useDataGridStore((s) => s.selectionPointer);
}

/** The grid's effective commands — the consumer's `commands` merged over the plugins' commands — `null` when none; backs the keybindings dialog's label/group overrides. */
export function useDataGridCommands(): Record<string, GridCommand> | null {
  return useDataGridStore((s) => s.commands);
}

/**
 * The current grid's effective i18n labels — {@link DEFAULT_LABELS} deep-merged with the
 * `DataGridProvider`'s `labels` prop — the single source of truth
 * every core + add-on component reads its user-facing strings from. Stable identity across renders
 * that don't change the `labels` prop's reference (see `memoizedMergeLabels`).
 */
export function useDataGridLabels(): DataGridLabels {
  return useDataGridStore((s) => s.labels);
}

/** The enclosing grid's labels, or `null` outside a `DataGridProvider`; for components that also work without a grid. */
export function useOptionalDataGridLabels(): DataGridLabels | null {
  return useOptionalDataGridStore((s) => s.labels);
}

/** The columns and resolved cell types of the enclosing grid, or `null` outside a `DataGridProvider`; the defaults of the import `build()`. */
export function useOptionalDataGridColumnSource(): { columns: readonly AnyColumnDef[]; cellTypes: Record<string, CellType> } | null {
  const columns = useOptionalDataGridStore((s) => s.columns);
  const cellTypes = useOptionalDataGridStore((s) => s.cellTypes);
  return columns && cellTypes ? { columns, cellTypes } : null;
}

/** The polite live-region text of the latest row move. */
export function useDataGridRowMoveAnnouncement(): string {
  return useDataGridStore((s) => s.rowMoveAnnouncement);
}

/** The latest announcement for the grid's live region: a row move, a row check, a result count, a stale view, a refused save, or a blocked undo or redo. */
export function useDataGridLiveAnnouncement(): LiveAnnouncement | null {
  return useDataGridStore((s) => s.liveAnnouncement);
}

/** The currently active (focused) cell, or null when nothing is active. */
export function useDataGridActiveCell(): ViewCoord | null {
  return useDataGridStore((s) => s.activeCell);
}

/**
 * Whether ANY cell is currently active — a primitive boolean, unlike {@link useDataGridActiveCell}'s
 * `ViewCoord | null`, so it only re-renders its subscriber on the null <-> non-null transition (once,
 * on first activation), never on every subsequent row/column move. `DataGridRoot` uses this for its
 * roving-tabindex bootstrap (tabIndex 0 before any cell is active, -1 after): subscribing to the full
 * `activeCell` there instead would re-render the root (and thus every context consumer, since its
 * context value is a fresh object literal every render) on every single cell move, defeating the
 * "only renderedColumns/activeColumn changes re-render the tree" invariant the perf suite checks.
 */
export function useDataGridHasActiveCell(): boolean {
  return useDataGridStore((s) => s.activeCell !== null);
}

/**
 * The cell to scroll into view for the current interaction: the far corner of the
 * selection range opposite the anchor while a range-extend is in progress, else `activeCell`.
 * Derived fresh from `selection.current` every call (never cached) so it can't go stale the way a
 * separately-written field does — `extendTo` (shift-click/drag) never touched `lastHighlightedRow/Col`,
 * only `_moveActiveCell`'s keyboard extend branch did, which silently broke every non-keyboard
 * extend gesture's scroll-follow. Anchor-inside-range is a store invariant (types.ts), so the far
 * corner is always well-defined as "whichever edge the anchor isn't on". Internal focus query —
 * not part of the public API; consumers must not import it.
 * @internal
 */
export function getFocusCell(state: DataGridStoreState): ViewCoord | null {
  const current = state.selection.current;
  if (!current) return state.activeCell;
  const { cell, range } = current;
  const isSingleCell = range.width === 1 && range.height === 1;
  if (isSingleCell) return state.activeCell;
  const row = cell.row === range.y ? range.y + range.height - 1 : range.y;
  const col = cell.col === range.x ? range.x + range.width - 1 : range.x;
  return { col, row };
}

/**
 * The active cell's COLUMN only (primitive selector) — for tooling and subscribers that don't care
 * about row moves; vertical arrow navigation never re-renders them.
 */
export function useDataGridActiveColumn(): number | null {
  return useDataGridStore((s) => s.activeCell?.col ?? null);
}

/** The current selection model. */
export function useDataGridSelection(): GridSelection {
  return useDataGridStore((s) => s.selection);
}

/**
 * Standalone override for reading a grid's current selection values OUTSIDE an
 * `onSelectionChange` fire — e.g. a toolbar "copy as JSON" button that needs the live values on
 * click, not from the last change notification. Returns a stable callback (identical across
 * renders); calling it reads the store fresh each time, same lazy-per-call, primary-range-only
 * semantics as `onSelectionChange`'s `details.getValues()` (see {@link SelectionChangeDetails}) —
 * this hook exists so a consumer who only needs values imperatively never has to subscribe to
 * `useDataGridSelection()` (and re-render on every selection change) just to read them on click.
 */
export function useDataGridGetSelectionValues(): () => unknown[][] {
  const storeApi = useDataGridRawStore();
  return useCallback(() => {
    const s = storeApi.getState();
    const range = s.selection.current?.range;
    return range ? getRangeValues(s, range) : [];
  }, [storeApi]);
}
/**
 * The resolved row-band segments (every plugin's `rowBands`, in plugin array order); consumed
 * ONLY by {@link DataGridRoot} — reads the segment lengths for its height/aria-rowcount math and
 * calls each segment's `render`. Not part of the public API; consumers must not import it.
 * @internal
 */
export function useDataGridPluginBands(): ResolvedPlugins["bands"] {
  return useDataGridStore((s) => s.plugins.bands);
}

/**
 * The resolved plugin mounts (the `Mount` components); consumed ONLY by {@link DataGridRoot},
 * which renders them after its children. Not part of the public API; consumers must not import it.
 * @internal
 */
export function useDataGridPluginMounts(): ResolvedPlugins["mounts"] {
  return useDataGridStore((s) => s.plugins.mounts);
}

/**
 * The resolved overlay components; consumed ONLY by {@link DataGridOverlays} — never by row/cell
 * subscriptions. Not part of the public API; consumers must not import it.
 * @internal
 */
export function useDataGridPluginOverlays(): ResolvedPlugins["overlays"] {
  return useDataGridStore((s) => s.plugins.overlays);
}

/** The in-progress cell edit with the `rowId`/`columnId` it is anchored to, or null when no cell is being edited. */
export function useDataGridEditing(): DataGridStoreState["editing"] {
  return useDataGridStore((s) => s.editing);
}

/**
 * Post-commit server-error map, keyed by `cellErrorKey(rowId, columnId)` — see `cellErrors`' doc
 * comment for the full auto-clear/history/zero-render contract. Reach for this to build a
 * consumer-side summary (an error count badge, a "N cells need attention" banner); a rendering
 * cell itself uses {@link useDataGridCellState}/{@link useDataGridRowCellState} instead,
 * which read the SAME map but scoped to one cell/row so an unrelated error never re-renders them.
 */
export function useDataGridCellErrors(): ReadonlyMap<string, string> {
  return useDataGridStore((s) => s.cellErrors);
}

/** The sorted and filtered row-index view (the current page when paged), in display order; a client search narrows it unless `searchMode="highlight"`. With `groupBy` set, an entry below 0 names a group row; read a row through `dataIndexAt`. */
export function useDataGridViewIndex(): readonly number[] {
  return useDataGridStore(useShallow((s) => s.viewIndex));
}

/**
 * True when a write changed a value the active sort or filter reads, so the displayed order no
 * longer matches the data: a deferred `updateCells`/`updateRows` batch, an edit, a paste, a fill,
 * or a clear. In server mode, a push that marks a row stale also sets it. Show a "re-sort" control
 * on this and call `actions.reconcileView()` from it; with `useDataGridServerRows`,
 * `reconcileView()` keeps it `true` until the answer delivers the stale rows again. Stays `false`
 * for a stream that touches no sort or filter column. See {@link UpdateCellsOptions}.
 */
export function useDataGridViewStale(): boolean {
  return useDataGridStore((s) => s.viewStale);
}

/**
 * Visible columns in display order: pinned-left, then unpinned, then pinned-right. Callable directly
 * (`accessorFn`/`setValue`/function-form `readOnly` accept an `unknown` row with no cast) since the
 * default `TData = unknown` matches the store's own internal row type; pass your own row type
 * (`useDataGridVisibleColumns<Employee>()`) to get back `ColumnDef<Employee, unknown>[]` instead —
 * sound because these columns always originated from the same consumer-typed `columns` prop.
 */
export function useDataGridVisibleColumns<TData = unknown>(): readonly ColumnDefOf<TData>[] {
  return useDataGridStore(useShallow((s) => s.visibleColumns)) as readonly ColumnDefOf<TData>[]; // the store holds columns row-erased; the hook fixes TData
}

/**
 * Every column (including currently-hidden ones), in `columnOrder` order (definition order when
 * unset; a column that `columnOrder` does not list follows it in definition order, inside its group) — the columns-visibility/pin menu's full inventory, unlike {@link useDataGridVisibleColumns}
 * which excludes hidden columns. Same optional `TData` typed-narrowing as `useDataGridVisibleColumns`.
 */
export function useDataGridAllColumns<TData = unknown>(): readonly ColumnDefOf<TData>[] {
  const box = useRef<{ state: DataGridStoreState | undefined; value: readonly AnyColumnDef[] } | null>(null);
  return useDataGridStore( // same row-erased columns
    useShallow((s) => {
      const last = box.current ?? (box.current = { state: undefined, value: [] });
      const prev = last.state;
      if (prev !== undefined && prev.columns === s.columns && prev.columnOrder === s.columnOrder && prev.columnGroupModel === s.columnGroupModel) return last.value;
      const orderedIds = completeColumnOrder(s.columns, s.columnOrder, s.columnGroupModel);
      const byId = new Map(s.columns.map((c) => [c.id, c] as const));
      last.state = s;
      last.value = orderedIds.map((id) => byId.get(id)).filter((c): c is AnyColumnDef => c != null);
      return last.value;
    }),
  ) as readonly ColumnDefOf<TData>[];
}

/** The validated `columnGroups` model; null when the grid has no groups. */
export function useDataGridColumnGroupModel(): ColumnGroupModel | null {
  return useDataGridStore((s) => s.columnGroupModel);
}

/** Whether a column id is currently hidden (def-level `hidden: true` seeds this set; `setColumnHidden` wins until the `columns` prop identity changes). */
export function useDataGridIsColumnHidden(columnId: string): boolean {
  return useDataGridStore((s) => s.hiddenColumns.includes(columnId));
}

/** A single column's current width in px, or undefined when unset (falls back to the column def). */
export function useDataGridColumnWidth(columnId: string): number | undefined {
  return useDataGridStore((s) => savedColumnWidth(s.columnWidths, columnId));
}

/** Live width overrides for a set of column ids, in the same order — one subscription, safe under a changing column count. */
export function useDataGridColumnWidths(columnIds: readonly string[]): (number | undefined)[] {
  return useDataGridStore(useShallow((s) => columnIds.map((id) => savedColumnWidth(s.columnWidths, id))));
}

/** The active multi-column sort spec. */
export function useDataGridSortState(): readonly SortSpec[] {
  return useDataGridStore(useShallow((s) => s.sortState));
}

/** How a plain header click behaves; see {@link HeaderClickBehavior}. */
export function useDataGridHeaderClickBehavior(): HeaderClickBehavior {
  return useDataGridStore((s) => s.headerClickBehavior);
}

/** The resolved (defaulted) column-feature flags: resize/reorder/pin enablement grid-wide. */
export function useDataGridColumnFeatureFlags(): {
  enableColumnResize: boolean;
  enableColumnReorder: boolean;
  enableColumnPinning: boolean;
} {
  return useDataGridStore(
    useShallow((s) => ({
      enableColumnResize: s.enableColumnResize,
      enableColumnReorder: s.enableColumnReorder,
      enableColumnPinning: s.enableColumnPinning,
    })),
  );
}

/** The active filter tree: top-level rows and groups. */
export function useDataGridFilterState(): readonly FilterNode[] {
  return useDataGridStore(useShallow((s) => s.filterState));
}

/** Whether the column has an active filter. Subscribes to the boolean only, so a header re-renders when its own column starts or stops being filtered. */
export function useDataGridIsColumnFiltered(columnId: string): boolean {
  return useDataGridStore((s) => hasFilterOnColumn(s.filterState, columnId));
}

/** The current quick-search text. */
export function useDataGridSearchText(): string {
  return useDataGridStore((s) => s.searchText);
}

/**
 * Every cell matching the current `searchText`, in view-index row-major order, capped at 1000 hits.
 * Reads a slice the store recomputes once per change of the search text, the view rows (a sort,
 * filter, page, or regroup), the visible columns, or the written cell values, never per subscriber.
 */
export function useDataGridSearchMatches(): readonly SearchMatch[] {
  return useDataGridStore(useShallow((s) => s.searchMatches));
}

/** True when more than 1000 cells match, so `searchMatches` holds the first 1000 — drives the toolbar's "1000+" badge. */
export function useDataGridSearchCapped(): boolean {
  return useDataGridStore((s) => s.searchMatchesCapped);
}

/** Whether `coord` (view-index) is a search-match highlight target — an O(1) Set lookup, never a per-cell scan ({@link DataGridCell}'s `data-search-match`). */
export function useDataGridIsSearchMatch(coord: ViewCoord): boolean {
  const column = useDataGridStore((s) => s.visibleColumns[coord.col]);
  return useDataGridStore((s) => (column ? s.searchMatchSet.has(searchMatchKey(coord.row, column.id)) : false));
}

/** The data row at a given view (display) row index; re-renders only when that row's identity changes. Annotate `TData` with the grid's row type (or let the return type infer it). */
export function useDataGridRow<TData = unknown>(viewRowIndex: number): ReadonlyRow<TData> | undefined {
  return useDataGridStore((s) => { // the store holds rows as unknown; the hook fixes TData
    const dataRowIndex = dataIndexAt(s, viewRowIndex);
    return dataRowIndex === undefined ? undefined : s.data[dataRowIndex];
  }) as ReadonlyRow<TData> | undefined;
}

/** Stable `getRowId` result for the row at a given view row index — a hole in `data` resolves to the index-derived placeholder id. Used as the React key so rows survive sort/filter/insert/delete. */
export function useDataGridRowId(viewRowIndex: number): string | undefined {
  return useDataGridStore((s) => rowIdAtViewRow(s, viewRowIndex, holeRowId));
}

/** The group row at a view row index with its level, position, and open state; `null` for any other row. Re-renders only when that group row changes. */
export function useDataGridGroupRow(viewRowIndex: number): GroupRowMeta | null {
  return useDataGridStore(useShallow((s) => groupRowMetaAt(s, viewRowIndex)));
}

/** `getRowId` results for a set of view row indices, in the same order — one subscription, safe under a changing window size. */
export function useDataGridRowIds(viewRowIndices: readonly number[]): (string | undefined)[] {
  return useDataGridStore(useShallow((s) => rowIdsAtViewRows(s, viewRowIndices, holeRowId)));
}

type RowIdToViewRowEntry = { version: number; getRowId: DataGridStoreState["getRowId"]; map: ReadonlyMap<string, number> };

// keyed on the viewIndex array so one map survives every store write that keeps the view and row identity
const rowIdToViewRowCache = new WeakMap<readonly number[], RowIdToViewRowEntry>();

export function selectRowIdToViewRow(s: DataGridStoreState): ReadonlyMap<string, number> {
  const cached = rowIdToViewRowCache.get(s.viewIndex);
  if (cached && cached.version === s.rowIdentityVersion && cached.getRowId === s.getRowId) return cached.map;
  const map = new Map<string, number>();
  for (let viewRow = 0; viewRow < s.viewIndex.length; viewRow++) {
    const rowId = rowIdAtViewRow(s, viewRow);
    if (rowId !== undefined && !map.has(rowId)) map.set(rowId, viewRow);
  }
  rowIdToViewRowCache.set(s.viewIndex, { version: s.rowIdentityVersion, getRowId: s.getRowId, map });
  return map;
}

/**
 * Full `rowId -> view row index` map for the current view; a duplicate row id maps to its first
 * view row, and an unloaded row is left out. The map is cached per `viewIndex`
 * array, `rowIdentityVersion`, and `getRowId` identity, so the O(n) build cost is paid once per
 * actual row-identity change (sort/filter/insert/delete/reorder, a consumer `data`
 * replacement, or a value write that changes a row id) or `getRowId` swap, never per streaming tick:
 * a value-only write that keeps every id replaces `data` (immutability) without moving any row, so
 * the map keeps its reference and the host does not re-render. Consumers
 * needing view -> rowId (the other direction) already have {@link useDataGridRowId}/
 * {@link useDataGridRowIds}.
 */
export function useDataGridRowIdToViewRow(): ReadonlyMap<string, number> {
  return useDataGridStore(selectRowIdToViewRow);
}

/** Number of rows in the view after the client filters, the current page only when paged; a client search narrows it unless `searchMode="highlight"`. */
export function useDataGridRowCount(): number {
  return useDataGridStore((s) => s.viewIndex.length);
}

/** Shared range-membership predicate: true when `viewRowIndex` falls inside the active range or any stacked range. */
function isRowInRangeChannel(selection: GridSelection, viewRowIndex: number): boolean {
  if (!selection.current) return false;
  const { range, rangeStack } = selection.current;
  const inRect = (r: { x: number; y: number; width: number; height: number }) => viewRowIndex >= r.y && viewRowIndex < r.y + r.height;
  return inRect(range) || rangeStack.some(inRect);
}

/** Whether the row at a given view row index is selected via the rows channel or a cell range; the columns channel does not count. Selection state is view-index, so no viewIndex mapping here. */
export function useDataGridIsRowSelected(viewRowIndex: number): boolean {
  return useDataGridStore((s) => s.selection.rows.hasIndex(viewRowIndex) || isRowInRangeChannel(s.selection, viewRowIndex));
}

/** The ROWS channel only: this row is selected as a whole (marker press/drag, Shift+Space). Deliberately excludes the cell/column channels — the marker renderer's `isSelected` must flip on row selection alone, never on a cell click (see {@link MarkerCellRenderCtx}). */
export function useDataGridIsRowChannelSelected(viewRowIndex: number): boolean {
  return useDataGridStore((s) => s.selection.rows.hasIndex(viewRowIndex));
}

/** Whether the tree parent at this view row shows mixed under `checkSubtree`: some of its kept descendants are checked and some are not. */
export function useDataGridIsRowMixed(viewRowIndex: number): boolean {
  return useDataGridStore((s) => s.treeChecks?.view === s.viewIndex && s.treeChecks.mixed.hasIndex(viewRowIndex));
}

/** Whether the cell channel (active range/range stack) or the column channel covers at least one cell of this view row. The rows-channel-free half of the marker renderer's `isRowChannelSelected`/`isCellSelected` pair. */
export function useDataGridIsRowCellSelected(viewRowIndex: number): boolean {
  return useDataGridStore((s) => s.selection.columns.length > 0 || isRowInRangeChannel(s.selection, viewRowIndex));
}

/**
 * `editingError` of the cell at `coord` while it is being edited; null for every other cell.
 * @deprecated Read `editingError` of {@link useDataGridRowCellState}, one subscription per row. Warns once in development.
 */
export function useDataGridCellEditingError(coord: ViewCoord): string | null {
  const storeApi = useDataGridRawStore();
  if (process.env.NODE_ENV !== "production") warnOnce(storeApi, "useDataGridCellEditingError", "`useDataGridCellEditingError` is deprecated: use `editingError` of `useDataGridRowCellState`, one subscription per row. The old hook runs its selector once per cell on every write.");
  return useDataGridStore((s) =>
    s.editing !== null && s.editing.coord.col === coord.col && s.editing.coord.row === coord.row ? s.editingError : null,
  );
}

/**
 * Consolidated per-cell state: one `useShallow` subscription instead of the ~6 separate store reads
 * the individual cell hooks cost together — 7.4→2.7 store.subscribe registrations per mounted cell.
 * The 5-tuple object is genuinely fresh per relevant state change, so `useShallow` is the correct
 * tool here: it still bails when none of the 5 values changed.
 * @deprecated Read {@link useDataGridRowCellState}, one subscription per row, or `isActive` from the props of `renderCell`. Warns once in development.
 */
export function useDataGridCellState(coord: ViewCoord): DataGridCellState {
  const storeApi = useDataGridRawStore();
  if (process.env.NODE_ENV !== "production") warnOnce(storeApi, "useDataGridCellState", "`useDataGridCellState` is deprecated: use `useDataGridRowCellState` for one row, or `isActive` from the props of `renderCell`. The old hook runs its selector once per cell on every write.");
  return useDataGridStore(
    useShallow((s) => {
      const isActive = s.activeCell !== null && s.activeCell.col === coord.col && s.activeCell.row === coord.row;
      const isSelected = isActive || selectionContainsCell(s.selection, coord);
      const editing = s.editing;
      const editingHere = editing !== null && editing.coord.col === coord.col && editing.coord.row === coord.row;
      const column = s.visibleColumns[coord.col];
      const isSearchMatch = column ? s.searchMatchSet.has(searchMatchKey(coord.row, column.id)) : false;
      const cellError = column ? (s.cellErrors.size === 0 ? null : (cellErrorAt(s, coord.row, column.id) ?? null)) : null;
      return {
        isActive,
        isSelected,
        isEditing: editingHere,
        initialText: editingHere ? editing.initialText : undefined,
        editSession: editingHere ? editing.session : undefined,
        isSearchMatch,
        cellError,
      };
    }),
  );
}

/** Resolves `cellErrors`' message for a view coord's row + a known column id, or undefined when none. */
function cellErrorAt(s: DataGridStoreState, viewRow: number, columnId: string): string | undefined {
  const dataRowIndex = dataIndexAt(s, viewRow);
  if (dataRowIndex === undefined) return undefined;
  const row = s.data[dataRowIndex];
  if (row === undefined) return undefined;
  const rowId = s.getRowId(row, dataRowIndex);
  return s.cellErrors.get(cellErrorKey(rowId, columnId));
}

const EMPTY_COL_RANGES: readonly ColRange[] = [];

type RowColsIndex<V> = { columns: readonly AnyColumnDef[]; byRow: ReadonlyMap<string, V> };

const flashingColsIndex = new WeakMap<ReadonlySet<string>, RowColsIndex<ReadonlySet<number>>>();
const errorColsIndex = new WeakMap<ReadonlyMap<string, string>, RowColsIndex<ReadonlyMap<number, string>>>();

function viewColumnIndexById(columns: readonly AnyColumnDef[]): Map<string, number> {
  return new Map(columns.map((column, col) => [column.id, col] as const));
}

/** `flashingCells` grouped by row id into view-column Sets; built once per set and column list, like `searchMatchRows`, so a write reads one entry per row. */
function flashingColsByRow(s: DataGridStoreState): ReadonlyMap<string, ReadonlySet<number>> {
  const cached = flashingColsIndex.get(s.flashingCells);
  if (cached?.columns === s.visibleColumns) return cached.byRow;
  const colOf = viewColumnIndexById(s.visibleColumns);
  const byRow = new Map<string, Set<number>>();
  for (const key of s.flashingCells) {
    const col = colOf.get(flashKeyColumnId(key));
    if (col === undefined) continue;
    const rowId = flashKeyRowId(key);
    byRow.set(rowId, (byRow.get(rowId) ?? new Set<number>()).add(col));
  }
  flashingColsIndex.set(s.flashingCells, { columns: s.visibleColumns, byRow });
  return byRow;
}

/** `cellErrors` grouped by row id into view-column to message Maps; built once like {@link flashingColsByRow}. */
function errorColsByRow(s: DataGridStoreState): ReadonlyMap<string, ReadonlyMap<number, string>> {
  const cached = errorColsIndex.get(s.cellErrors);
  if (cached?.columns === s.visibleColumns) return cached.byRow;
  const colOf = viewColumnIndexById(s.visibleColumns);
  const byRow = new Map<string, Map<number, string>>();
  for (const [key, message] of s.cellErrors) {
    const { rowId, columnId } = splitCellErrorKey(key);
    const col = colOf.get(columnId);
    if (col === undefined) continue;
    byRow.set(rowId, (byRow.get(rowId) ?? new Map<number, string>()).set(col, message));
  }
  errorColsIndex.set(s.cellErrors, { columns: s.visibleColumns, byRow });
  return byRow;
}

function computeRowCellState(s: DataGridStoreState, viewRow: number): DataGridRowCellState {
  const activeCol = s.activeCell !== null && s.activeCell.row === viewRow ? s.activeCell.col : null;
  const editing = s.editing;
  const editingHere = editing !== null && editing.coord.row === viewRow;
  const editingCol = editingHere ? editing.coord.col : null;
  const editingInitialText = editingHere ? editing.initialText : undefined;
  const editingSession = editingHere ? editing.session : undefined;
  const editingError = editingHere ? s.editingError : null;
  const editingRejectionCount = editingHere ? s.editingRejectionCount : 0;

  // One map lookup per row instead of a per-column Set scan: 29x faster at 100k rows by 8 columns.
  const searchMatchCols: ReadonlySet<number> | null = s.searchMatchRows.get(viewRow) ?? null;

  const selectionEmpty = isSelectionEmpty(s.selection);
  const selectedColRanges = selectionEmpty
    ? EMPTY_COL_RANGES
    : selectedColRangesForRow(s.selection, viewRow, s.visibleColumns.length);

  const keyedByRowId = s.saveStatus.size > 0 || s.staleRowIds.size > 0 || s.flashingCells.size > 0 || s.cellErrors.size > 0;
  const rowId = keyedByRowId ? rowIdAtViewRow(s, viewRow) : undefined;
  const errorCols = rowId === undefined || s.cellErrors.size === 0 || dataIndexAt(s, viewRow) === undefined ? null : (errorColsByRow(s).get(rowId) ?? null);
  const flashingCols = rowId === undefined || s.flashingCells.size === 0 ? null : (flashingColsByRow(s).get(rowId) ?? null);
  const saveStatus = rowId === undefined ? undefined : s.saveStatus.get(rowId);
  const stale = rowId !== undefined && s.staleRowIds.has(rowId);

  const checked = s.selection.rows.hasIndex(viewRow);
  const mixed = s.treeChecks?.view === s.viewIndex && s.treeChecks.mixed.hasIndex(viewRow);
  const inCellRange = isRowInRangeChannel(s.selection, viewRow);
  const cellSelected = inCellRange || s.selection.columns.length > 0;

  return { activeCol, editingCol, editingInitialText, editingSession, editingError, editingRejectionCount, searchMatchCols, errorCols, flashingCols, selectedColRanges, saveStatus, stale, checked, mixed, inCellRange, cellSelected };
}

/** Content equality for two nullable `Set<number>`s — {@link computeRowCellState} allocates a fresh Set per call, so `searchMatchCols` needs content (not reference) comparison to stay referentially stable across unrelated store updates. */
function searchMatchColsEqual(a: ReadonlySet<number> | null, b: ReadonlySet<number> | null): boolean {
  if (a === b) return true;
  if (a === null || b === null || a.size !== b.size) return false;
  for (const col of a) if (!b.has(col)) return false;
  return true;
}

/** Content equality for two nullable `Map<number, string>`s — same rationale as {@link searchMatchColsEqual}, for `errorCols` (a fresh Map per `computeRowCellState` call). */
function errorColsEqual(a: ReadonlyMap<number, string> | null, b: ReadonlyMap<number, string> | null): boolean {
  if (a === b) return true;
  if (a === null || b === null || a.size !== b.size) return false;
  for (const [col, message] of a) if (b.get(col) !== message) return false;
  return true;
}

/** Content equality for {@link DataGridRowCellState} — the comparator `useDataGridRowCellState` uses to keep its selector output referentially stable when nothing in the row actually changed. */
function rowCellStateEqual(a: DataGridRowCellState, b: DataGridRowCellState): boolean {
  if (a === b) return true;
  return (
    a.activeCol === b.activeCol &&
    a.editingCol === b.editingCol &&
    a.editingInitialText === b.editingInitialText &&
    a.editingSession === b.editingSession &&
    a.editingError === b.editingError &&
    a.editingRejectionCount === b.editingRejectionCount &&
    a.saveStatus === b.saveStatus &&
    a.stale === b.stale &&
    a.checked === b.checked &&
    a.mixed === b.mixed &&
    a.inCellRange === b.inCellRange &&
    a.cellSelected === b.cellSelected &&
    searchMatchColsEqual(a.searchMatchCols, b.searchMatchCols) &&
    errorColsEqual(a.errorCols, b.errorCols) &&
    searchMatchColsEqual(a.flashingCols, b.flashingCols) &&
    colRangesEqual(a.selectedColRanges, b.selectedColRanges)
  );
}

/**
 * One subscription per ROW instead of one per CELL: a max-velocity full-window swap mounts ~544
 * cells, and per-cell subscriptions are 544 subscribe/unsubscribe cycles per tick; this is one
 * per row. Mirrors `useShallow`'s ref-memo pattern with {@link rowCellStateEqual} — the shape
 * needs custom comparison (a `Set` by reference, a tuple array by content) that `shallow` cannot
 * express. A selection change recomputes every row's selector, but only the affected row's
 * comparator sees new content — only that row re-renders. Selection membership flips are the one
 * sanctioned cell re-render (aria-selected).
 */
export function useDataGridRowCellState(viewRow: number): DataGridRowCellState {
  const box = useRef<{ state: DataGridStoreState | undefined; viewRow: number; value: DataGridRowCellState | undefined } | null>(null);
  return useDataGridStore((s) => {
    const last = box.current ?? (box.current = { state: undefined, viewRow, value: undefined });
    if (last.value !== undefined && last.state !== undefined && last.viewRow === viewRow && sameRowCellInputs(last.state, s)) return last.value;
    const next = computeRowCellState(s, viewRow);
    last.state = s;
    last.viewRow = viewRow;
    if (last.value === undefined || !rowCellStateEqual(last.value, next)) last.value = next;
    return last.value;
  });
}

/** True when every field {@link computeRowCellState} reads is the same object in `a` and `b`. */
function sameRowCellInputs(a: DataGridStoreState, b: DataGridStoreState): boolean {
  const keyedByRowId = b.saveStatus.size > 0 || b.staleRowIds.size > 0 || b.flashingCells.size > 0 || b.cellErrors.size > 0;
  return (
    a.activeCell === b.activeCell &&
    a.editing === b.editing &&
    a.editingError === b.editingError &&
    a.editingRejectionCount === b.editingRejectionCount &&
    a.searchMatchRows === b.searchMatchRows &&
    a.selection === b.selection &&
    a.visibleColumns === b.visibleColumns &&
    a.saveStatus === b.saveStatus &&
    a.staleRowIds === b.staleRowIds &&
    a.flashingCells === b.flashingCells &&
    a.cellErrors === b.cellErrors &&
    a.viewIndex === b.viewIndex &&
    a.treeChecks === b.treeChecks &&
    // the data and getRowId matter only while a map keyed by row id is live
    (!keyedByRowId || (a.data === b.data && a.getRowId === b.getRowId))
  );
}

/** The resolved (defaulted) marker-column mode; see {@link RowMarkersMode}. */
export function useDataGridRowMarkers(): RowMarkersMode {
  return useDataGridStore((s) => s.rowMarkers);
}

/** The resolved (defaulted) selection-gesture config; see {@link SelectionConfig}. */
export function useDataGridSelectionConfig(): {
  enableRowSelection: boolean;
  enableRowDelete: boolean;
  enableColumnSelection: boolean;
  enableRangeSelection: boolean;
  enableMultiRange: boolean;
  enableMultiRowSelection: boolean;
  checkedRowsLifetime: CheckedRowsLifetime;
} {
  return useDataGridStore(
    useShallow((s) => ({
      checkedRowsLifetime: s.checkedRowsLifetime,
      enableRowSelection: s.enableRowSelection,
      enableRowDelete: s.enableRowDelete,
      enableColumnSelection: s.enableColumnSelection,
      enableRangeSelection: s.enableRangeSelection,
      enableMultiRange: s.enableMultiRange,
      enableMultiRowSelection: s.enableMultiRowSelection,
    })),
  );
}

/**
 * The checked rows as a value for a bulk action: ids (the checked loaded rows plus the remembered ones), or
 * "all matching except these ids" after `actions.selectAllMatching()`. Needs `totalRowCount` and `checkedRowsLifetime="across-filters"`
 * to cover rows outside `data`. The value changes when the selection, the data, the view (sort, filter, search), or `totalRowCount` does.
 */
export function useDataGridSelectedRows(): DataGridSelectedRows {
  const box = useRef<{ state: DataGridStoreState | undefined; value: DataGridSelectedRows | undefined } | null>(null);
  return useDataGridStore((s) => {
    const last = box.current ?? (box.current = { state: undefined, value: undefined });
    if (last.value !== undefined && last.state !== undefined && sameSelectedRowsInputs(last.state, s)) return last.value;
    last.state = s;
    last.value = readSelectedRows(s);
    return last.value;
  });
}

/** The grid's `inputDebounceMs`: the wait in ms between the last keystroke and the commit of its text inputs. Default 200. */
export function useDataGridInputDebounce(): number {
  return useDataGridStore((s) => s.inputDebounceMs ?? 200);
}

/** The save status of a row whose `onSave` promise is pending (`"saving"`) or was refused and reverted (`"failed"`); `undefined` otherwise. */
export function useDataGridRowSaveStatus(rowId: string): RowSaveStatus | undefined {
  return useDataGridStore((s) => s.saveStatus.get(rowId));
}

/** The number of acknowledged changes (an `onSave` promise) that have not settled. */
export function useDataGridPendingSaveCount(): number {
  return useDataGridStore((s) => s.pendingSaveCount);
}

/** The consumer hooks whose promise has not settled (`processPaste`, `processCellFromClipboard`, `validateRow`, `onBeforeEditStart`, `createRow`, `duplicateRow`, `onBeforeDeleteRows`, `import`, `mapColumn`, `processReplace`, and `validate` while an async column `validate` holds a paste, fill, or clear); the same empty set while none is pending. */
export function useDataGridGatePending(): ReadonlySet<GateName> {
  return useDataGridStore((s) => s.gatesPending);
}

/** Marks `name` pending in {@link useDataGridGatePending} while `active` is true; for add-ons that run a gate of their own. */
export function useDataGridMarkGatePending(name: GateName, active: boolean): void {
  const gates = useDataGridInternalActions()._gates();
  useEffect(() => (active ? gates.track(name) : undefined), [gates, name, active]);
}

/** The number of checked rows that left the view (a filter, a page change, a window move), remembered by `checkedRowsLifetime="across-filters"`; `0` otherwise and while "all matching" is on. */
export function useDataGridHiddenCheckedCount(): number {
  return useDataGridStore((s) => (s.allMatching ? 0 : rememberedCount(s)));
}

/**
 * Select-all header-marker checkbox tri-state: 'checked' (every view row is checked), 'indeterminate'
 * (some), 'unchecked' (none). It reads the rows channel only: a cell range (Ctrl+A) is not a checked row.
 * An empty grid reads 'unchecked'. `CompactSelection.hasAll` answers in O(its own run count).
 */
export function allRowsSelectedState(s: DataGridStoreState): "checked" | "indeterminate" | "unchecked" {
  const checks = s.treeChecks;
  if (checks) return checks.allKept ? "checked" : checks.checked.length > 0 || checks.remembered.length > 0 || checks.all || checks.decided ? "indeterminate" : "unchecked";
  const rowCount = s.viewIndex.length;
  const { rows } = s.selection;
  if (rowCount === 0 || rows.length === 0) return "unchecked";
  return (s.isRowSelectable ? holdsAllSelectable(s, rows) : rows.hasAll([0, rowCount])) ? "checked" : "indeterminate";
}

/** Reactive {@link allRowsSelectedState}. */
export function useDataGridAllRowsSelected(): "checked" | "indeterminate" | "unchecked" {
  return useDataGridStore(allRowsSelectedState);
}
