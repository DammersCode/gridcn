import type { SelectionChangeDetails } from "./selection-change";
import type { ExpandedState, PivotSpec, ServerGroupLayout } from "../group-types";
import type { ViewCellRef, ViewCoord, AutosizeOptions, ColumnGroupDef, ColumnLayout, DataChange, DataGridPlugin, FilterJoinOperator, FilterNode, FetchFilterValues, GridCommand, ReadonlyRow, GridEditEndEvent, CheckedRowsLifetime, GridValidationErrorEvent, HeaderClickBehavior, Keymap, CellMouseHandler, RowMarkersMode, SelectionState, SearchMode, SortSpec } from "../types";
import type { DeepPartialLabels } from "../labels";
import type { DataGridFeatureProps } from "./feature-props";
import type { DataGridKeyProps } from "./key-props";
import type { GateAbortReason, GateContext, GateName } from "./gate-signal";
import type { GridErrorEvent } from "./grid-error";
import type { SaveAck, SaveConflictContext, SaveContext, SaveRejectedContext, SaveResolution } from "./write-ack";
import type { AnyCellType, ClipboardCopyCtx, ClipboardPasteCtx, ColumnDefOf, RowActionName, RowActionSkipReason } from "./types";

/** Where the row ids come from: `getRowId`, or rows with a string or number `id` field. An optional `id` is not enough, because the default id throws for a row without one. */
export type RowIdProps<TData> = { getRowId: (row: ReadonlyRow<TData>, dataRowIndex: number) => string } | { data?: readonly (TData & { id: string | number })[] | undefined; defaultData?: readonly (TData & { id: string | number })[] | undefined };

/** Live props synced from the consumer's render into the store on every change, typed over the consumer's row shape. */
export type DataGridSyncProps<TData = unknown> = {
  /**
   * Controlled row array (React `value` semantics): the app owns it, and every mutation
   * (edit/paste/fill/delete/row-ops) shows at once and reaches it only through `onDataChange`. An
   * unstored change lasts until the next sync of `data` (a new `data` array, or a change of another
   * view input such as `columns` or `sortState`) replaces it. An unstored change that follows an
   * earlier change before the app rendered it lasts until a new `data` array. Mutually exclusive with
   * `defaultData`: both at mount, `data` wins; `data` after a `defaultData` seed is ignored (dev-mode
   * warns once). A `data` that is undefined at mount and defined later makes the grid controlled,
   * unless the grid wrote its own rows first. Omit `data` and pass `defaultData` for the uncontrolled mode.
   */
  data?: readonly TData[] | undefined;
  /**
   * Uncontrolled row array (React `defaultValue` semantics): seeds the store ONCE at creation and
   * the store then OWNS it — every mutation applies internally with no app-side state required;
   * `onDataChange` still fires as an optional notification. Changing this prop on a later render is
   * ignored (uncontrolled, matching `<input defaultValue>`). Mutually exclusive with `data` — see
   * that prop's doc for precedence.
   */
  defaultData?: readonly TData[] | undefined;
  // ColumnDef's 3rd param (TValidate) erases to `any`, not `unknown`: `validate`'s function-or-schema
  // union can't stay bivariant as a plain property, so a defineColumns literal's narrow-TValue `validate` needs this widening.
  columns: readonly ColumnDefOf<TData>[];
  /** Fields every column gets unless it sets them itself, such as `width`, `sortable`, or `resizable`; a column field replaces the default field whole. */
  defaultColumn?: Partial<Omit<ColumnDefOf<TData>, "id" | "header" | "headerText" | "accessorKey" | "accessorFn" | "setValue">> | undefined;
  /**
   * Stable, unique id of a row. Defaults to the row's `id` field (string or number) and throws
   * for a row without one. Required for a row type without an `id`, or with an optional one.
   */
  getRowId?: ((row: ReadonlyRow<TData>, dataRowIndex: number) => string) | undefined;
  /**
   * Disables every user write grid-wide, independent of any per-column `readOnly`: editing, delete, paste, fill, cut,
   * row operations, row id swaps, undo, and redo. Setting it to `true` cancels an open edit session.
   * A `"stream"` push (`updateCells`, `updateRows`, `deleteRows`) still writes. Default `false`.
   */
  readOnly?: boolean | undefined;
  /**
   * Merged over `DEFAULT_KEYMAP`: per-action bindings here take precedence, and an action mapped to `[]` is unbound.
   * An inline object literal is fine.
   */
  keymap?: Keymap | undefined;
  /** Fired once per change (a user gesture, an action, or a `"stream"` push) with the next data array and a row-id-based delta batch, after the grid stores that array. */
  onDataChange?: ((next: readonly ReadonlyRow<TData>[], change: DataChange<TData>) => void) | undefined;
  /**
   * Saves a change on a server. Runs once per change after `onDataChange`, for every `source` except
   * `"rollback"` (the revert of a refusal), `"stream"` (a server push must not echo back), and `"id-swap"`. Return a promise
   * to acknowledge the change: it resolves with nothing (accepted) or `{ rejected }` (see {@link SaveAck}),
   * or rejects (the whole change is refused). While the promise is pending the rows are `saving`. A refusal
   * reverts the refused entries through `onDataChange` with `source: "rollback"`.
   *
   * `ctx.signal` aborts when the grid unmounts or `saveTimeoutMs` runs out; `ctx.actions` is the grid's actions.
   *
   * Call order: `onDataChange`, `onSave`, plugin observers. After a refusal: the rollback `onDataChange`,
   * then `onSaveRejected`.
   */
  onSave?: ((change: DataChange<TData>, ctx: SaveContext) => void | Promise<SaveAck<TData>>) | undefined;
  /**
   * Refuses a save whose promise has not settled after this many ms: its `ctx.signal` aborts, the rows revert, and
   * `onSaveRejected` receives `reason: "timeout"` on each rejection. A later answer is ignored. Default: off (a save waits for its promise).
   */
  saveTimeoutMs?: number | undefined;
  /**
   * Fired once per acknowledged change that the server refused, after the grid reverted it; see {@link SaveAck}.
   * A throw goes to `reportError` and does not stop the grid.
   */
  onSaveRejected?: ((ctx: SaveRejectedContext<TData>) => void) | undefined;
  /**
   * Decides what a refused row becomes when the server sent its current row (`SaveRejection.current`).
   * Return `"theirs"` (or nothing) to take the server's row, `"mine"` to keep the row in the grid, or
   * `{ row }` for a merged row. `"mine"` and `{ row }` commit one `"merge"` change on top of the server's row, which
   * `onSave` receives. A promise keeps the row `saving` until it settles; see {@link SaveConflictContext}.
   */
  resolveSaveConflict?: ((ctx: SaveConflictContext<TData>) => SaveResolution<TData> | PromiseLike<SaveResolution<TData>>) | undefined;
  /**
   * Receives each failed operation once: a load, a refused or timed-out save, a conflict past the round limit, and the
   * requests of the add-ons. A callback of the operation itself, such as `onSaveRejected`, wins over it. It replaces the
   * development warning the grid writes for a failure without a handler; the grid still shows the failure in its UI.
   * Without it and `onSaveRejected`, a throw or a rejection of `onSave` goes to `reportError`.
   * A throw or a rejection goes to `reportError`. See {@link GridErrorEvent}.
   */
  onError?: ((event: GridErrorEvent) => void) | undefined;
  /**
   * Row-level cross-field validation, run once per touched row after a write gesture commits
   * (edit, paste, fill, delete-contents, updateCells/updateRows, and every `commitChange` except a `"stream"`
   * change, where it validates the inserted and updated rows, so an import, an undo and a rollback validate too) — the row already has ALL of the
   * gesture's cells applied, so the verdict is independent of column order inside a paste. Return
   * `columnId -> message` to surface errors (they land in `cellErrors`, same display as server
   * errors), `null` when the row is fine. Values still commit either way. Not run on
   * `insertRowsAt`/`duplicateRows`/delete or on consumer `data` replacement. A promise does not hold the write:
   * its verdict merges into `cellErrors` when it settles. A newer verdict for the same row
   * supersedes a pending one, and a verdict for a row that is gone is dropped. A
   * throw or a rejection adds no cell error. `signal` aborts when a newer run for the same row supersedes this one,
   * when the row is gone, and when the grid unmounts; an aborted verdict is dropped. An id swap
   * (`replaceRowId`) cancels a pending verdict of the row and runs `validateRow` again for the swapped row.
   */
  validateRow?: ((row: ReadonlyRow<TData>, rowId: string, ctx: GateContext) => Record<string, string> | null | Promise<Record<string, string> | null>) | undefined;
  /**
   * Custom cell types keyed by `ColumnDef.type`, merged OVER the built-in registry — built-ins
   * you do not name keep working. A `null` entry removes a built-in (or a previously provided
   * type); the grid then renders its columns with the `text` fallback, drops their edits, pastes,
   * and deletes, and dev-warns about the unresolvable type. An inline object literal is fine: the grid rebuilds the registry only
   * when an entry changes identity, so define each type once, outside render.
   */
  cellTypes?: Record<string, AnyCellType | null> | undefined;
  /** Overrides a cell's clipboard-copy text. `ctx.text` is the cell type's own text, for the cells you do not change. */
  processCellForClipboard?: ((value: unknown, ctx: ClipboardCopyCtx<TData>) => string) | undefined;
  /**
   * Overrides parsing pasted text into a cell value. `ctx.fromText` is the column's own parser, for the cells you do not change.
   * A promise holds the paste until every cell settles. A second paste aborts a pending one with the reason `"superseded"`.
   * A throw or a rejection rejects that cell, and the paste goes on.
   */
  processCellFromClipboard?: ((text: string, ctx: ClipboardPasteCtx<TData>) => NonNullable<unknown> | null | undefined | Promise<unknown>) | undefined;
  /**
   * Runs on the parsed paste grid before it's applied; returning `false` (or a promise of `false`)
   * vetoes the paste entirely. `columnIds` and `rowIds` name the columns and the view rows the block covers from `target`, in order; both stop where the grid ends, `rowIds` also at a row that is not loaded, and a group row shows its group id. A second paste aborts a pending one with the reason `"superseded"`. A throw or a rejection cancels the
   * paste. The cell cap applies to the settled grid. `ctx.signal` aborts when the grid goes read-only,
   * an edit starts, `gateTimeoutMs` runs out, or the grid unmounts; an aborted result is dropped.
   */
  processPaste?: ((payload: { cells: string[][]; target: ViewCoord; columnIds: readonly string[]; rowIds: readonly string[]; /** @deprecated Read `ctx.signal`; removed in 3.0. */ signal: AbortSignal }, ctx: GateContext) => string[][] | false | Promise<string[][] | false>) | undefined;
  /**
   * Prefixes formula-like copied cells (leading `=`, `+`, `-`, `@`, their full-width forms, TAB, CR, or LF; plain numbers
   * exempt) with `'` in the clipboard text and HTML, for Ctrl+C/Ctrl+X and the context menu's
   * Copy/Cut. A paste back into gridcn still restores the raw value. Default `true`; `false` copies raw text.
   */
  sanitizeClipboardFormulas?: boolean | undefined;
  /** Whether a copy or cut starts with one row of the column header texts, in the text and the HTML table; default `false`. A paste back into gridcn skips nothing, so copy without headers to paste into the grid. */
  copyHeaders?: boolean | undefined;
  /** Marker column mode; default 'none'. See {@link RowMarkersMode}. */
  rowMarkers?: RowMarkersMode | undefined;
  /** Whole-row selection channel gestures (marker click, Shift+Space); default true. */
  enableRowSelection?: boolean | undefined;
  /** Whether a row accepts a check; default every row. An unselectable row stays visible with a disabled check box, and no click, key, range, select all, or tree check adds it. An unloaded row and a row whose predicate throws are unselectable. A check the host sets through `checkedRowIds` or `selection` stays as given. Pass a stable function: a new one makes the grid read every view row again. */
  isRowSelectable?: ((row: ReadonlyRow<TData>, rowId: string) => boolean) | undefined;
  /**
   * The rows that accept a check, as a filter the server evaluates; it must match `isRowSelectable`. With it, the header
   * box and `selectAllMatching` select all matching also under `isRowSelectable`: the `allMatching` value of
   * `useDataGridSelectedRows` carries it, and its `count` is `null`. A change ends all matching. It narrows the selection
   * only; the server still checks its own rules.
   */
  selectableFilter?: FilterNode | undefined;
  /** Whether a check holds more than one row; default true. `false` makes a check replace the checked row, also a filter-hidden one, and hides the select-all box. */
  enableMultiRowSelection?: boolean | undefined;
  /** Whether the delete-rows key (and the cell menu's Delete rows item) deletes; default false, as a delete also needs an `onSave` that handles `delete` operations. Without it, the key skips with reason `"disabled"`. `actions.deleteRows` and `actions.deleteRowsAt` keep working. */
  enableRowDelete?: boolean | undefined;
  /** Whether a paste that runs past the last row adds rows through `createRow`; default `true`. Without `createRow`, or with `false`, the rows past the end are dropped. A paste that starts on the spare row or a blank row adds rows whenever that row shows. */
  enablePasteNewRows?: boolean | undefined;
  /** Whether a paste that runs past the last column adds columns through `columnActions.insert` while `spareColumn` shows blank columns; default `true`. With `false`, and without blank columns, the cells past the last column are dropped. */
  enablePasteNewColumns?: boolean | undefined;
  /**
   * One empty row after the last row; a click, typing, a paste or a fill on it adds a row through `createRow`. Default `false`.
   * A number shows that many blank rows, at most 1,000, and `"grow"` adds more as the user scrolls or moves the cursor to their end.
   * There a click selects the blank cell, and a write creates every row up to it as one change. So `1` is not the same as `true`.
   * `true` keeps the row at the bottom of the viewport while the end of the rows is out of view; `"inline"` shows it only after the last row.
   * It is not part of `data`: counts, selection, copy, export, find and row actions leave it out.
   * It needs `createRow` and does not show on a read-only, grouped, tree or pivot grid, or while every matching row is checked.
   * With client pages, only the last page has it. Without a sort or filter, a click, a typed row or a paste on it on a full last page opens the next page.
   * `useDataGridServerRows` shows it after the last row once that row is loaded. If you fetch the pages yourself, pass it only on the last page.
   */
  spareRow?: boolean | "inline" | number | "grow" | undefined;
  /**
   * Blank columns after the last column, at most 50; `"grow"` adds more as the user scrolls or moves the cursor to their end. Default none.
   * A click selects a blank cell. Typing there calls `columnActions.insert` for every column up to it, then writes the text as one change.
   * Tab moves the cell while they show; Escape, then Tab leaves the grid.
   * It needs `columnActions.insert`. A read-only, grouped, tree, or pivot grid and one with a column pinned to the end show none, and `renderHeaderEnd` draws no track beside them.
   */
  spareColumn?: number | "grow" | undefined;
  /** The column gestures the grid offers; each callback adds its header menu items. The app keeps owning `columns` and applies each change. */
  columnActions?: DataGridColumnActions<TData> | undefined;
  /** Confirms a column delete before `columnActions.remove` runs; `false`, or a promise of `false`, cancels it. Undo and redo skip it. */
  onBeforeDeleteColumns?: ((columnIds: readonly string[], ctx: GateContext) => boolean | void | Promise<boolean | void>) | undefined;
  /**
   * How long the checked rows last. Default `'across-filters'` with `totalRowCount`, else `'until-cleared'` when `rowMarkers` shows a checkbox, else `'until-click'`; an explicit value always wins. `useDataGridSelectionConfig` returns the value that applies.
   * - `'until-click'`: a cell or column selection (click, arrows, Shift or Ctrl click, a header click, Ctrl+Space) clears the checked rows.
   * - `'until-cleared'`: the checked rows stay across those gestures, and row operations (delete, duplicate, move, the cell menu's
   *   row items) act only on the checked rows while any exist. Escape, the checkboxes, Ctrl+A, a click on a row number, a row delete,
   *   and `clearSelection` still change the checks.
   * - `'across-filters'`: like `'until-cleared'`, and a checked row is remembered by id when it leaves the view (a page change, a window
   *   move, a filter that hides it) and checked again when it returns. Remembered rows stay out of every row action, the controlled
   *   `selection`, and select all; `useDataGridHiddenCheckedCount` reads their number, and `actions.selectAllMatching()` needs it with
   *   `totalRowCount`. A server-sorted or server-filtered grid without `totalRowCount`, and a scroll-mode grid without `totalRowCount`, behave like `'until-cleared'`.
   */
  checkedRowsLifetime?: CheckedRowsLifetime | undefined;
  /**
   * Wait in ms between the last keystroke and the commit of the grid's own text inputs: the toolbar search, the
   * filter value inputs, the set-filter search, find & replace, and the lookup editor. `0` commits each keystroke. A component's own
   * prop (such as `DataGridSearch debounceMs`) wins. Default 200.
   */
  inputDebounceMs?: number | undefined;
  /**
   * Most cells that one copy, paste, Delete, or fill covers. A larger Delete or fill changes nothing and the live region reads `labels.grid.tooManyCells`; a larger copy or paste keeps the first rows and it reads `labels.grid.clipboardTruncated`.
   * Each warns in development. Default 200,000, also for a value that is not a number >= 0. `Infinity` lifts the cap.
   */
  maxWriteCells?: number | undefined;
  /**
   * Shows `pageSize` rows of the sorted and filtered view at a time. The grid keeps the whole `data`, so sort, filter, aggregates, and streamed patches work across every page. Set it to turn paging on (`defaultPageSize` seeds it, `pageSize` controls it with `onPageSizeChange`). `null` or unset shows every row, and so does a value that is not a finite number >= 1 (NaN, 0, negative, Infinity); a fraction rounds down. `useDataGridPagination` and `useDataGridServerRows` read such a value as the first of `pageSizeOptions`. A change of the sort, the filters, or the client search goes back to page 1.
   * `pageSizeOptions` lists the sizes the footer offers (default 10, 25, 50, 100); the bar's own `pageSizeOptions` wins.
   */
  pageSize?: number | null | undefined;
  defaultPageSize?: number | null | (() => number | null | undefined) | undefined;
  onPageSizeChange?: ((pageSize: number | null) => void) | undefined;
  pageSizeOptions?: readonly number[] | undefined;
  /** The current page, 1-based. Controls it with `onPageChange`; `defaultPage` seeds it. A page past the last one shows the last. Default 1. */
  page?: number | undefined;
  defaultPage?: number | (() => number | null | undefined) | undefined;
  onPageChange?: ((page: number) => void) | undefined;
  /**
   * Aborts an async gate (`onBeforeDeleteRows`, `onBeforeDeleteColumns`, `columnAction` (each `columnActions` callback), `validateRow`, `onBeforeEditStart`, `createRow`, `duplicateRow`, `processPaste`, `processCellFromClipboard`, `processReplace`, the import `mapColumn`, an async `validate` holding a paste, fill, or clear, `processFill` of the fill add-on,
   * `resolveTexts` of a lookup paste) whose promise
   * has not settled after this many ms (one number for every gate, or a number per gate name): its `signal` aborts, the action is cancelled, and the next action can start. Default: off
   * (a gate waits for its promise).
   */
  gateTimeoutMs?: number | Partial<Record<Exclude<GateName, "import">, number>> | undefined;
  /** Fires when a row action (`insertRowsAt`, `duplicateRows`, `deleteRows`, `moveRows`) does nothing, with its name and the reason; the row actions also return it. `moveRowsAt` and `moveRowsBy` report as `moveRows`, and `deleteRowsAt` as `deleteRows`, and its `source: "stream"` path never reports. Shortcuts and menu items run through the same actions, so one handler can toast every skip. */
  onRowActionSkipped?: ((ctx: { action: RowActionName; reason: RowActionSkipReason; count?: number | undefined }) => void) | undefined;
  /**
   * Fires once for every async gate the grid stopped waiting for, with the gate's name and why: `"timeout"` (see `gateTimeoutMs`),
   * `"changed"` (the rows, the checked rows, or `readOnly` changed, the active cell moved during `onBeforeEditStart` or `createRow` of the spare row, or an edit started during `processPaste`), `"superseded"` (a newer run replaced it), `"cancelled"` (the user pressed Escape), or `"reset"`.
   */
  onGateAborted?: ((ctx: { gate: GateName; reason: GateAbortReason }) => void) | undefined;
  /**
   * Declares that `data` is a window of a larger result of this many rows (`null`: the size is unknown),
   * such as the current server page, the loaded part of a scroll-mode source, or a server-filtered window. With
   * `checkedRowsLifetime="across-filters"`, a checked row that leaves `data` is remembered by row id in every mode and checked
   * again when it returns, and `actions.selectAllMatching()` can check the whole result.
   * Setting it, even to `null`, makes `checkedRowsLifetime` default to `'across-filters'` and `sortMode` and `filterMode` default to `"server"`.
   * `useDataGridSelectedRows` reads the outcome. Default: `undefined` (`data` is the whole result).
   */
  totalRowCount?: number | null | undefined;
  /**
   * Announces the view's row count through the grid's live region after a filter, sort, or
   * filter-group change. A server sort or filter commit stays quiet; the count is read when the load
   * ends, and a changed numeric `totalRowCount` is read as the count. A client filter still announces
   * under `sortMode="server"`. A scroll-mode source counts its loaded rows only. Default `false`.
   */
  announceResults?: boolean | undefined;
  /**
   * Runs before every row delete the grid starts: the Delete rows shortcut, the context-menu
   * item, and `actions.deleteRows` / `deleteRowsAt` (except `deleteRows` with `source: "stream"`). `rowIds` are the rows that go; `hiddenCount`
   * counts the hidden checked rows that stay. Return `false` (or a promise of `false`) to cancel; any other answer, `undefined` too, deletes, as for `onBeforeEditStart`.
   * A newer delete aborts a pending one (`"superseded"`) and runs instead. A throw or a rejection cancels. `ctx.signal` aborts when
   * the grid goes read-only, the rows or the checked rows change, or the grid unmounts; an aborted
   * result is dropped.
   */
  onBeforeDeleteRows?: ((payload: { rowIds: readonly string[]; hiddenCount: number; /** @deprecated Read `ctx.signal`; removed in 3.0. */ signal: AbortSignal }, ctx: GateContext) => boolean | void | Promise<boolean | void>) | undefined;
  /**
   * Supplies the values of the header filter popover and the `isAnyOf` input from a backend, one list
   * per search. Columns with `options.choices` keep their declared list. Without it, both lists come
   * from the loaded rows.
   */
  fetchFilterValues?: FetchFilterValues | undefined;
  /** Whole-column selection channel gestures (a header click in `headerClickBehavior="select"` mode, Ctrl+Space, the header menu); default true. */
  enableColumnSelection?: boolean | undefined;
  /** Multi-cell rectangular range gestures (shift-click/drag, shift+arrow); false collapses to single-cell active only. Default true. */
  enableRangeSelection?: boolean | undefined;
  /** Ctrl/Cmd-click multi-range (rangeStack); false makes it behave as a plain click. Default true. */
  enableMultiRange?: boolean | undefined;
  /** Enables the header resize handle grid-wide; default true. Per-column `resizable: false` still wins. */
  enableColumnResize?: boolean | undefined;
  /** Enables drag-to-reorder columns grid-wide; default true. `false` also makes `setColumnOrder` do nothing. Per-column `reorderable: false` still wins. */
  enableColumnReorder?: boolean | undefined;
  /** Enables pin/unpin actions grid-wide; default true. `false` also makes `setColumnPin` do nothing. Per-column `pinnable: false` still wins. */
  enableColumnPinning?: boolean | undefined;
  /** How a plain header click behaves; default 'sort'. See {@link HeaderClickBehavior}. */
  headerClickBehavior?: HeaderClickBehavior | undefined;
  /** Partial i18n override, deep-merged over {@link DEFAULT_LABELS}; see {@link useDataGridLabels}. */
  labels?: DeepPartialLabels | undefined;
  /**
   * BCP 47 language tag, such as `"de-DE"`. It formats the numbers and dates of `number` and `date` columns, the status bar, and the default labels.
   * It also sets the sort language unless `sortLocale` is set. A column `options.locale` and the status bar `formatValue` win. Default `"en-US"`, so the server and the browser render the same text.
   */
  locale?: string | undefined;
  /**
   * Builds a new row for `insertRowsAt` (`index` is the data index at request time); absent makes `insertRowsAt` a dev-warning no-op (duplicateRows/deleteRows don't need it).
   * `ctx.anchorRowId` is the row the insert targets (null without one), and `ctx.position` its side. `ctx.source` is `"paste"` for a row that a paste past the last row adds, `"spare"` for a row that a click or typing on the spare row adds, `"fill"` for a row that a fill into the spare row adds, else `"insert"`. A typed spare-row row is built when the edit starts and dropped when the edit is cancelled, so `createRow` must have no side effects.
   * In a tree, `ctx.parentId` is the anchor's parent id (null when the anchor shows at the top and outside a tree): a new row with that parent lands next to the anchor among its siblings.
   * A promise holds the insert until every row settles; a newer insert aborts a pending one (`"superseded"`)
   * and a throw or a rejection cancels it (`"gate-threw"`). `signal` aborts when the grid goes read-only, the row the insert
   * was anchored to is gone, or the grid unmounts; an aborted result is dropped.
   */
  createRow?: ((index: number, ctx: GateContext & { anchorRowId: string | null; position: "above" | "below"; parentId: string | null; source: "insert" | "paste" | "spare" | "fill" }) => TData | Promise<TData>) | undefined;
  /**
   * Builds a duplicated row's identity for `duplicateRows`: given the
   * source row and its new data index, returns the row to insert (with a distinct id, e.g. a fresh
   * UUID, so the copy's `getRowId()` never collides with its source's React key). Absent makes
   * `duplicateRows` a dev-warning no-op — mirrors `createRow`/`insertRowsAt`. A promise holds the
   * duplicate until every copy settles; a newer duplicate aborts a pending one (`"superseded"`) and a
   * throw or a rejection cancels it (`"gate-threw"`). `signal` aborts when the grid goes read-only, every source row is gone,
   * or the grid unmounts; an aborted result is dropped.
   */
  duplicateRow?: ((row: ReadonlyRow<TData>, dataRowIndex: number, ctx: GateContext & { parentId?: string | null | undefined }) => TData | Promise<TData>) | undefined;
  /**
   * Consumer-defined keyboard commands keyed by name — the dispatch target of keymap bindings
   * that name no built-in action (see {@link GridCommand}). A name that shadows a built-in action
   * wins over it (dev-warned once). Pass a stable reference.
   */
  commands?: Record<string, GridCommand<TData>> | undefined;
  /**
   * Controlled multi-sort spec. Omitted (undefined), the grid owns the sort. Provided (even `[]`), this prop is the
   * source of truth: `onSortStateChange` still fires on every user-driven change (header click, `setSortState`), but the
   * displayed order moves only when the prop changes. A column named twice keeps its first sort.
   */
  sortState?: readonly SortSpec[] | undefined;
  /** Whether the sort holds more than one column; default true. `false` makes Shift+click and the `addSort` key replace the sort, keeps the first sort of `defaultSortState`, `setSortState`, or a restore, and hides "Add sort" in the sort list once a sort exists. A controlled `sortState`, and sorts applied before the prop turns `false`, stay until removed. */
  enableMultiSort?: boolean | undefined;
  /**
   * Who orders the rows. `"client"`: the grid sorts `data` by `sortState`. `"server"`:
   * the grid only tracks the spec (header click cycle, `aria-sort`, sort indicator, `onSortStateChange`)
   * and never reorders `data`; the consumer fetches rows in that order, e.g. with `useDataGridServerRows`.
   * Default: `"server"` while `totalRowCount` is set (`data` is a window of the result), else `"client"`. Set `"client"` to sort the window locally.
   */
  sortMode?: "client" | "server" | undefined;
  /**
   * BCP 47 tag that decides the client text sort, the text range filters, and the filter value lists. It covers `gt`, `gte`, `lt`, `lte`, and `isBetween`, and the lists of the header filter and the filter menu. Defaults to `locale`, then `"en-US"`: the server render and the browser order rows alike.
   * To follow the browser, read `navigator.language` after mount. Under `sortMode="server"` the grid does not sort rows; the server owns their order. A malformed or unsupported tag falls back to `"en-US"` with one development warning.
   */
  sortLocale?: string | undefined;
  /** Ignores the accent marks U+0300 to U+036F, so `"jose"` finds `"José"`. It removes them after Unicode decomposition, so `é` reads `e` and `й` reads `и`. Other marks stay, such as Hebrew and Arabic points and kana voicing marks. Letters such as `ł`, `ø` and `ß` stay too. It covers the text operators of the client column filters, the quick search, and find and replace. Default `false`. A server filter or search compares as your server does. */
  ignoreDiacritics?: boolean | undefined;
  /** Seeds the sort ONCE at store creation (uncontrolled, like `defaultData`); later changes are ignored. `sortState` wins when both are given. A function runs once on the client after mount, never on the server, so it can read `localStorage` without a hydration mismatch. */
  defaultSortState?: readonly SortSpec[] | (() => readonly SortSpec[] | null | undefined) | undefined;
  /** Fires after the user (or `actions.toggleSort`/`setSortState`) changes the sort: uncontrolled, after the grid writes it; controlled, with the next sort. See `sortState`. */
  onSortStateChange?: ((next: SortSpec[]) => void) | undefined;
  /** @deprecated Use `onSortStateChange`; this name still fires and warns once in development. */
  onSortChange?: ((next: SortSpec[]) => void) | undefined;
  /** Controlled group columns, outermost first. Unknown, `groupable: false`, and repeated ids drop; at most 4 levels. */
  groupBy?: readonly string[] | undefined;
  /** Seeds the group columns once at store creation. A function runs once on the client after mount. */
  defaultGroupBy?: readonly string[] | (() => readonly string[] | null | undefined) | undefined;
  /** Fires after the user (or `setGroupBy`, `toggleGroupBy`) changes the group columns. */
  onGroupByChange?: ((next: readonly string[]) => void) | undefined;
  /** Controlled pivot: one generated column per key of the pivot column and per built-in `aggregate`; needs `groupBy`. `{ columnIds: [] }` is off. */
  pivot?: PivotSpec | undefined;
  /** Seeds the pivot once at store creation. A function runs once on the client after mount. */
  defaultPivot?: PivotSpec | (() => PivotSpec | null | undefined) | undefined;
  /** Fires after `setPivot` changes the pivot, with `{ columnIds: [] }` when it turns off. */
  onPivotChange?: ((next: PivotSpec) => void) | undefined;
  /** Controlled open groups or tree parents: `mode` sets the default (`"collapsed"`, `"expanded"`, `"depth"` with `depth`, or `"rule"` through `isExpandedByDefault`), and `ids` flip it. A toggle applies at once and emits. Default: every group collapsed. */
  expanded?: ExpandedState | undefined;
  /** Seeds the open groups once at store creation, in any mode of `expanded`. A function runs once on the client after mount. Default: mode `"rule"` with `isExpandedByDefault`, else every group collapsed. */
  defaultExpanded?: ExpandedState | (() => ExpandedState | null | undefined) | undefined;
  /** `"server"` shows the group rows of `groupLayout` and never buckets rows. Default: `"server"` when `groupLayout` is set, else `"client"`. The server hook sets it. */
  groupMode?: "client" | "server" | undefined;
  /** The group rows of a server grid, laid out by the server hook. Without it `groupMode="server"` renders ungrouped. */
  groupLayout?: ServerGroupLayout | undefined;
  /** Fires after the user (or `toggleGroup`, `setExpanded`, `expandAll`, `collapseAll`, `expandToDepth`, `reveal`) changes the open groups. */
  onExpandedChange?: ((next: ExpandedState) => void) | undefined;
  /** Controlled filter tree; same controlled/uncontrolled semantics as `sortState`. The top level combines with `filterJoin`; a {@link FilterGroup} has its own join. */
  filterState?: readonly FilterNode[] | undefined;
  /** Controlled join of the top-level filters: `"and"` (default) matches every entry, `"or"` any one. Same controlled/uncontrolled semantics as `filterState`. */
  filterJoin?: FilterJoinOperator | undefined;
  /** Seeds the top-level join ONCE at store creation; see `defaultSortState`, also for the function form. Default: `"and"`. */
  defaultFilterJoin?: FilterJoinOperator | (() => FilterJoinOperator | null | undefined) | undefined;
  /** Fires after the user (or `actions.setFilterJoin`) changes the top-level join: uncontrolled, after the grid writes it; controlled, with the next join. */
  onFilterJoinChange?: ((next: FilterJoinOperator) => void) | undefined;
  /**
   * Who filters the rows. `"client"`: the grid filters `data` by `filterState`. `"server"`:
   * the grid only tracks the spec (filter menu, header filters, `data-filtered`, `onFilterStateChange`) and
   * never filters `data`; the consumer fetches the matching rows, e.g. with `useDataGridServerRows`.
   * Default: `"server"` while `totalRowCount` is set, else `"client"`. Set `"client"` to filter the window locally.
   */
  filterMode?: "client" | "server" | undefined;
  /** Seeds the filters ONCE at store creation; see `defaultSortState`, also for the function form. */
  defaultFilterState?: readonly FilterNode[] | (() => readonly FilterNode[] | null | undefined) | undefined;
  /** Fires after the user (or `actions.setFilterState`) changes the filters: uncontrolled, after the grid writes them; controlled, with the next filters. See `filterState`. */
  onFilterStateChange?: ((next: FilterNode[]) => void) | undefined;
  /** @deprecated Use `onFilterStateChange`; this name still fires and warns once in development. */
  onFilterChange?: ((next: FilterNode[]) => void) | undefined;
  /** Controlled quick-search text; same controlled/uncontrolled semantics as `sortState`. */
  searchText?: string | undefined;
  /** Seeds the quick-search text ONCE at store creation; see `defaultSortState`, also for the function form. */
  defaultSearchText?: string | (() => string | null | undefined) | undefined;
  /** Fires after the user (or `actions.setSearchText`) changes the search text: uncontrolled, after the grid writes it; controlled, with the next text. See `searchText`. */
  onSearchTextChange?: ((next: string) => void) | undefined;
  /** Whether the quick search hides the rows without a match (`"filter"`, default) or only highlights the matches (`"highlight"`); a tree keeps the parents of a match, and under `filterMode="server"` or a pivot it only highlights. */
  searchMode?: SearchMode | undefined;
  /**
   * Installed plugins (add-ons that reach into the grid): overlay layers, row bands, data-change
   * observers, commands, keymap bindings, and root mounts — one seam instead of one per add-on.
   * Resolved at store creation (so SSR has band heights and `aria-rowcount`) and re-resolved in
   * the config phase only when the list actually changes: an entry is unchanged when its `name`
   * and every member keep their identity, so an inline `plugins={[fill.plugin, …]}` array is fine.
   * Array order is precedence and visual order (overlays paint in order, later on top; top bands
   * stack from the header down; bottom bands stack top to bottom; `Mount`s and observers run in
   * order). A plugin object attaches to ONE grid — a second grid resolving the same object is a
   * dev error. The list is row-shape-agnostic: a typed `DataGridPlugin<TData>` is assignable to it,
   * and an inline plugin's `onDataChange` observer sees `unknown` rows. See {@link DataGridPlugin}.
   */
  plugins?: readonly DataGridPlugin<unknown>[] | undefined;
  /**
   * Seeds column widths, order, hidden columns, and pins once, over the `columns` prop's own defaults; the layout wins
   * over a column's `width` and `pin`. Later changes to this value are ignored. Pair it with `onColumnLayoutChange` to
   * save and restore a user's layout. A partial layout is normalized like `columnLayout`: unknown column ids are dropped,
   * `order` gets missing ids appended in column order, widths are clamped, and pins on `pinnable: false` columns are ignored.
   * A function runs once on the client after mount, never on the server, like the function form of `defaultSortState`.
   */
  defaultColumnLayout?: Partial<ColumnLayout> | (() => Partial<ColumnLayout> | null | undefined) | undefined;
  /**
   * Controlled column layout (React `value` semantics, gesture-first like `selection`): each
   * provided part (`widths`, `order`, `pins`, `hidden`) replaces that part, and an omitted part
   * stays uncontrolled — the store keeps its current value for it, so
   * `columnLayout={{ widths }}` controls only widths and a user reorder survives. A gesture
   * writes the store at once and fires `onColumnLayoutChange`; a `columnLayout` prop that changes
   * identity, is not an echo of a value the grid just fired, and differs from the grid's current
   * snapshot then overrides the store. Omitted (undefined) keeps the uncontrolled behavior
   * (store-owned, with events).
   */
  columnLayout?: Partial<ColumnLayout> | undefined;
  /**
   * Shared headers above runs of columns, by column id; groups nest. The columns stay flat. A group
   * keeps its columns next to each other: reorder moves a column inside its group and a group as a
   * block, and a saved or restored `order` that splits a group is repaired. Unknown ids, a column
   * listed twice, a repeated group id, and nesting deeper than 8 levels are dropped. Pass a stable
   * identity for `header` nodes.
   */
  columnGroups?: readonly ColumnGroupDef[] | undefined;
  /**
   * Runs one {@link DataGridActions.autosizeColumns} pass after mount, when the view first has
   * rows (a scroll-mode grid waits for its first block); it runs once per mount. Columns with a saved
   * width (`columnWidths`) keep it — a saved layout wins. `true` uses the action's defaults;
   * an options object narrows the pass.
   */
  autosizeOnMount?: boolean | AutosizeOptions | undefined;
  /**
   * Fires once per committed column-layout change (resize drag release/autosize, reorder drop,
   * pin/unpin, show/hide, `setColumnLayout`) with the full current `ColumnLayout` snapshot -
   * never per drag frame, and never when nothing changed. Fired from the store actions layer, no
   * React-render dependency. See `defaultColumnLayout` for the seed path and `columnLayout` for
   * the controlled one.
   */
  onColumnLayoutChange?: ((next: ColumnLayout) => void) | undefined;
  /**
   * Controlled selection (React `value` semantics, gesture-first): a gesture writes the store at
   * once and fires this callback; a `selection` prop that changes identity, is not an echo of a
   * value the grid just fired, and differs structurally from the grid's current value then
   * overrides the store. An applied value with an `anchor` moves the active cell to the anchor
   * (a normal active cell move: `onActiveCellChange` fires); without an anchor the active cell stays.
   * Omitted (undefined) keeps the uncontrolled behavior (store-owned, with events). Mutually
   * exclusive with `defaultSelection`; when both are given, `selection` wins (dev-mode warns once).
   */
  selection?: SelectionState | undefined;
  /**
   * Seeds the selection ONCE at store creation (React `defaultValue` semantics): the value
   * resolves against the initial data/columns, and a resolved `anchor` also seeds the initial
   * active cell. Later changes to this value are ignored (uncontrolled, like `defaultData`),
   * which also means a consumer `data` swap never re-applies it. Mutually exclusive with
   * `selection` - see that prop's doc for precedence.
   */
  defaultSelection?: SelectionState | (() => SelectionState | null | undefined) | undefined;
  /**
   * Fires on every committed selection change (click, extend step, range push, row/column/all selection, clear)
   * with the current selection in stable {@link SelectionState} terms plus a lazy `details.getValues()` accessor.
   * Fires only when the selection differs structurally from the last one, so a sort that keeps the selection's rows
   * fires nothing. `details.phase` is `"end"` for a settled selection: a click, a key, an API call. A pointer drag fires `"drag"` for each
   * step after the press, then once more with `"end"` on release, so `phase === "end"` skips the steps. `getValues()` reads the values only when you call it.
   */
  onSelectionChange?: ((next: SelectionState, details: SelectionChangeDetails) => void) | undefined;
   /**
    * Fires when the active cell changes to a different cell, when it follows its record or column to
    * another view position (a sort, filter, data change, column hide, reorder, or pin), when another
    * record comes under it (a lazy row load, or a clamp after its row or column left the view), or
    * when it is cleared (`null`). Re-selecting the same cell on the same record and column does not fire.
    * On the spare row, `rowId` is `""`.
    */
   onActiveCellChange?: ((next: ViewCellRef | null) => void) | undefined;
   /**
    * Fired when an edit session is about to start (Enter/F2, type-to-replace, double-click) with
    * the target cell's ids and view position. Return `false` to VETO the edit (any other answer proceeds, as for `onBeforeDeleteRows`) — `startEditing`
    * then makes no state change at all (no session, no active cell move). A checkbox cell opens no editor;
    * the veto holds or blocks its toggle instead. A promise holds the editor: it opens when
    * the promise settles, unless the promise is `false`, the user moved to another cell, or the
    * grid went read-only. A newer edit start aborts a pending one (`"superseded"`). A throw or a rejection cancels.
    * `signal` aborts when the active cell moves to another cell, the edit is cancelled (Escape), the grid
    * goes read-only, or the grid unmounts; an aborted result is dropped.
    */
   onBeforeEditStart?: ((cell: ViewCellRef, ctx: GateContext) => boolean | void | Promise<boolean | void>) | undefined;
   /**
    * Fired when an edit session starts: the editor opened on the cell, also on the spare row. Each start is followed by
    * exactly one {@link onEditEnd}, also when the grid unmounts. A checkbox toggle fires both after its write.
    */
   onEditStart?: ((cell: ViewCellRef) => void) | undefined;
   /**
    * Fired when an edit session ends — `commit` after the session closes, `cancel` with a `reason` when the draft is
    * discarded (including a remap that drops the edited cell). See {@link GridEditEndEvent}.
    */
   onEditEnd?: ((event: GridEditEndEvent) => void) | undefined;
   /** Fired per refused commit attempt (validation, a schema, or an activation cell): the session stays open, so `onEditEnd` does not fire. */
   onEditRejected?: ((cell: ViewCellRef) => void) | undefined;
   /**
    * Fires after a paste, a fill, a Delete or Cut clear, an `updateCells` call, a find and replace, or an
    * `editRows` save or checkbox toggle settles, only when at least one cell was rejected by validation — the accepted cells are applied first. See {@link GridValidationErrorEvent}.
    */
   onValidationError?: ((event: GridValidationErrorEvent) => void) | undefined;
   /** Fired on a double-click on a cell. See {@link CellMouseHandler}. */
   onCellDoubleClick?: CellMouseHandler<TData> | undefined;
   /** Fired on a right-click on a cell; the `data-grid-context-menu` add-on listens at the root and is unaffected. See {@link CellMouseHandler}. */
   onCellContextMenu?: CellMouseHandler<TData> | undefined;
    /** Fired on a plain click on a cell. See {@link CellMouseHandler}. An inline function is fine. */
    onCellClick?: CellMouseHandler<TData> | undefined;
    /**
     * Fired after a row-window commit with the rendered view-row range `[start, end)` (inclusive
     * start, exclusive end — same convention as `useRowWindow`'s `RowWindow`). With `enableVirtualization={false}`
     * every row renders, and the range is the rows in view plus one row of overscan. It is a data-row range
     * only while the view is the identity: no client-side sort or filter is active (`sortMode="server"`
     * and `filterMode="server"` keep it so). Only fires when the
     * range actually changed since the last call, including once for the initial mount commit; a
     * scroll tick that stays within the current window's overscan buffer does not re-fire it.
     * Useful for lazy-loading/prefetch/analytics add-ons; core has no fetching logic of its own.
     */
    onRenderedRowsChange?: ((range: { start: number; end: number }) => void) | undefined;
    /**
     * Fires on every live width write during a resize drag (`actions.previewColumnWidth`, per drag
    * frame) — the in-progress counterpart to `onColumnLayoutChange`'s once-per-commit snapshot.
   * Fired from the store actions layer, no React-render dependency. Not called for the commit
   * itself (drag release/autosize) — pair with `onColumnLayoutChange` if you need that too.
   */
  onColumnResizing?: ((ctx: { columnId: string; width: number }) => void) | undefined;
} & DataGridFeatureProps<TData> & DataGridKeyProps<TData>;

/** Where `columnActions.insert` adds a column. `index` is the position in `columns` the new column takes. `column` is set when undo restores a removed column or redo repeats an insert: insert that definition, with its id. */
export type ColumnInsertAt<TData = unknown> = { index: number; side: "left" | "right"; anchorColumnId: string | null; /** How many columns to add at `index`; more than 1 when a write reaches past the last column. Never above 1 with `column`. */ count: number; column?: ColumnDefOf<TData> | undefined };

/** One column change that a `columnActions` callback applied: what a plugin's `onColumnAction` receives and `useDataGridHistory` undoes. `values` holds the cells of the loaded rows. */
export type ColumnActionRecord<TData = unknown> =
  | { kind: "insert"; columnId: string; at: ColumnInsertAt<TData>; /** Set when a write past the last column asked for it: the change that fills it follows. */ grown?: true | undefined }
  | { kind: "rename"; columnId: string; title: string; prev: string }
  | { kind: "remove"; columns: { column: ColumnDefOf<TData>; index: number; values: { rowId: string; value: unknown }[] }[] }
  | { kind: "move"; columnId: string; from: number; to: number };

/** The column gestures of `columnActions`. A promise holds the gesture until it settles; a throw or a rejection reaches `onError` with code `"column-action-failed"`. `ctx.signal` aborts when the grid stops waiting. */
export type DataGridColumnActions<TData = unknown> = {
  /** Adds `at.count` columns at `at.index`, in one state update, before it returns or its promise settles. When fewer show, the grid calls it again for the rest. A second insert from the menu or the header is refused while an async one runs; a write past the last column waits for it. */
  insert?: ((at: ColumnInsertAt<TData>, ctx: GateContext) => void | Promise<void>) | undefined;
  /** Sets the header title of `columnId`; never called with an empty or unchanged title. */
  rename?: ((columnId: string, title: string, ctx: GateContext) => void | Promise<void>) | undefined;
  /** Removes the columns, after `onBeforeDeleteColumns` agrees. */
  remove?: ((columnIds: string[], ctx: GateContext) => void | Promise<void>) | undefined;
  /** Moves `columnId` so that it ends at `toIndex` in `columns`. A header drag, the menu and the keyboard call it instead of changing the local column order. */
  move?: ((columnId: string, toIndex: number, ctx: GateContext) => void | Promise<void>) | undefined;
};
