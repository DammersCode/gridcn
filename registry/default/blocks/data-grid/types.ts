import type { FC, ReactNode } from "react";
import type { DataGridLabels } from "./labels";
import type { CellValidateContext } from "./validation/validate-context";
import type { GateContext } from "./store/gate-signal";
import type { OnCellKeyDown } from "./store/key-props";
import type { KeyBinding } from "./keyboard/key-syntax";
import type { StandardSchemaV1 } from "./standard-schema";
import type { AggregateReducer } from "./group-types";
import type { CellEditorProps, CellTypeFilter, ColumnFilter } from "./cell-type-types";
import type { DataGridApi } from "./plugin-types";
import type { ColumnPin } from "./column-layout-types";
import type { ColumnDefOf } from "./store/types";

export type { KeyBinding };

/** A row as the grid hands it out: read it, never write it. Edit through `updateCells`/`commitChange` or pass a new `data` array; the grid keeps sort keys per `data` array. */
export type ReadonlyRow<TData> = unknown extends TData ? TData : Readonly<TData>;

export type { StandardSchemaV1, StandardSchemaV1Issue, StandardSchemaV1Result } from "./standard-schema";

export type { CellEditorProps, CellTypeFilter, CellTypeValueInput, ColumnFilter, FilterValueInputProps } from "./cell-type-types";
export type { DataGridApi, DataGridPlugin, DataGridPluginCtx, DataGridReadState, DataGridStoreWrapper, PluginRowBands } from "./plugin-types";
export type { AutosizeOptions, ColumnGroupDef, ColumnLayout, ColumnPin } from "./column-layout-types";

// `keyof unknown & string` is `never`, so the erased `ColumnDef<unknown, ...>` needs this case,
// else `accessorKey` collapses to an uninhabited `undefined` field.
/** The keys of a row type that a column `accessorKey` can name; any string for an untyped row. */
export type AccessorKeyOf<TData> = unknown extends TData ? string : keyof TData & string;

declare const viewIndexBrand: unique symbol;

/** A row position in the current view. Build one with {@link viewIndex}. The `At` row actions take a plain number or a `ViewIndex`. */
export type ViewIndex = number & { readonly [viewIndexBrand]: true };

/** Marks `index` as a view row position for an `At` action. */
export const viewIndex = (index: number): ViewIndex => index as ViewIndex; // the brand exists only in the type

/** Marks each of `indexes` as a view row position for an `At` action. */
export const viewIndexes = (indexes: readonly number[]): readonly ViewIndex[] => indexes as readonly ViewIndex[]; // the brand exists only in the type

/** Cell coordinate in view-index: 0-based view row (sorted/filtered, not a data index) and 0-based visible-column index (marker columns excluded). It reshuffles under sort and filter — never persist it or compare it across a reorder; address cells by {@link CellRef} instead. */
export type ViewCoord = { col: number; row: number };

/** Stable cell identity: the row's `getRowId()` value plus the column's id. Survives sort, filter, and reorder — the coordinate for actions and the identity the cell ctx hands out. A ref whose row is not in the current data (filtered out, paged away, deleted) or whose column is hidden does not resolve: the action is a no-op, and dev mode warns once per grid. */
export type CellRef = { rowId: string; columnId: string };

/** A {@link CellRef} plus the view-index position the cell occupied when the event fired. */
export type ViewCellRef = CellRef & {
  /** The view (display) row index at fire time. */
  viewRowIndex: number;
  /** The view (display) column index at fire time. */
  viewColumnIndex: number;
};

/** How the quick search compares text: `matchCase` (default `false`) respects letter case, `wholeCell` (default `false`) matches only cells equal to a word, `byWord` (default `true`, for one `setSearchText` call) splits the search on whitespace so a row matches when every word matches some cell; `false` matches the whole text as one word. */
export type SearchOptions = { matchCase?: boolean | undefined; wholeCell?: boolean | undefined; byWord?: boolean | undefined };

/** What the quick search does to the rows: `"filter"` (default) marks the matches and hides the rows without one, `"highlight"` keeps every row. */
export type SearchMode = "highlight" | "filter";

/** `T` with every member set: `Required` keeps an explicit `| undefined` under `exactOptionalPropertyTypes`. */
export type Resolved<T> = { [K in keyof T]-?: Exclude<T[K], undefined> };

/** The two opposite corners of a rectangular selection; either diagonal order is accepted on resolve. */
export type CellRange = { start: CellRef; end: CellRef };

/**
 * The grid's selection in stable {@link CellRef} terms: the primary range with its anchor, the
 * ctrl-click range stack, and the whole-row/whole-column channels. The active cell is
 * deliberately not part of it — it moves on every arrow key, and controlling it would push every
 * keystroke through the consumer's render; it stays uncontrolled with `onActiveCellChange`.
 * `anchor` can lie inside the range (Ctrl+A puts the active cell as the anchor inside the
 * region); a resolved anchor outside its range resets to `range.start`.
 */
export type SelectionState = {
  /** The primary range's anchor (Excel's white cell), or `null` when there is no primary range. */
  anchor: CellRef | null;
  /** The primary range; `null` when only the row/column channels (or nothing) are selected. */
  range: CellRange | null;
  /** Earlier ctrl-click ranges, oldest first. */
  rangeStack: readonly CellRange[];
  /** Row ids of the row channel, in view order: the checked rows in the view, without the remembered hidden ones that `getSelectedRows()` includes. */
  rowIds: readonly string[];
  /** Column ids of the column channel, in view order. */
  columnIds: readonly string[];
};

/** What a marker mode renders: the 1-based view row index, the row-select checkbox, or both (number swapped for the checkbox on hover/selected). */
export type RowMarkersContent = "number" | "checkbox" | "both";

/**
 * Marker column mode: a pinned-left column rendered BEFORE all data columns, outside the data
 * column index space (ViewCoord.col / aria-colindex / aria-colcount are all untouched by it).
 * The plain modes (`number`/`checkbox`/`both`) render the selection chrome only and keep the
 * marker a pure row-select surface — a drag there is always the row-range select. The
 * `reorder`-prefixed family renders the drag handle on top of the suffix's content and is the
 * ONLY family that arms the drag-to-reorder gesture
 * and the press ZONE decides the gesture: the drag handle zone reorders on drag and never changes the selection, while the checkbox glyph and the number/rest of the cell stay pure row-select.
 */
export type RowMarkersMode = "none" | RowMarkersContent | "reorder" | `reorder-${RowMarkersContent}`;

/** How long the checked rows last; see `checkedRowsLifetime` on `DataGridSyncProps`. */
export type CheckedRowsLifetime = "until-click" | "until-cleared" | "across-filters";

/** Rectangular cell region, half-open on the far edge (a cell c is inside if x <= c < x + width). */
export type GridRect = { x: number; y: number; width: number; height: number };

/**
 * Selection model.
 * `cell` is the anchor (Excel's white cell) and is always inside `range`.
 * `rangeStack` holds additional rectangles from ctrl-click multi-range; never contains `range`.
 * `rows`/`columns` are whole-row/column selection channels, distinct from `current`.
 */
export type GridSelection = {
  current: {
    cell: ViewCoord;
    range: GridRect;
    rangeStack: GridRect[];
  } | null;
  rows: CompactSelectionLike;
  columns: CompactSelectionLike;
};

/** Structural interface of CompactSelection so types.ts stays dependency-free. */
export type CompactSelectionLike = {
  readonly length: number;
  hasIndex(index: number): boolean;
  /** Content equality over both members' runs, independent of internal slice layout. */
  equals(other: CompactSelectionLike): boolean;
  hasAll(range: [number, number]): boolean;
  toArray(): number[];
  /** The member indices as sorted, merged, half-open `[start, end)` runs. */
  runs(): readonly (readonly [start: number, end: number])[];
};

/**
 * Selection-gesture configuration. All default `true`.
 * Disabling a channel removes both its gestures (header/marker click, drag) AND its selection
 * channel: e.g. `enableColumnSelection: false` makes header clicks a no-op, not just un-rendered.
 */
export type SelectionConfig = {
  enableRowSelection: boolean;
  enableColumnSelection: boolean;
  enableRangeSelection: boolean;
  enableMultiRange: boolean;
  enableMultiRowSelection: boolean;
};

/** One data mutation. Operations are row-id-based so history survives sort/filter (never index-keyed). */
export type DataOp<TData> =
  | {
      type: "update";
      /**
       * The id of the row. A value write that changes the row id, such as an edit of the id field, names the id after
       * the write; `prev` holds the old one. `replaceRowId` names the id before the swap. `commitChange` finds the row
       * by `rowId` only, so a change you build names the id the row has before the write. Undo and redo of `useDataGridHistory` find the row by either id.
       */
      rowId: string;
      row: ReadonlyRow<TData>;
      prev: ReadonlyRow<TData>;
      /** Per-cell detail when known (cell edits, paste, fill); absent for whole-row updates. */
      cells?: { columnId: string; value: unknown; prev: unknown }[] | undefined;
    }
  | { type: "insert"; rowId: string; row: ReadonlyRow<TData>; index: number }
  | { type: "delete"; rowId: string; row: ReadonlyRow<TData>; index: number }
  | {
      type: "move";
      rowId: string;
      row: ReadonlyRow<TData>;
      /** The row's position before the move. */
      from: number;
      /** The row's position after the move (final index; `applyChange` deletes by id and places the row at output slot `to`, `invertChange` swaps `from`/`to`). `from` and `to` index the loaded `data`, so on a paged grid they count from the first loaded row, not from the page. */
      to: number;
      /** The id of the row that follows the moved row in `data` after the whole batch; absent when the row ends last. A server places the row with this id, which does not depend on what the server has loaded. A move that `commitChange` applies with neither neighbor id, such as an undo or a redo, gets both from the data after the batch. */
      beforeRowId?: string | undefined;
      /** The id of the row that precedes the moved row in `data` after the whole batch; absent when the row ends first. */
      afterRowId?: string | undefined;
    };

/** One user gesture = one batch (a paste, a fill, a delete-range is a single entry). */
export type DataChange<TData> = {
  ops: DataOp<TData>[];
  /**
   * Origin of the change, for history labeling and consumer filtering. `"stream"` tags a
   * `updateCells`/`updateRows` batch; `useDataGridHistory` drops it by default, because a
   * 100-updates/s feed would evict the user's whole undo stack in seconds. `"app"` tags an
   * imperative `record()` entry (a programmatic change the consumer applied itself).
   * `"replace"` tags a find-and-replace batch (an `updateCells` call the `data-grid-find-replace` add-on makes); `useDataGridHistory` records it.
   * `"history"` tags an undo or redo; `"rollback"` tags `useDataGridHistory().rollback`, which reverts a
   * change whose save failed, and a refusal returned from `onSave` reverts through it as well. Neither is recorded.
   * `"merge"` tags the change `resolveSaveConflict` commits on top of the server's row; `onSave` receives it, history does not record it.
   * `"id-swap"` tags `replaceRowId`, which swaps a row's id for the server's.
   * `onSave` never receives a `"rollback"`, a `"stream"` or an `"id-swap"` change.
   */
  source: "edit" | "paste" | "fill" | "delete" | "cut" | "row-operation" | "import" | "history" | "rollback" | "merge" | "id-swap" | "stream" | "replace" | "app";
  /** Optional human-readable label for this entry (e.g. "Batch save rollback"); carried through the undo/redo stack as-is. */
  label?: string | undefined;
  /** On a `source: "rollback"` or `"merge"` change: the change this one reverts. */
  reverts?: DataChange<TData> | undefined;
  /** Ids of rows whose content this change took from the server's `SaveRejection.current` or a conflict resolution; older undo entries for them are stale. */
  serverRowIds?: readonly string[] | undefined;
};

/** The props of the `Cell` of a cell type and of a column's `renderCell`. */
export type CellRenderProps<TData, TValue, TOptions = unknown> = {
  /** The resolved cell value (through the column's `accessorKey`/`accessorFn`). */
  value: TValue;
  /** The full data row this cell belongs to. */
  row: ReadonlyRow<TData>;
  /** The row's `getRowId()` value — stable row identity (see {@link CellRef}). */
  rowId: string;
  /** The column's id. With `rowId`, addresses this cell stably. */
  columnId: string;
  /** Display (view-index) row index: the sorted/filtered position, matching what the user sees. NOT a stable index into `data` — it reshuffles under sort and filter. */
  viewRowIndex: number;
  /** The column's `options`, typed through `TOptions` (your declared options type) when the cell type is parameterized with it. A cell type's `Cell` and `renderCell` receive it. */
  options?: TOptions | undefined;
  column: ColumnDefOf<TData, TValue>;
  /** True while this cell is the active cell. */
  isActive: boolean;
};

/** Context passed to the grid-level {@link ColumnDef}-agnostic `getCellClassName` prop. */
export type CellClassNameCtx<TData, TValue> = {
  value: TValue;
  row: ReadonlyRow<TData>;
  /** The row's `getRowId()` value — stable row identity (see {@link CellRef}). */
  rowId: string;
  /** The column's id. With `rowId`, addresses this cell stably. */
  columnId: string;
  column: ColumnDefOf<TData, TValue>;
  /** Display (view-index) row index — the sorted/filtered position, matching what the user sees. */
  viewRowIndex: number;
};

/** Context passed to the grid-level `getRowClassName` prop; the row half of {@link CellClassNameCtx}. */
export type RowClassNameCtx<TData> = {
  row: ReadonlyRow<TData>;
  /** The row's `getRowId()` value. */
  rowId: string;
  /** Display (view-index) row index: the sorted/filtered position. */
  viewRowIndex: number;
  /** The row's index in `data`, as `getRowHeight` and `hasDetail` receive it. */
  dataRowIndex: number;
};

/**
 * Grid-level row class callback; merged via `cn()` after the built-in row classes. An inline function
 * is fine: rows re-render only when the function returns different classes for the rendered rows.
 */
export type GetRowClassName<TData> = (ctx: RowClassNameCtx<TData>) => string | undefined;

/** Grid-level cell class callback; same re-render rule as {@link GetRowClassName}. */
export type GetCellClassName<TData> = (ctx: CellClassNameCtx<TData, unknown>) => string | undefined;

/** The cell part of every cell callback ctx: `onCellClick`, `onCellDoubleClick`, `onCellContextMenu` and the `cell` of `onCellKeyDown`. */
export type CellCtx<TData, TValue = unknown> = {
  value: TValue;
  row: ReadonlyRow<TData>;
  column: ColumnDefOf<TData, TValue>;
  /** The row's `getRowId()` value — stable row identity (see {@link CellRef}). */
  rowId: string;
  /** The column's id. With `rowId`, addresses this cell stably. */
  columnId: string;
  /** Display (view-index) row index — matches {@link CellClassNameCtx.viewRowIndex}. */
  viewRowIndex: number;
  /** Data-column index (not the marker column) — matches `ViewCoord.col`. */
  viewColumnIndex: number;
};

/** The ctx of `onCellClick`, `onCellDoubleClick` and `onCellContextMenu`: the cell plus the native mouse event. */
export type CellMouseCtx<TData> = CellCtx<TData> & { event: MouseEvent };

/**
 * The type of `onCellClick`, `onCellDoubleClick` and `onCellContextMenu`. Each fires on a non-skeleton,
 * non-pinned-row cell, alongside whatever the gesture already does (select the cell, toggle a checkbox,
 * open an editor), and fires regardless of `readOnly`. It is a pure notification, never a veto point.
 */
export type CellMouseHandler<TData> = (ctx: CellMouseCtx<TData>) => void;

/**
 * Why an edit ended without a commit: `escape` (the editor cancelled), `error` (the editor threw), `api` (`cancelEditing()`),
 * `replaced` (another edit started), `readonly` (`readOnly` or `serverHeld` turned on), `unmount`,
 * `empty` (the spare row got an empty or unchanged value), `row-gone` (the row left `data`),
 * `column-gone` (the column left `columns`), or `out-of-view` (a filter, page, collapsed group,
 * or hidden column took the cell out of the view).
 */
export type GridEditCancelReason = "escape" | "error" | "api" | "replaced" | "readonly" | "unmount" | "empty" | "row-gone" | "column-gone" | "out-of-view";

/**
 * Fired by `onEditEnd` when an edit session ends: `commit` after the session closes (data written
 * or no-op), `cancel` with a `reason` when the draft is discarded. Each session ends with exactly
 * one `commit` or `cancel`. A refused commit keeps the session open and fires `onEditRejected`
 * instead. The committed value is not included — `onDataChange` carries it.
 */
export type GridEditEndEvent = ViewCellRef & ({ result: "commit" } | { result: "cancel"; reason: GridEditCancelReason; /** The editor's last draft on `row-gone` (the typed text of a text editor). */ draft?: unknown });

/** One cell a bulk write (paste, fill, `updateCells`) refused after validation: the target (stable id plus view position, `-1` outside the view) plus the value that failed and the validator's message. */
export type GridBulkValidationError = { rowId: string; columnId: string; viewRowIndex: number; value: unknown; message: string };

/**
 * Fired by `onValidationError` after a bulk paste, a fill, a Delete clear (`"delete"`), a Cut (`"cut"`), an `updateCells` call (`"stream"`, or `"replace"` for a find-and-replace batch), or an `editRows` save or a checkbox toggle (`"edit"`)
 * settles, ONLY when at least one cell was rejected — the accepted cells are already applied
 * (their `onDataChange`/`onSelectionChange` fire first). `rejected` lists every refused cell with
 * its validator's message. `applyCellUpdates` with `rejected` reports its own `source`, so `source` takes any {@link DataChange} source.
 */
export type GridValidationErrorEvent = { source: DataChange<unknown>["source"]; rejected: GridBulkValidationError[] };

/**
 * `F` with a method's bivariant parameter check. A function type written straight into a union is checked
 * contravariantly; one read from a method declaration keeps the bivariant check, so a narrow callback of a
 * `defineColumns` literal stays assignable to `ColumnDef<TData, unknown>`.
 */
export type BivariantMethod<F extends (...args: never[]) => unknown> = { fn(...args: Parameters<F>): ReturnType<F> }["fn"];

/**
 * A cell type implements rendering plus the value pipeline that powers copy, paste, fill,
 * delete, and import/export. The pipelines read
 * the value through DIFFERENT surfaces, so one override does not reach all of them:
 *
 * - display (the cell's rendered text) = `toDisplayText` when present, else `toText`.
 * - clipboard copy and export = `toText` (export with `text: "display"` reads `toDisplayText ?? toText`).
 * - sort = `compare` when the column declares this type, else a numeric-aware locale collation of
 *   the RAW `String(value)` — not of `toText` output.
 * - quick search = `toSearchText` when the type declares it, else `toText`; a column without a
 *   declared type searches `String(rawValue)` (a `select` column searches the choice LABEL; a
 *   `number` with `decimals` searches the rounded value; a `date` with a `displayFormat` searches
 *   the ISO string).
 * - filter = the raw-value predicate (`filter.match` of the column or of its cell type), else the
 *   built-in text matcher over `String(rawValue)`.
 * - fill = `toText` of the source cells, then the target column's `fromText`.
 * - no-op write (edit, paste, fill, `updateCells`) = `isEqual` when the type declares it, else `Object.is`.
 */
export type CellType<TData = unknown, TValue = unknown, TOptions = unknown> = {
  Cell: FC<CellRenderProps<TData, TValue, TOptions>>;
  Editor: FC<CellEditorProps<TData, TValue, TOptions>>;
  /** Serialize for clipboard/export; quick search uses it when the type declares no `toSearchText`. Filter never uses it — it matches the raw value. */
  toText(value: TValue, options?: TOptions): string;
  /** Optional display-only rendering (e.g. locale-formatted dates); the grid calls it without `this`, so do not use `this` in it or in `toText`. The cell renders `toDisplayText ?? toText`. Clipboard copy and export use `toText`; export with `text: "display"`, print, header filter set values, and the status bar read `toDisplayText ?? toText`, and so does autosize for a value without {@link CellType.chips}. */
  toDisplayText?: BivariantMethod<(value: TValue, options?: TOptions) => string> | undefined;
  /**
   * For a cell that shows `ChoiceChip`s on one line: the labels of its chips and, when the cell hides values, the widest `+N` text it can
   * reserve beside them. Autosize then fits the chips; `null` measures the value as text. A column with `renderCell` is measured as text.
   * Autosize measures chips styled as `ChoiceChip`, in a row with `CHOICE_CHIP_ROW_CLASS`, and a `+N` with `CHOICE_CHIP_OVERFLOW_CLASS`;
   * a `cellClassName` that widens the text is not measured. A type that copies a type with `chips` and draws no chips must remove `chips`.
   * Autosize passes `grid` with the grid's locale and labels, so the `+N` text matches the one the cell renders.
   */
  chips?: BivariantMethod<(value: TValue, options?: TOptions, grid?: { locale: string; labels: DataGridLabels }) => { labels: readonly string[]; overflow?: string | undefined } | null> | undefined;
  /** Parse from paste/import/typing. Call `rejectText()` for text it cannot parse: the cell keeps its value on paste, fill, import, and replace, and the grid reports the text. Return `clearValue()`'s result only to empty the cell on purpose. */
  fromText(text: string, options?: TOptions): TValue;
  /** Runs once per column before a paste calls `fromText`, with the column's distinct texts. A promise holds the paste as the `resolveTexts` gate. */
  resolveTexts?: BivariantMethod<(texts: readonly string[], options: TOptions | undefined, ctx: GateContext) => Promise<void> | void> | undefined;
  clearValue(options?: TOptions): TValue;
  isEmpty(value: TValue): boolean;
  /** Sort comparator for this type, given the column's `options`; when absent, sorting falls back to a numeric-aware locale collation of the raw `String(value)` — not of `toText` output. */
  compare?: BivariantMethod<(a: TValue, b: TValue, options?: TOptions) => number> | undefined;
  /** Whether two values of this type are the same cell content; a write of an equal value is a no-op (no change, no history entry, no `onDataChange`). Default `Object.is`. A throw counts as unequal. */
  isEqual?: BivariantMethod<(a: TValue, b: TValue, options?: TOptions) => boolean> | undefined;
  /** Text alignment of the default `Cell` rendering, in reading direction: `"end"` is the right in a left-to-right grid. Default `"start"`. */
  align?: "start" | "center" | "end" | undefined;
  /** Tabular-nums cell rendering for the end-aligned digits; number and date declare it. */
  numeric?: boolean | undefined;
  /** The quick-search text for a stored value; the default is `toText`. select declares the choice label. */
  toSearchText?: BivariantMethod<(value: TValue, options?: TOptions) => string> | undefined;
  /**
   * Validation for every column of this type; the shape of {@link ColumnDef.validate}, and `ctx` adds the
   * column's `options` and the grid `labels`. Every validation path (commit, paste, fill, updateCells, import)
   * runs the function form first, then the column's own `validate` (beside a column Standard Schema, it
   * receives no row and a `ctx` with only this cell). A Standard Schema type `validate` applies only to a column without its own.
   */
  validate?: ((value: TValue, row: ReadonlyRow<TData>, ctx: CellValidateContext<TData, TValue> & { options: TOptions | undefined; labels: DataGridLabels }) => string | null) | StandardSchemaV1<TValue> | undefined;
  /**
   * The edit gestures ACTIVATE this cell in place instead of opening an editor: Enter/F2, a
   * stationary click, and double-click commit `activate(value, options)` through `commitCellValue`
   * (no edit session: `onBeforeEditStart` asks first, `onEditEnd` reports `commit`, and `onEditRejected` a refusal). checkbox declares
   * `(value) => !value`. Absent, the gestures open the editor.
   */
  activate?: ((value: TValue, options?: TOptions) => TValue) | undefined;
  /**
   * Link target for a stored value. The grid routes every result through `safeHref` (http/https/
   * mailto only) before it renders or opens; a type cannot widen the allow-list. `url` declares
   * it; the `openLink` action (alt+Enter), Ctrl+click (Cmd+click on macOS), and middle-click open the safe href.
   */
  href?: BivariantMethod<(value: TValue, options?: TOptions) => string | null> | undefined;
  /** Filter capabilities for this type; each member falls back to the name-derived default when absent. */
  filter?: CellTypeFilter<TOptions> | undefined;
};

/**
 * `TValidate` defaults to `TValue` for normal authoring (nothing changes for consumers) but is a
 * SEPARATE type parameter so the store's erasure boundary (`AnyColumnDef`, `DataGridSyncProps.columns`)
 * can instantiate it independently as `any` (not `unknown` — proven necessary, see `validate`'s doc
 * below) while `TValue` (accessorFn/setValue/renderCell/etc.) keeps its real `unknown` erasure and
 * full type safety.
 */
export type ColumnDef<TData, TValue = unknown, TValidate = TValue> = {
  /** Stable identity — never derived from the header label. */
  id: string;
  /** String headers render truncated. Every header gets the sort arrow while the column is sorted; see `sortIndicator`. */
  header: string | ReactNode;
  /** Plain-text header when `header` is a ReactNode: names the column in export, import matching, autosize, menus, and assistive technology. */
  headerText?: string | undefined;
  accessorKey?: AccessorKeyOf<TData> | undefined;
  /**
   * Read accessor for computed or derived values. A column with ONLY `accessorFn` (no
   * `accessorKey`/`setValue`) is read-only by construction: edits, pastes, and fills are dropped
   * for it. Pair it with `setValue` to make the computed value writable.
   */
  accessorFn?: ((row: ReadonlyRow<TData>) => TValue) | undefined;
  /** Immutable write-back; defaults to spreading `accessorKey`. Required for writability when `accessorKey` is absent. */
  setValue?: BivariantMethod<(row: ReadonlyRow<TData>, value: TValue) => TData> | undefined;
  /**
   * Cell type registry key; default "text". A column without a `type` sorts with the numeric-aware
   * text compare that ignores case and accents, instead of the `text` type's `compare`.
   */
  type?: string | undefined;
  options?: unknown;
  /** Blocks edits; the function form decides per row. A function that throws makes the cell read-only. */
  readOnly?: boolean | ((row: ReadonlyRow<TData>) => boolean) | undefined;
  /**
   * Rejects a value: the function form returns an error message (`null` accepts) and gets `ctx` (the rows before the write, the cells this write sets, `valueOf`; `unique()` uses it), or any
   * `StandardSchemaV1` for `TValue` (Zod/Valibot/ArkType/...) — detected at the call site via
   * `"~standard" in validate`. A schema's `validate` can resolve async: the single-cell editor
   * commit waits for it with the editor open, `commitCellValue` and a checkbox toggle wait before they write, and a bulk write (paste, fill, `updateCells`) holds
   * the batch until every cell settles (at most 32 validations run at once).
   * On success the COMMITTED value is `result.value`: a schema can transform, but its output type is its input type, so a transform to another type does not type-check.
   * `TValidate` keeps `defineColumns` columns with a narrow `TValue` assignable to the shared `ColumnDef<TData, unknown>` array; it erases only at the store boundary (see `AnyColumnDef`).
   */
  validate?: ((value: TValidate, row: ReadonlyRow<TData>, ctx: CellValidateContext<TData, TValidate>) => string | null) | StandardSchemaV1<TValidate> | undefined;
  /** Validates every cell of this column that one write sets in one call (`null` accepts), after `validate`; one answer per cell, in order. Ignored beside a Standard Schema. */
  validateMany?: ((cells: readonly { value: TValidate; row: ReadonlyRow<TData> }[]) => readonly (string | null)[]) | undefined;
  /**
   * What a `validate` rejection does. `"block"` (default): a single-cell commit is refused (the editor
   * stays open with the message); paste, fill, `updateCells`, import, Delete, and Cut drop or clear the value (Delete and Cut keep the cell as it is). `"warn"`:
   * every one of those writes commits the value and flags the cell in `cellErrors` (same ring/tint/tooltip as
   * server errors, auto-cleared by the next valid write of that cell, and by undo of the write). A rejection
   * carries no transformed value, so `"warn"` commits the RAW value. A validator that throws blocks on both
   * modes. Warned cells are not reported through `onValidationError`. Per-row softness is expressed inside
   * the function form via its `row` argument (return `null` to skip the rule for that row).
   */
  validationMode?: "block" | "warn" | undefined;
  /** Rendered width in px; default 150. A resize clamps to `minWidth` and the 32px absolute floor. */
  width?: number | undefined;
  minWidth?: number | undefined;
  maxWidth?: number | undefined;
  /**
   * Proportional share of leftover viewport width. Columns with flex grow from their base
   * `width` to fill positive leftover space; clamped by `maxWidth`. A manual resize fixes the
   * column and removes it from flex distribution.
   */
  flex?: number | undefined;
  /** Initial pin side, applied when the column id first appears; `"start"` and `"end"` follow the inline axis, so both flip in a right-to-left page; change it at runtime through `setColumnPin` or the context menu. Pinned columns only reorder within their own pin zone. */
  pin?: ColumnPin | undefined;
  /** Removes the column from click-to-sort (header clicks no longer sort it); programmatic `setSortState`/`toggleSort` still apply, and the header shows their arrow and `aria-sort`. Default true. */
  sortable?: boolean | undefined;
  /** The directions a header click cycles through, in order; `null` is unsorted. Default `["asc", "desc", null]`. A click moves to the entry after the current one, and an unsorted column counts as `null`. Without `null` in the list, an unsorted column starts at the first entry. An empty list uses the default; to stop header sorting, set `sortable: false`. */
  sortingOrder?: readonly (SortSpec["direction"] | null)[] | undefined;
  /** Draws the built-in sort arrow in the header, for string and node headers alike. Set `false` when a node header draws its own arrow, such as `DataGridSortIndicator`. Default true. */
  sortIndicator?: boolean | undefined;
  /** Lets the grid group by this column. Default true. */
  groupable?: boolean | undefined;
  /** Reduces this column over each row group; the group row shows the result. */
  aggregate?: AggregateReducer<TData> | undefined;
  /** Excludes the column from the filter menu's column picker. Existing filter specs on it keep applying. Default true. */
  filterable?: boolean | undefined;
  /** Lets the client quick search, its highlight, and find and replace read this column. A `selectable: false` column is never searched. On a server grid the server's column map decides, as the query layer's `searchable` does. Default true. */
  searchable?: boolean | undefined;
  /** `false` makes this an action column. A press and the arrow keys never put the cursor on its cells. Ranges, select all, copy, paste, fill, and find leave it out. Its buttons keep their clicks and their Tab stops. API writes still reach it. Default true. */
  selectable?: boolean | undefined;
  /** Filter capabilities of this column; each member overrides the same member of the cell type's `filter`. */
  filter?: ColumnFilter | undefined;
  /**
   * Sort comparator over the whole data row (not the cell value); it replaces the column's
   * cell-type `compare`. A non-zero result orders the pair; a zero,
   * NaN, or thrown result defers that pair to the default text compare. `SortSpec` direction and
   * the empty-cell-last rule still apply.
   */
  sortCompare?: ((a: ReadonlyRow<TData>, b: ReadonlyRow<TData>) => number) | undefined;
  /** Initial visibility, applied when the column id first appears; toggle at runtime through `setColumnHidden` or the columns menu. */
  hidden?: boolean | undefined;
  /** `false` disables the resize handle for this column; default true. */
  resizable?: boolean | undefined;
  /** `false` disables drag-to-reorder for this column; default true. */
  reorderable?: boolean | undefined;
  /** `false` disables pin/unpin for this column; default true. */
  pinnable?: boolean | undefined;
  /** `false` keeps the column visible in the columns menu and the header menu; default true. `setColumnHidden`, URL state, saved views, and `hidden` still apply. */
  hideable?: boolean | undefined;
  /**
   * Display-only override that keeps the column's type pipeline; method-shorthand for the same bivariance reason as `validate`.
   * `props` is a {@link CellRenderProps}: `value`, `row`, `rowId`, `columnId`, `viewRowIndex`, `column`, `options`, and `isActive`.
   */
  renderCell?: BivariantMethod<(props: CellRenderProps<TData, TValue>) => ReactNode> | undefined;
  /** {@link OnCellKeyDown} for the cells of this column and its header: runs before the grid's own, and its `false` stops the grid. Like every column function, it compares by identity, so define it where `columns` stays stable. */
  onCellKeyDown?: BivariantMethod<OnCellKeyDown<TData>> | undefined;
  /**
   * Per-column cell class, merged via `cn()` after the built-in cell classes so it wins on
   * conflicting utilities. A plain string applies to every cell in the
   * column; the function form gets the same per-cell context as the grid-level `getCellClassName`
   * prop.
   */
  cellClassName?: string | BivariantMethod<(ctx: CellClassNameCtx<TData, TValue>) => string | undefined> | undefined;
  /** Per-column header cell class, merged via `cn()` after the built-in header classes. */
  headerClassName?: string | undefined;
};

/** Row height presets (px): 'compact' 28, 'default' 36, 'comfortable' 44; the `rowHeight` prop overrides any of these. */
export type DensityMode = "compact" | "default" | "comfortable";

/**
 * How a plain header click behaves. `'sort'` (default) cycles asc->desc->none on the clicked
 * column (shift+click adds it to a multi-sort). `'select'` selects the whole column instead, as
 * Ctrl+Space and the header menu do in every mode. `'none'` does neither.
 */
export type HeaderClickBehavior = "select" | "sort" | "none";

/** One sort: the column and its direction. */
export type SortSpec = { columnId: string; direction: "asc" | "desc" };

export type {
  BuiltInFilterOperator,
  FilterOperator,
  FilterOperatorInput, CustomFilterOperator, FilterJoinOperator,
  FilterSpec,
  FilterGroup,
  FilterValue,
  FetchFilterValuesContext, FetchFilterValues,
  FilterNode,
} from "./filter-spec";

/**
 * Named keyboard actions, as an interface so consumers can ADD actions by declaration-merging
 * this interface in their own module (the same path as `GridCellTypes` — the module is
 * `@/components/data-grid/types` for the default install layout):
 * ```ts
 * declare module "@/components/data-grid/types" {
 *   interface GridActions {
 *     saveAll: true;
 *   }
 * }
 * ```
 * A merged name binds through the `keymap` prop and resolves to a `commands` entry
 * ({@link GridCommand}). `typeToReplace` (type-to-replace) has no `DEFAULT_KEYMAP` binding: by
 * default any unbound printable key on an active cell dispatches it (Excel behavior, starting an
 * edit seeded with the typed char). Defining `keymap.typeToReplace` takes the action over
 * exclusively — `["F3"]` remaps the trigger (plain edit start, no char seed); `[]` disables it.
 */
export interface GridActions {
  moveUp: true;
  moveDown: true;
  moveLeft: true;
  moveRight: true;
  moveUpKeepSelection: true;
  moveDownKeepSelection: true;
  moveLeftKeepSelection: true;
  moveRightKeepSelection: true;
  scrollActiveIntoView: true;
  moveRowStart: true;
  moveRowEnd: true;
  jumpUp: true;
  jumpDown: true;
  jumpLeft: true;
  jumpRight: true;
  moveFirstCell: true;
  moveLastCell: true;
  pageUp: true;
  pageDown: true;
  extendUp: true;
  extendDown: true;
  extendLeft: true;
  extendRight: true;
  extendJumpUp: true;
  extendJumpDown: true;
  extendJumpLeft: true;
  extendJumpRight: true;
  extendFirstCell: true;
  extendLastCell: true;
  extendRowsToStart: true;
  extendRowsToEnd: true;
  extendRowsPageUp: true;
  extendRowsPageDown: true;
  selectRow: true;
  selectColumn: true;
  selectAll: true;
  toggleRow: true;
  toggleAllRows: true;
  openColumnMenu: true;
  openColumnFilter: true;
  addSort: true;
  edit: true;
  typeToReplace: true;
  cancel: true;
  clearContents: true;
  insertRowBelow: true;
  insertRowAbove: true;
  duplicateRow: true;
  deleteRows: true;
  moveRowsUp: true;
  moveRowsDown: true;
  moveColumnTowardStart: true;
  moveColumnTowardEnd: true;
  widenColumn: true;
  narrowColumn: true;
  openLink: true;
  openCellMenu: true;
  focusSearch: true;
  toggleGroupRow: true; expandGroupRow: true; collapseGroupRow: true;
  toggleDetail: true;
}

/** Every named keyboard action — the built-ins of {@link GridActions} plus any the consumer merged in. */
export type GridAction = keyof GridActions;

/** The dialog sections a custom command's `group` places it in (the same sections the keybindings dialog renders; i18n labels live in `labels.keybindings.categories`). */
export type CommandGroup = "navigation" | "selection" | "editing" | "clipboardFill" | "history" | "other";

/** The context a custom command's `run`/`when` receives, built fresh from the live store at dispatch time. */
export type GridCommandCtx<TData = unknown> = {
  /** The grid's imperative handle ({@link DataGridApi}) for the grid being dispatched on. */
  api: DataGridApi<TData>;
  /**
   * The active cell as a stable {@link CellRef}, or `null` when no cell is active. On an unloaded
   * lazy row it is a placeholder ref that `api` cannot resolve.
   */
  cell: CellRef | null;
  /** The view (display) row index of the active cell, or `null` when no cell is active. */
  viewRowIndex: number | null;
  /** The view (display) column index of the active cell, or `null` when no cell is active. */
  viewColumnIndex: number | null;
  /** The data row of the active cell, or `undefined` when none. */
  row: ReadonlyRow<TData> | undefined;
  /** The grid's effective `readOnly` flag. */
  readOnly: boolean;
};

/**
 * One consumer-defined keyboard command, bound through the `keymap` prop by name
 * (`commands: { saveAll: {...} }` + `keymap: { saveAll: ["mod+s"] }`). Method-style `run`/`when`
 * keep a consumer's `GridCommand<TData>` assignable to the store's row-agnostic field.
 */
export type GridCommand<TData = unknown> = {
  /** Runs the command when a bound key fires. */
  run(ctx: GridCommandCtx<TData>): void;
  /** Gate: return `false` and the command does not apply. Outside an edit, the key runs the built-in action of the same name; a key in the grid also reaches the next action bound to it. Without one, the grid calls no `preventDefault` and no `run`. */
  when?: BivariantMethod<(ctx: GridCommandCtx<TData>) => boolean> | undefined;
  /**
   * When the command dispatches: `"grid"` (default) while no edit session is open; `"editing"`
   * while an edit session is open; `"always"` in both cases. The grid keeps its built-in bindings.
   */
  scope?: "grid" | "editing" | "always" | undefined;
  /** Default keys of the command, in `keymap` syntax. An entry in the `keymap` prop for the command name replaces them. */
  keys?: readonly KeyBinding[] | undefined;
  /** Keybindings-dialog label; default: `labels.keybindings.actions[name]` or the humanized name. */
  label?: string | undefined;
  /** Keybindings-dialog section; default: `"other"`. */
  group?: CommandGroup | undefined;
};

/**
 * Key binding string: `mod` = Ctrl (win/linux) / Cmd (mac), `ctrl` = the LITERAL physical Ctrl key
 * on every platform (it bypasses `mod` resolution), plus `shift`, `alt`.
 * Format: "mod+shift+ArrowUp", key is `KeyboardEvent.key`. Multiple bindings per action allowed.
 * `KeyBinding` (keyboard/key-syntax.ts) types the syntax for autocomplete; arbitrary strings stay
 * assignable (exotic keys), and invalid bindings warn in development.
 * Keep `ctrl` where `DEFAULT_KEYMAP` uses it (`ctrl+ ` for selectColumn): `mod+ ` on macOS is
 * Cmd+Space, which the OS intercepts (Spotlight), so the binding would be dead there.
 */
export type Keymap = Partial<Record<GridAction | (string & {}), KeyBinding[]>>;

/**
 * Map of built-in cell-type keys to their value/options shapes. Consumers
 * register custom cell types by augmenting this interface via declaration
 * merging in their own module (the path is `@/components/data-grid/types`
 * for the default install layout — adjust if your components alias or
 * install target differs):
 * ```ts
 * declare module "@/components/data-grid/types" {
 *   interface GridCellTypes {
 *     currency: { value: number | null; options: { currency: string } };
 *   }
 * }
 * ```
 * This gives custom types the same `options`/value inference as built-ins
 * through `defineColumns` and `TypedColumnDef`. The installed `cell-types.ts`'s
 * `cellTypes` object checks its seven built-ins against a literal
 * `BuiltinCellTypeKey` union, decoupled from this interface, so augmenting it
 * with a new key never breaks that file's compile.
 */
export interface GridCellTypes {
  text: { value: string; options: Record<string, never> };
  number: {
    value: number | null;
    options: {
      /** The smallest value; a typed, pasted, or filled number below it is clamped to it. */
      min?: number | undefined;
      /** The largest value; a typed, pasted, or filled number above it is clamped to it. */
      max?: number | undefined;
      /** Step applied by ArrowUp/ArrowDown in the editor; default 1. With `decimals`, the step is at least `10 ** -decimals`. */
      step?: number | undefined;
      /** Fraction digits kept; the value rounds to them in the editor and on paste. */
      decimals?: number | undefined;
      /** Locale format of the shown value (currency, percent, compact); `toText`, copy, and export write the raw value. The grid reads one object once: pass a new object to change the format, never mutate it. */
      format?: Intl.NumberFormatOptions | undefined;
      /** Language of `format`; alone it implies `format: {}` (digits grouped by it). Pasted and imported text reads in its group and decimal symbols first; the editor reads the plain number first. Default: the grid `locale` where `format` is set, else `"en-US"`; an explicit default keeps SSR and client HTML identical. */
      locale?: string | undefined;
      /** The editor shows and reads the value in percent units: 0.25 edits as 25, and a typed 25 stores 0.25. `step` counts percentage points. Paste, fill, import, and copy keep the stored units. Use it with `format: { style: "percent" }`. Default `false`. */
      editAsPercent?: boolean | undefined;
    };
  };
  checkbox: { value: boolean; options: object };
  select: {
    value: string | null;
    options: {
      /**
       * The cell stores `value`; the grid shows `label`. Display, search, sort, filter text, and copy resolve a
       * stored value to its label here (a value with no choice shows as is). Resolve the label in your own code
       * with `choices.find((choice) => choice.value === value)?.label`. A string is a choice whose value and label are equal.
       * Lookups are cached per array: pass a new array to change the choices, never mutate it in place.
       */
      choices: readonly (
        | string
        | {
            value: string;
            label: string;
            /** Any CSS color, such as `var(--chart-1)`. The cell shows the choice as a tinted chip; the label stays text in `text-foreground`. */
            color?: string | undefined;
          }
      )[];
    };
  };
  date: {
    value: string | null;
    /** `locale` sets the language of `displayFormat` and the order of typed and pasted text (`03.11.2026` is 3 November in `de-DE`); alone in the column options it implies `displayFormat: { dateStyle: "medium" }`. Default: the grid `locale`, which changes the display only where `displayFormat` is set, else `"en-US"`; an explicit default keeps SSR and client HTML identical. */
    options: {
      /** The first day the cell accepts, as `yyyy-mm-dd`; `max`, the last one, has the same form. */
      min?: string | undefined;
      max?: string | undefined;
      /** The grid reads one object once: pass a new object to change the format, never mutate it. */
      displayFormat?: Intl.DateTimeFormatOptions | undefined;
      locale?: string | undefined;
      /** Shows the editor as a typed input with a calendar button; the calendar opens on the button. Defaults to `false`: the calendar shows at edit start. */
      calendarTrigger?: boolean | undefined;
    };
  };
  url: {
    value: string | null;
    options: {
      /** Maps the stored URL to the shown link text; `toText`, copy, and export stay the URL. */
      label?: ((value: string) => string) | undefined;
    };
  };
  longText: {
    value: string;
    options: {
      /** The editor textarea's `maxLength`; default 100,000. Editor, paste, fill, and import all enforce it. */
      maxLength?: number | undefined;
      /** Text the empty editor shows. */
      placeholder?: string | undefined;
    };
  };
}

/** Registered cell-type keys (built-in + consumer-augmented). */
export type CellTypeKey = keyof GridCellTypes;

/** Value type for a given cell-type key. */
export type CellValueOf<K extends CellTypeKey> = GridCellTypes[K]["value"];

/** Options type for a given cell-type key. */
export type CellOptionsOf<K extends CellTypeKey> = GridCellTypes[K]["options"];
