import type { ReactNode, Ref } from "react";
import type { StoreApi } from "zustand/vanilla";
import type { AutosizeFonts } from "../columns/autosize-columns";
import type { ColumnGroupModel } from "../columns/column-groups";
import type { GroupStoreState } from "../group-types";
import type { ViewCoord, AutosizeOptions, CellType, ColumnDef, ColumnLayout, DataGridApi, FilterJoinOperator, FilterNode, GridCommand, CheckedRowsLifetime, GridSelection, HeaderClickBehavior, Keymap, Resolved, RowMarkersMode, ReadonlyRow, SearchMode, SearchOptions, SortSpec } from "../types";
import type { DataGridLabels } from "../labels";
import type { SearchMatch } from "../sort-filter";
import type { RowRangeGesture } from "../selection/row-range-gesture";
import type { DataWriteContext } from "./data-write-core";
import type { RowHeightsState } from "./row-heights";
import { fieldOf } from "../lib/typed";
import type { DetailFeature, TreeFeature } from "./feature-slots";
import type { TreeCheckState } from "./checked-rows";
export type { DetailRenderCtx, RowHeightCtx } from "./feature-props";
import type { ResolvedPlugins } from "./resolved-plugins";
import type { GateContext, GateName } from "./gate-signal";
export type { GateAbortReason, GateContext, GateName } from "./gate-signal";
export type { CellPatch, RowPatch, UpdateCellsOptions, UpdateCellsReorder, UpdateCellsSkip, UpdateCellsVerdict } from "./update-cells-types";
import type { RowSaveStatus } from "./write-ack";
export type { RowSaveStatus, SaveAck, SaveConflictContext, SaveContext, SaveRejectedContext, SaveRejection, SaveResolution } from "./write-ack";
export type { DataGridInternalActions } from "./internal-action-types";

/** The input that wrote the current selection. */
export type SelectionPointer = "touch" | "mouse" | "pen" | "keyboard";

/** The lazily-read context `DataGridRoot` registers for {@link DataGridActions.autosizeColumns}. */
export type AutosizeMeasureContext = AutosizeFonts & {
  /** The currently mounted view-row window `[start, end)`, or `null` when no rows are mounted. */
  window: { start: number; end: number } | null;
  /** The consumer renders a per-column header-menu trigger (adds its fixed width allowance). */
  hasHeaderMenu: boolean;
  /** The consumer renders a per-column header-filter button (adds its fixed width allowance to columns with a set filter). */
  hasHeaderFilter: boolean;
};

export type { ColumnActionRecord, ColumnInsertAt, DataGridColumnActions, DataGridSyncProps, RowIdProps } from "./sync-props-types";
import type { DataGridSyncProps } from "./sync-props-types";

/**
 * Second argument to `onSelectionChange`. `getValues()` reads the CURRENT `next.range` only — a
 * multi-range selection (ctrl-click stack) is not flattened or concatenated, matching clipboard
 * copy's own "primary range only" scope (`resolveCopyScope`) — call it once per range in
 * `next.rangeStack` yourself if you need the others. Returns `[]` when there's no active range
 * (row/column-channel-only selection, or a clear). Deliberately lazy: built fresh from the store
 * snapshot only when called, so a consumer that ignores it (the common case) never pays for
 * reading/allocating a value matrix on every drag step.
 */
export type { SelectionChangeDetails, SelectionChangePhase } from "./selection-change";

// Past this boundary TData erases to unknown: a column and its row always come from the same typed
// `data`, so the ColumnDef functions take the store's `row: unknown` with no cast.
/** `DataGridSyncProps` cast to the store's internal row-agnostic shape; the one unsafe cast, applied once at the boundary. The grid never mutates the readonly sort and filter inputs. */
export type InternalSyncProps = Omit<DataGridSyncProps<unknown>, "getRowId" | "tree" | "detail" | "sortState" | "defaultSortState" | "filterState" | "defaultFilterState"> & { getRowId: (row: unknown, dataRowIndex: number) => string; tree?: TreeFeature | undefined; detail?: DetailFeature | undefined; sortState?: SortSpec[] | undefined; defaultSortState?: SortSpec[] | (() => SortSpec[] | null | undefined) | undefined; filterState?: FilterNode[] | undefined; defaultFilterState?: FilterNode[] | (() => FilterNode[] | null | undefined) | undefined; /** `useDataGridServerRows` sets it while it holds the rows of the previous spec on screen. */ serverHeld?: boolean | undefined; /** The server hooks set it to `false` until the last row of the result is loaded; the spare row waits for it. */ atResultEnd?: boolean | undefined; /** The page mode of `useDataGridServerRows` passes its page size, so the blank rows end with the page. */ serverPageSize?: number | null | undefined };

export type { PluginDataChangeObserver, ResolvedBandSegment, ResolvedPluginMount, ResolvedPluginOverlay, ResolvedPlugins } from "./resolved-plugins";
/**
 * `ColumnDef` with `validate`'s value type (`TValidate`) erased, so columns of different value types share one array.
 * `TValidate` sits in a parameter and in a Standard Schema output, so it is invariant: neither `unknown` nor `never` accepts every column.
 */
export type ColumnDefOf<TData, TValue = unknown> = ColumnDef<TData, TValue, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- the one ColumnDef erasure

/** {@link ColumnDefOf} with the row type erased too: the store's row-agnostic column. */
export type AnyColumnDef = ColumnDefOf<unknown>;

/** The row and column that the clipboard callbacks share. */
export type ClipboardProcessCtx<TData> = { row: ReadonlyRow<TData>; column: ColumnDefOf<TData> };

/** `processCellForClipboard`'s context. */
export type ClipboardCopyCtx<TData> = ClipboardProcessCtx<TData> & {
  /** The cell type's own copy text. */
  text: string;
};

/** `processCellFromClipboard`'s context. */
export type ClipboardPasteCtx<TData> = ClipboardProcessCtx<TData> & GateContext & {
  /** The column's own parser (the cell type's `fromText` with the column options). */
  fromText: (text: string) => unknown;
};

/**
 * A cell type of any row, value and options type: the entry type of the `cellTypes` registry prop.
 * `Cell` and `Editor` take `TValue` and `TOptions` as props while `fromText` returns them, so all three are invariant and only `any` accepts every cell type.
 */
export type AnyCellType = CellType<any, any, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- the one CellType erasure

/** Row id used when `getRowId` is omitted: the row's `id` field. */
export function defaultGetRowId(row: unknown, dataRowIndex?: number): string {
  const id = row !== null && typeof row === "object" ? fieldOf(row, "id") : undefined;
  if (typeof id === "string" || typeof id === "number") return String(id);
  const names = row !== null && typeof row === "object" ? Object.keys(row) : [typeof row];
  const keys = names.slice(0, 20).join(", ") + (names.length > 20 ? ` and ${names.length - 20} more` : "");
  throw new Error(`[data-grid] row at data index ${dataRowIndex ?? "?"} has no string or number \`id\` field (keys: ${keys}). Pass \`getRowId\` to identify rows.`);
}

export function toInternalSyncProps<TData>(props: DataGridSyncProps<TData>): InternalSyncProps {
  // the row-generic boundary: callbacks that take TData are stored as taking unknown rows
  return (props.getRowId ? props : { ...props, getRowId: defaultGetRowId }) as InternalSyncProps;
}

/** Full per-grid interaction + derived state; internally typed over `unknown` rows. */
export type DataGridStoreState = Omit<
  InternalSyncProps,
  | "data"
  | "onSortChange" | "onFilterChange"
  | "groupLayout" | "pivot" | "defaultPivot"
  | "defaultData"
  | "cellTypes"
  | "commands"
  | "rowMarkers"
  | "enableRowSelection"
  | "enableMultiRowSelection"
  | "enableRowDelete"
  | "enablePasteNewRows"
  | "checkedRowsLifetime"
  | "totalRowCount"
  | "announceResults"
  | "enableColumnSelection"
  | "enableRangeSelection"
  | "enableMultiRange"
  | "enableColumnResize"
  | "enableColumnReorder"
  | "enableColumnPinning"
  | "headerClickBehavior"
  | "labels"
  | "plugins"
  | "defaultColumnLayout"
  | "defaultSelection"
  | "defaultSortState"
  | "defaultFilterState" | "defaultFilterJoin"
  | "defaultSearchText"
  | "pageSize"
  | "page"
  | "defaultPageSize"
  | "defaultPage"
  | "onPageChange"
  | "onPageSizeChange"
  | "selection"
  | "columnLayout"
  | "readOnly"
  | "keymap" | "getRowHeight" | "detailHeight" | "hasDetail" | "defaultDetailExpanded"
> & GroupStoreState & RowHeightsState & TreeCheckState & {
  /** Always defined: controlled mode mirrors the `data` prop every sync; uncontrolled mode seeds from `defaultData` once and the store owns it thereafter. Each commit writes a new array and never writes a row in place. */
  data: readonly unknown[];
  /** Whether `data` is controlled (the `data` prop was defined at init, or turned defined later with no `defaultData` and no own write before) — see `data`'s doc comment and `defaultData`. Mirrors the `sortControlled`-style pattern below. */
  dataControlled: boolean;
  /** Row-agnostic view of the cell-type registry; the typed sync prop is widened once at the store boundary. */
  cellTypes: Record<string, CellType>;
  /** Defaulted (never undefined) — see `resolveSelectionConfig`. */
  rowMarkers: RowMarkersMode;
  enableRowSelection: boolean;
  enableMultiRowSelection: boolean;
  enableRowDelete: boolean;
  enablePasteNewRows: boolean;
  checkedRowsLifetime: CheckedRowsLifetime;
  announceResults: boolean;
  /** Row ids of checked rows that left the view (a filter, a page change, a window move), or the excluded rows in "all matching"; empty unless `checkedRowsLifetime` is `'across-filters'` and in effect. */
  hiddenCheckedRowIds: ReadonlySet<string>;
  /** "All matching" is on: the checked rows are every row of the result except the ids in `hiddenCheckedRowIds` (the excluded rows). */
  allMatching: boolean;
  /** Rows with an acknowledged write in flight (`"saving"`) or refused and reverted (`"failed"`). Empty when `onSave` returns no promise. */
  saveStatus: ReadonlyMap<string, RowSaveStatus>;
  /** Acknowledged changes whose promise has not settled. */
  pendingSaveCount: number;
  /** The gates whose promise has not settled; the same empty set while none is pending. */
  gatesPending: ReadonlySet<GateName>;
  /** `data` is a window of a larger result of this size (`null`: unknown); `undefined` when `data` is the whole result. */
  totalRowCount: number | null | undefined;
  enableColumnSelection: boolean;
  enableRangeSelection: boolean;
  enableMultiRange: boolean;
  enableColumnResize: boolean;
  enableColumnReorder: boolean;
  enableColumnPinning: boolean;
  headerClickBehavior: HeaderClickBehavior;
  /** The cell with focus. On a group row, any `col` inside the label span means the label is active; ArrowUp and ArrowDown keep `col`. */
  activeCell: ViewCoord | null;
  selection: GridSelection;
  /**
   * Two-stage Ctrl+A progression (select-all-progression.ts): which stage the last `selectAll`
   * produced, plus the exact `selection`/`activeCell` object identities it produced them against.
   * Any other action that replaces `selection` or `activeCell` (selectCell/extendTo/pushRange/
   * selectRow/selectColumn/_moveActiveCell/edits/row operations) changes that identity, so `selectAll`
   * detects the mismatch and restarts from stage 1 — no need to instrument every reset site.
   */
  selectAllStage: { stage: "region" | "all"; selection: GridSelection; activeCell: ViewCoord | null } | null;
  /**
   * `coord` is the view anchor, remapped by every viewIndex/visibleColumns rebuild so the editor
   * follows its row; `rowId`/`columnId` are the identity anchor the commit resolves against, so a
   * missed remap can never write the draft into a different row. When the row (or column) leaves
   * the view the session is cancelled and the draft dropped. `session` is unique per started
   * session, so a restart on the same cell still gets a fresh editor.
   */
  editing: { coord: ViewCoord; rowId: string; columnId: string; initialText?: string | undefined; session: number } | null;
  /** Transient rejection message from the last failed commitEditing; cleared on the next startEditing/commit/cancel. */
  editingError: string | null;
  /**
   * Rejection nonce for the current edit session: increments on every rejected commit attempt
   * (the sync `validate` rejection in `commitEditing`, or an async schema resolving with issues
   * via `_setEditingError`) and resets to 0 on `startEditing`. Editors re-arm their one-shot commit
   * guard when this changes: a REJECTION is the only signal that the edit is still open and a
   * fresh commit attempt is expected, never "pending cleared", which also happens on
   * Escape/cancel right before the editor unmounts. The store is the single source of truth for
   * both rejection paths.
   */
  editingRejectionCount: number;
  /**
   * Post-commit server-rejection messages, keyed by `cellErrorKey(rowId, columnId)` — set via
   * `actions.setCellErrors` after an async `onDataChange` round-trip rejects (e.g. a 422), painted
   * with the SAME visual language as a sync `validate` rejection (ring/tint + message,
   * `aria-invalid`). Deliberately NOT part of the edit lifecycle: `setCellErrors`/`clearCellErrors`
   * never touch `data`, never emit a `DataChange`/`onDataChange`, and are excluded from history —
   * this is metadata ABOUT a cell, not a data change. Auto-cleared for a cell the instant ANY write
   * path (`commitEditing`, `commitCellValue`, `applyCellUpdates`, `updateCells`, `deleteSelection`)
   * successfully commits a new value there — the user fixed it, so the stale error must not linger;
   * the server can always re-set it if the fix is still wrong. Pruned of any rowId no longer present
   * in `data` on every row-shape change (delete/duplicate/insert/a consumer `data` replacement) —
   * same maintenance discipline as `RowIndexCache`. Always {@link EMPTY_CELL_ERRORS} when empty, so
   * `useDataGridCellErrors`-style reads never allocate on the common no-error path.
   */
   cellErrors: ReadonlyMap<string, string>;
   /**
    * Transient "highlight-what-changed" keys (row id plus column id) currently flashing,
    * auto-cleared per key after `flashCells`'s duration (default 1400 ms — the 1.2 s fade pulse
    * finishes before the key lifts, so the cell never visibly snaps back). NOT a data change: no
    * `DataChange`, no history entry.
    */
   flashingCells: ReadonlySet<string>;
    /** The `plugins` sync prop resolved (see {@link ResolvedPlugins}); always defined — an absent list resolves to empty members, so overlays/bands/mounts/observers never read undefined. */
  plugins: ResolvedPlugins;
  /** Which input wrote the current selection; touch selections show the selection handles. */
  selectionPointer: SelectionPointer;
  lastHighlightedRow: number | null;
  lastHighlightedCol: number | null;
  /** The row range gesture that Shift steps and the marker drag continue; stale once the row channel or the view changes. */
  rowRangeGesture: RowRangeGesture | null;
  columnWidths: Record<string, number>;
  /** `autosizeOnMount` as passed to the provider; the mounted root consumes it once. */
  autosizeOnMount?: boolean | AutosizeOptions | undefined;
  /** null = follow the `columns` prop order. */
  columnOrder: string[] | null;
  /** Single source of truth for visibility; seeded with the def-level `hidden` ids of each column when its id first appears. */
  hiddenColumns: readonly string[];
  /**
   * The current column-layout snapshot (`widths`/`order`/`pins`/`hidden`), recomputed at every
   * commit point (resize release, reorder, pin, hide, `setColumnLayout`) and at every `columns`
   * swap — never on live resize frames. Its identity is the echo token of the controlled
   * `columnLayout` prop: a prop that is the same object a commit just fired is an echo and
   * applies nothing.
   */
  columnLayout: ColumnLayout;
  /** The validated `columnGroups` prop; null when no group keeps a column. */
  columnGroupModel: ColumnGroupModel | null;
  sortState: SortSpec[];
  /** Mirrors the `sortMode` sync prop; `"server"` keeps `sortState` out of every view rebuild. */
  sortMode: "client" | "server";
  /** Mirrors the `sortLocale` sync prop; the default is `locale`, then `"en-US"`. */
  sortLocale: string;
  /** Mirrors the `filterMode` sync prop; `"server"` keeps `filterState` out of every view rebuild. */
  filterMode: "client" | "server";
  filterState: FilterNode[];
  filterJoin: FilterJoinOperator;
  /** Quick-search text; narrows `viewIndex` only under `searchMode="filter"`. */
  searchText: string;
  /** Mirrors the `searchMode` sync prop. */
  searchMode: SearchMode;
  /** How `searchText` matches; set through `actions.setSearchText`; `matchCase` and `wholeCell` are kept across searches, `byWord` holds for one call. `ignoreDiacritics` mirrors the sync prop. */
  searchOptions: Resolved<Omit<SearchOptions, "byWord">> & Pick<SearchOptions, "byWord"> & { ignoreDiacritics: boolean };
  /**
   * Whether `sortState`/`filterState`/`searchText` are controlled (their sync prop
   * was defined on the last `_syncProps`), set once per sync and read by `toggleSort`/`setSortState`/
   * `setFilterState`/`setSearchText` (server override). Controlled mode:
   * the action still fires its `onXChange` callback but does NOT write the corresponding state
   * field itself — `_syncProps` is the only writer once the consumer's prop (and thus the store)
   * actually changes, standard controlled-input semantics (a callback-ignoring consumer's grid
   * stays visually fixed).
   */
  sortControlled: boolean;
  filterControlled: boolean;
  filterJoinControlled: boolean;
  searchControlled: boolean;
  /** Rows per page; `null` shows every row. */
  pageSize: number | null;
  /** The requested page; the view shows `min(page, last page)`. */
  page: number;
  pageControlled: boolean;
  pageSizeControlled: boolean;
  onPageChange: ((page: number) => void) | undefined;
  onPageSizeChange: ((pageSize: number | null) => void) | undefined;
  /** Every cell matching `searchText`, view-index row-major order (a tree: the order of the fully open tree, with each hit under a closed parent at row -1); computed on each search, sort, filter, and value write, capped at 1000 hits with early exit. */
  searchMatches: SearchMatch[];
  /** `searchMatches` as a `"${viewRow}:${columnId}"` Set for O(1) per-cell highlight lookup. */
  searchMatchSet: ReadonlySet<string>;
  /**
   * `searchMatches` grouped by view row -> matched column indices, for {@link computeRowCellState}'s
   * per-row derivation (the previous per-row `for` loop over every visible
   * column, each doing a `searchMatchSet.has(`${row}:${columnId}`)` string-key lookup, cost ~44ms/2000
   * ticks at 100k rows/8 cols with an active search — measured 29x faster building this map once per
   * search-text change and doing an O(1) `Map.get` per row per tick instead).
   */
  searchMatchRows: ReadonlyMap<number, ReadonlySet<number>>;
  /** True when more than 1000 cells match; `searchMatches` then holds the first 1000. */
  searchMatchesCapped: boolean;
  /** Recomputed by _syncProps/toggleSort/setSortState/setFilterState only — search does not affect it. With `groupBy` set, an entry below 0 names a group row (`groupLayout.rows[-entry - 1]`); read a row through `dataIndexAt`. */
  viewIndex: number[];
  /**
   * Bumped at every row-moving or row-replacing write (insert/delete/duplicate/reorder, a
   * consumer `data` replacement) — the rowId↔dataIndex mapping changed; value-only writes never
   * bump. `useDataGridRowIdToViewRow` keys on this instead of `data` so a streaming tick skips the
   * O(n) map rebuild. Relies on `getRowId` returning stable ids across value-only writes (ids are
   * identity, not content) — the same invariant the rowId index cache holds.
   */
  rowIdentityVersion: number;
  /**
   * True when a write changed a value that the active sort or filter reads, so the displayed order
   * no longer matches the data: a deferred `updateCells`/`updateRows` batch, an edit, a paste, a
   * fill, a clear, or (in server mode) a push that marks a row stale. Drives a "re-sort"
   * affordance; `reconcileView()` (or any sort/filter/search change) clears it. With `useDataGridServerRows`, `reconcileView()`
   * keeps it `true` until the answer delivers the stale rows again. See
   * {@link useDataGridViewStale}.
   */
  viewStale: boolean;
  /**
   * Under a server sort or filter, the ids of loaded rows that a push changed in a column the spec reads. The row keeps
   * its place and carries `data-row-stale` until the server delivers it again. Empty in a client grid.
   */
  staleRowIds: ReadonlySet<string>;
  /** Recomputed by _syncProps/setColumnOrder-ish actions that touch order/visibility. */
  visibleColumns: readonly AnyColumnDef[];
  /**
   * Imperative scroll-into-view, registered by the mounted `DataGridRoot` (null before mount/after
   * unmount). Lets add-ons outside the root's subtree (e.g. `data-grid-toolbar`'s search, which sits
   * as a `DataGridRoot` sibling) move the viewport without reaching into
   * root-internal refs. See {@link useDataGridScrollToCell}.
   */
  scrollToCellImpl: ((coord: ViewCoord, options?: { withDetail?: boolean | undefined }) => void) | null;
  /** DOM focus for the active cell's element, or the grid when that element is not rendered; registered by the mounted `DataGridRoot`, like `scrollToCellImpl`. */
  focusImpl: (() => void) | null;
  /** Runs a keymap action like its bound key; registered by the mounted `DataGridRoot`. `preventDefault` and `triggerKey` carry a key event's effects. */
  runShortcutImpl: ((action: keyof Keymap, event?: { preventDefault: () => void; triggerKey?: string | undefined }) => void) | null;
  /** Focuses the quick-search input; registered by the mounted `DataGridSearch` (null without one), which makes `focusSearch` leave the key to the browser. */
  focusSearchImpl: (() => void) | null;
  /**
   * The autosize measure context the mounted `DataGridRoot` registers (fonts, mounted row
   * window, header-menu flag) — `null` before mount/after unmount, when
   * {@link DataGridActions.autosizeColumns} measures nothing.
   */
  measureFonts: (() => AutosizeMeasureContext | null) | null;
  /** @internal The data-write cluster's mutable context box (see `data-write.ts`); exposed here so the `useDataGridScrollToCell` ref resolution shares its row-index cache and stale-ref warn flag. */
  dataWrite: DataWriteContext;
  /**
   * The `readOnly` sync prop, defaulted to `false`: editing and delete are disabled grid-wide,
   * independent of any per-column `readOnly`. Seeded from the provider's init props (SSR and the
   * first client paint already see it) and kept in sync by the config phase, so a flip to `true`
   * is live before the next event; every reader (root `aria-readonly`, interaction, clipboard,
   * context menu) goes through this field.
   */
  readOnly: boolean;
  /** `true` while the server hook holds the rows of the previous spec: user gestures that write are refused, consumer writes pass. Only `useDataGridServerRows` sets it. */
  serverHeld: boolean;
  /** The column whose header shows the inline rename input, or `null`. */
  renamingColumnId: string | null;
  /** The last row of the result is loaded; `true` for client data. */
  atResultEnd: boolean;
  /** Rows per page of a server source in page mode, else `null`. */
  serverPageSize: number | null;
  /** The row `createRow` made for an edit on the spare row, until the edit commits or cancels. */
  spareDraft: { row: unknown; rowId: string; gap: readonly unknown[] } | null;
  /** How many blank columns `spareColumn="grow"` holds after the last column. */
  blankColumns: number;
  /** The open text editor on a blank column, which has no column definition yet. */
  blankEdit: { coord: ViewCoord; rowId: string | null; columnId: string | null; initialText: string; error: string | null; session: number } | null;
  /** The texts that wait for their column or row, oldest first; their cells show them. */
  blankWrites: readonly { coord: ViewCoord; rowId: string | null; columnId: string | null; id: number; text: string }[];
  /** How many columns a write asked the app for and still waits for: the next ones at the end are its own. */
  blankColumnsAsked: number;
  /** How many blank rows `spareRow="grow"` holds after the last row. */
  blankRows: number;
  /**
   * The effective keymap — `DEFAULT_KEYMAP` merged with the `keymap` sync prop — seeded at store
   * creation and kept in sync by the config phase, the single source of truth for bindings
   * (backing the `data-grid-keybindings` add-on). Keeps its reference while the prop's entries
   * are content-equal (see `keymapContentEqual`). `DEFAULT_KEYMAP` when no prop is passed.
   */
  keymap: Keymap;
  /** The merged command map: the plugins' commands in array order, then the consumer's `commands`, which win silently; a plugin command named after a built-in action is dropped. `null` when no plugin or consumer command exists. */
  commands: Record<string, GridCommand<unknown>> | null;
  /** {@link DEFAULT_LABELS} deep-merged with the `labels` sync prop; see {@link useDataGridLabels}. */
  labels: DataGridLabels;
  /** The `locale` sync prop, `"en-US"` when absent. */
  locale: string;
  /** The live-region text of the latest row move (drag, keyboard, or a move action); empty before the first. */
  rowMoveAnnouncement: string;
  /** What the grid's live region announces next; the region formats it from the current labels. `seq` grows with every record, so a repeated text is announced again. `null` before the first. */
  liveAnnouncement: LiveAnnouncement | null;
  /** The public actions only — the `_`-prefixed internals live in the store-private table ({@link getInternalActions}), never in state. */
  actions: DataGridActions;
};

/** `DataGridStoreState` with `data` typed as `readonly ReadonlyRow<TData>[]` — the state view {@link useDataGridSelector} hands its selector. Every row in `data` originated from the grid's own `TData`-typed `data`/`defaultData` prop, so the widening is safe. */
export type DataGridStoreStateOf<TData> = Omit<ReadableStoreState, "data" | DataGridInternalStateKey> & { data: readonly ReadonlyRow<TData>[] };

/** The state arrays that every read outside the store hands out as `readonly`: the store replaces them, a reader must not change them. */
export type ReadonlyStateArrays = { columnOrder: readonly string[] | null; sortState: readonly SortSpec[]; filterState: readonly FilterNode[]; searchMatches: readonly SearchMatch[]; viewIndex: readonly number[] };

/** {@link DataGridStoreState} as readers see it: the {@link ReadonlyStateArrays} fields are `readonly`. A helper that only reads picks from this type. */
export type ReadableStoreState = Omit<DataGridStoreState, keyof ReadonlyStateArrays> & ReadonlyStateArrays;

export type DataGridInternalStateKey = "dataControlled" | "selectAllStage" | "editingRejectionCount" | "selectionPointer" | "lastHighlightedRow" | "lastHighlightedCol" | "rowRangeGesture" | "sortControlled" | "filterControlled" | "filterJoinControlled" | "searchControlled" | "pageControlled" | "pageSizeControlled" | "searchMatchSet" | "groupByControlled" | "pivotControlled" | "expandedControlled" | "expandedRule" | "detailExpandedControlled" | "serverGroupLayout" | "rowIdentityVersion" | "scrollToCellImpl" | "focusImpl" | "runShortcutImpl" | "focusSearchImpl" | "measureFonts" | "dataWrite" | "tree" | "detail" | "spareDraft" | "blankRows" | "blankColumns" | "blankEdit" | "blankWrites" | "blankColumnsAsked";

export type { ApplyCellUpdatesOptions, CellErrorEntry, CellErrorTarget, DataGridActions, DeleteRowsOptions, MoveRowsTarget, RowActionResult, RowActionSkipReason, SelectAllMatchingResult, SelectLineActionOptions } from "./action-types";
import type { DataGridActions } from "./action-types";

/** What a live region announcement reports: the `kind` of a {@link LiveAnnouncement}. */
export type LiveAnnouncementKind = "rowMove" | "rowsChecked" | "results" | "viewStale" | "saveRejected" | "historyBlocked" | "historyIdTaken" | "groupExpanded" | "groupCollapsed" | "groupFailed" | "groupTooManyOpen" | "detailOpened" | "detailClosed" | "tooManyCells" | "writeHeld" | "clipboardTruncated" | "checkedRowsUnloaded" | "columnMoved" | "columnResized" | "rowMoveSkipped";

/** `count` is the new 1-based position or the new width in px of a column, the moved rows, the checked rows, the view's loaded rows, or the rows a save refused, the rows a blocked history step names, by `kind`; `partial` marks a result count that leaves out unloaded rows, a `rowsChecked` announcement of "all matching" for a result of unknown size (`count` is unused), or a `historyBlocked` step whose rows are not loaded yet (absent: the rows are gone). */
export type LiveAnnouncement = { kind: LiveAnnouncementKind; count: number; seq: number; partial?: true | undefined; /** The group a `groupExpanded`, `groupCollapsed`, or `groupFailed` announcement names, the row of a `detailOpened` or `detailClosed` announcement, the column of a `columnMoved` or `columnResized` announcement, or the text of a `rowMoveSkipped` announcement. */ label?: string | undefined };

/** Full store shape: interaction state + the stable actions object. */
export type DataGridStore = DataGridStoreState;

/** The row actions that report through `onRowActionSkipped`; `deleteRowsAt` as `deleteRows`, `duplicateRowsAt` as `duplicateRows`, and `moveRowsAt` and `moveRowsBy` as `moveRows`. Each name is a live action; `insertRowsAt` keeps the `At` because `insertRows` is its deprecated form. */
export type RowActionName = "insertRowsAt" | "duplicateRows" | "deleteRows" | "moveRows";

export type { SyncInputs } from "./sync-inputs";
export { syncInputsEqual, treeSyncInputs } from "./sync-inputs";

export type { CommitResult, RowEdit } from "./commit";

/**
 * The `store` branch of {@link DataGridProviderProps}/{@link DataGridProps}: a consumer-created
 * store is passed ALONE — any sync prop next to it would be silently ignored (the owner's
 * `useDataGridStoreProps` call drives the store), so the mapped-`never` makes it a type error.
 * Dev mode warns once when an untyped (cast) caller passes both anyway.
 */
export type ExternalStoreProps = { store: StoreApi<DataGridStoreState> } & {
  [K in keyof DataGridSyncProps<unknown>]?: never;
};
/** The owned-store branch of {@link DataGridProviderProps}/{@link DataGridProps}: this instance self-creates and syncs the store from the sync props. */
export type OwnedStoreProps<TData> = DataGridSyncProps<TData> & { store?: undefined };

/** Props for {@link DataGridProvider}. */
export type DataGridProviderProps<TData = unknown> = (ExternalStoreProps | OwnedStoreProps<TData>) & {
  children: ReactNode;
  /** Receives the grid's imperative handle ({@link DataGridApi}), the same object `useDataGridApi` returns under this provider. */
  ref?: Ref<DataGridApi<TData>> | undefined;
  /**
   * A consumer-created store (from `useDataGridStoreProps`) to serve to the subtree instead
   * of self-creating one. When set, the provider becomes a pure context shell: no store
   * creation, no prop sync, no subscription wiring — the owner's `useDataGridStoreProps` call
   * drives the store and must pass the same live props; pass the store ALONE (see
   * {@link ExternalStoreProps} for why sync props next to it are a type error).
   */
  store?: StoreApi<DataGridStoreState> | undefined;
};
export type { DataGridCellState, DataGridRowCellState } from "./cell-state-types";
