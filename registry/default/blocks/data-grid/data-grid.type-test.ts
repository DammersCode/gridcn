/**
 * Compile-time-only assertions for the public barrel's surface: GridCellTypes consumer
 * augmentation, controlled-props shapes (sort/filter/search), DeepPartialLabels,
 * useDataGridVisibleColumns/useDataGridAllColumns consumer callability, and a spot-check that the
 * barrel exports no accidental `any`. No runtime assertions live here; the tsc gate typechecks this
 * file (named so vitest's *.test.ts glob does not pick it up, matching
 * columns/column-helpers.type-test.ts). `ViewRangePresenceHighlight`'s own type-test lives in the
 * `data-grid-presence` add-on with the rest of presence.
 */
import type { StoreApi } from "zustand/vanilla";
import type { HeaderFilterRenderer } from "./layout-context";
import type {
  DataGrid,
  DataGridProviderProps,
  DataGridRootProps,
  defineColumns,
  ColumnDef,
  AnyCellType,
  AnyColumnDef,
  CellMouseCtx,
  CellType,
  CellPatch,
  CellRef,
  DataChange,
  DataGridActions,
  DataGridApi,
  DataGridProps,
  useDataGridActions,
  DataGridSyncProps,
  GlobalShortcutsConfig,
  RowPatch,
  UpdateCellsOptions,
  UpdateCellsReorder,
  UpdateCellsVerdict,
  DataGridLabels,
  DeepPartialLabels,
  FilterGroup,
  FilterNode,
  FilterSpec,
  GetRowClassName,
  GridActions,
  GridCellTypes,
  GridCommand,
  GridCommandCtx,
  HeaderMenuRenderer,
  MarkerCellRenderer,
  MarkerHeaderRenderer,
  SelectionState,
  SortSpec,
  ColumnLayout,
  useDataGridCellTypes,
} from "./data-grid";
import { useDataGridSelector } from "./store";
import { createDataGridSelector, useDataGridVisibleColumns, useDataGridAllColumns } from "./data-grid";
import type { DATA_GRID_ROOT_PROP_KEYS } from "./root-props";
import type { DataGridStoreState } from "./store";

/** Compile-only check: `Actual` must be identical to `Expected` (both directions assignable). */
type Equal<Expected, Actual> = (<T>() => T extends Expected ? 1 : 2) extends <T>() => T extends Actual ? 1 : 2
  ? true
  : false;
function assertEqual<Expected, Actual>(_check: Equal<Expected, Actual>): void {}

/** True only if `T` is exactly `any` (the classic `unknown`-vs-`any` distinguishing trick: only `any` is assignable both ways through a conditional whose branches otherwise differ). */
type IsAny<T> = 0 extends 1 & T ? true : false;

type Row = { id: string; name: string; age: number };

// --- GridCellTypes consumer augmentation --------------------------------------
// TypedColumnDef<TData, K> resolves through GridCellTypes[K] for any key type, so an augmented
// consumer key narrows like a built-in.

type FakeAugmentedKey = "currency";
type FakeAugmentedTypes = GridCellTypes & { currency: { value: number | null; options: { currency: string } } };
type CurrencyColumn<TData> = Omit<ColumnDef<TData, FakeAugmentedTypes[FakeAugmentedKey]["value"]>, "type" | "options"> & {
  type: FakeAugmentedKey;
  options?: FakeAugmentedTypes[FakeAugmentedKey]["options"];
};
declare const currencyColumn: CurrencyColumn<Row & { price: number | null }>;
assertEqual<number | null, typeof currencyColumn.options extends { currency: string } | undefined ? number | null : never>(true);
assertEqual<"currency", typeof currencyColumn.type>(true);

// --- controlled-props shapes: sort/filter/search ----------
// Each prop is optional (uncontrolled by omission) and keeps its paired onXChange.

const sortState: SortSpec[] = [{ columnId: "name", direction: "asc" }];
const filterState: FilterSpec[] = [{ filterId: "f1", columnId: "age", operator: "gt", value: "10" }];
const filterTree: FilterNode[] = [{ columnId: "age", operator: "gt", value: "10" }, { join: "or", filters: [{ columnId: "name", operator: "equals", value: "a" }] }];
const group: FilterGroup = { join: "and", filters: [] };
void group;

declare const controlledProps: DataGridProps<Row>;
type ControlledSlice = Pick<
  DataGridProps<Row>,
  "sortState" | "onSortStateChange" | "filterState" | "onFilterStateChange" | "searchText" | "onSearchTextChange"
>;
const controlledSlice: ControlledSlice = controlledProps;
void controlledSlice;
void sortState;
void filterState;
void filterTree;

// each controlled prop must be independently optional (uncontrolled-by-omission contract) —
// an empty object satisfies the whole slice.
const allOmitted: ControlledSlice = {};
void allOmitted;

// @ts-expect-error - sortState is SortSpec[], not a bare string
const badSortState: Pick<DataGridProps<Row>, "sortState"> = { sortState: "asc" };
void badSortState;

const badJoin: FilterGroup = {
  // @ts-expect-error - join is "and" | "or", not an arbitrary string
  join: "xor",
  filters: [],
};
void badJoin;

// --- controlled selection and column layout, in stable CellRef terms ---------------------
// `selection` wins over `defaultSelection`, the active cell is not part of SelectionState,
// and each provided `columnLayout` part replaces that part only.

const cellRef: CellRef = { rowId: "1", columnId: "name" };
const selectionValue: SelectionState = {
  anchor: cellRef,
  range: { start: cellRef, end: { rowId: "3", columnId: "age" } },
  rangeStack: [],
  rowIds: [],
  columnIds: [],
};
const controlledSelection: Pick<DataGridProps<Row>, "selection" | "defaultSelection" | "onSelectionChange"> = {
  selection: selectionValue,
  defaultSelection: selectionValue,
  onSelectionChange: (next: SelectionState) => {
    const rowIds: readonly string[] = next.rowIds;
    const anchor: CellRef | null = next.anchor;
    void rowIds;
    void anchor;
  },
};
void controlledSelection;

// every part of a layout is independently optional; a width-only control leaves the rest uncontrolled
const partialLayout: Pick<DataGridProps<Row>, "columnLayout" | "defaultColumnLayout" | "onColumnLayoutChange"> = {
  columnLayout: { widths: { name: 220 } },
  defaultColumnLayout: { order: ["age", "name", "id"] },
  onColumnLayoutChange: (layout: ColumnLayout) => {
    const order: string[] = layout.order;
    void order;
  },
};
void partialLayout;

// @ts-expect-error - a clear arrives as an empty onSelectionChange, not onSelectionCleared
const clearedProp: DataGridSyncProps<Row> = { onSelectionCleared: () => {} };
void clearedProp;

// the api handle reads the public selection value; a single cell stays actions.selectCell
declare const gridApi: DataGridApi<Row>;
assertEqual<() => SelectionState, typeof gridApi.getSelection>(true);
assertEqual<(next: SelectionState | null) => void, typeof gridApi.actions.setSelection>(true);

declare const wActions: DataGridActions;
assertEqual<(next: SelectionState | null) => void, typeof wActions.setSelection>(true);
assertEqual<(parts: Partial<ColumnLayout>) => void, typeof wActions.setColumnLayout>(true);
assertEqual<() => void, typeof wActions.resetColumnLayout>(true);

// --- the generic write action ----------------------------------------------------------
// commitChange takes a DataChange: one call is one write, one onDataChange emit and one undo entry.

const commitBefore: Row = { id: "1", name: "Before", age: 30 };
const commitAfter: Row = { id: "1", name: "After", age: 31 };
const commitUpdate: DataChange<Row> = {
  source: "app",
  label: "batch save",
  ops: [{ type: "update", rowId: "1", row: commitAfter, prev: commitBefore, cells: [{ columnId: "name", value: "After", prev: "Before" }] }],
};
const commitMove: DataChange<Row> = { source: "row-operation", ops: [{ type: "move", rowId: "1", row: commitBefore, from: 0, to: 1 }] };
wActions.commitChange(commitUpdate);
wActions.commitChange(commitMove);
assertEqual<(change: DataChange<unknown>) => void, typeof wActions.commitChange>(true);

// --- DataGrid wrapper prop surface: one home per prop ------------------------------------------
// DataGridProps is built as (ExternalStoreProps | OwnedStoreProps) & DataGridRootProps & { ref }, so
// a prop cannot exist on one home and be forgotten on the wrapper. These guards pin the split itself.

assertEqual<"until-click" | "until-cleared" | "across-filters" | undefined, DataGridSyncProps<Row>["checkedRowsLifetime"]>(true);
assertEqual<boolean | undefined, DataGridSyncProps<Row>["announceResults"]>(true);
assertEqual<((payload: { rowIds: readonly string[]; hiddenCount: number; signal: AbortSignal }, ctx: { signal: AbortSignal }) => boolean | void | Promise<boolean | void>) | undefined, DataGridSyncProps<Row>["onBeforeDeleteRows"]>(true);

// Disjoint: a sync prop that also exists on the root would be ambiguous about which home reads it.
assertEqual<never, Extract<keyof DataGridSyncProps<Row>, keyof DataGridRootProps<Row>>>(true);

// Exhaustive: a new root prop missing from DATA_GRID_ROOT_PROP_KEYS would leak to the provider
// instead of the root (the wrapper forwards the list to the root and spreads the rest).
assertEqual<never, Exclude<keyof DataGridRootProps<Row>, (typeof DATA_GRID_ROOT_PROP_KEYS)[number]>>(true);

// @ts-expect-error - `readOnly` is a sync prop (the store's home), not a root prop
const rootReadOnly: DataGridRootProps<Row> = { readOnly: true };
void rootReadOnly;

declare const externalStore: StoreApi<DataGridStoreState>;
// @ts-expect-error - a sync prop next to `store` is a type error (the union types it as never)
const externalWithSync: DataGridProviderProps<Row> = { store: externalStore, readOnly: true, children: null };
void externalWithSync;

// --- filterOperators: a custom operator id takes a string, the built-in keys stay plain strings ---

const customOperatorLabel: DeepPartialLabels<DataGridLabels> = { filterOperators: { inRegion: "in der Region" } };
void customOperatorLabel;
// @ts-expect-error - a custom operator label is a string
const numericOperatorLabel: DeepPartialLabels<DataGridLabels> = { filterOperators: { inRegion: 1 } };
void numericOperatorLabel;
assertEqual<string, DataGridLabels["filterOperators"]["gt"]>(true);

// --- DeepPartialLabels: nested plain objects become deep-partial; arrays/functions stay whole ---

type SampleLabels = {
  toolbar: { searchPlaceholder: string; joinAnd: string };
  filterOperators: { contains: string };
  pagination: { pageSizeOptions: readonly number[] };
  formatCount: (n: number) => string;
};

const partialNested: DeepPartialLabels<SampleLabels> = { toolbar: { searchPlaceholder: "Search…" } };
void partialNested;

// a function-typed leaf must be replaced wholesale (its own params), never partially
const partialFn: DeepPartialLabels<SampleLabels> = { formatCount: (n) => `${n}` };
void partialFn;

// @ts-expect-error - toolbar.joinAnd is a required string within the partial object, but 42 is not a string
const badNestedLeaf: DeepPartialLabels<SampleLabels> = { toolbar: { joinAnd: 42 } };
void badNestedLeaf;

// arrays stay whole (readonly number[]), not element-wise partial
const partialArrayLeaf: DeepPartialLabels<SampleLabels> = { pagination: { pageSizeOptions: [10, 25] } };
void partialArrayLeaf;

// --- useDataGridVisibleColumns/useDataGridAllColumns: the default row type is callable `unknown` ---

declare const anyRow: unknown;
declare const anyValue: unknown;

// (a) zero-arg call: every function field is callable with an unknown row/value, no cast.
function useUntypedColumnUI() {
  const visible = useDataGridVisibleColumns();
  const all = useDataGridAllColumns();
  assertEqual<readonly AnyColumnDef[], typeof visible>(true);
  assertEqual<readonly AnyColumnDef[], typeof all>(true);

  const column = visible[0]!;
  const value = column.accessorFn?.(anyRow);
  const nextRow = column.setValue?.(anyRow, anyValue);
  const readOnly = typeof column.readOnly === "function" ? column.readOnly(anyRow) : column.readOnly;
  void value;
  void nextRow;
  void readOnly;
  void all;
}
void useUntypedColumnUI;

// (b) typed call: Row-typed accessorFn/setValue, a wrong row type fails; only validate erases to `any`.
declare const typedRow: Row;
declare const wrongShapeRow: { totallyDifferentShape: true };

function useTypedColumnUI() {
  const visible = useDataGridVisibleColumns<Row>();
  assertEqual<readonly ColumnDef<Row, unknown, any>[], typeof visible>(true); // eslint-disable-line @typescript-eslint/no-explicit-any

  const column = visible[0]!;
  const value = column.accessorFn?.(typedRow);
  void value;

  // @ts-expect-error - accessorFn expects a Row, not this unrelated shape
  column.accessorFn?.(wrongShapeRow);
}
void useTypedColumnUI;

// --- barrel surface: no accidental `any` on the exports this file already touches ----------
// A narrow, representative sample (not exhaustive) — each of these is a common integration
// point where a broken generic or a missed type export tends to silently degrade to `any`.

assertEqual<false, IsAny<ColumnDef<Row, unknown>>>(true);
assertEqual<false, IsAny<DataGridProps<Row>>>(true);
assertEqual<false, IsAny<SortSpec>>(true);
assertEqual<false, IsAny<FilterSpec>>(true);
assertEqual<false, IsAny<GridCellTypes>>(true);
assertEqual<false, IsAny<typeof DataGrid<Row>>>(true);
assertEqual<false, IsAny<ReturnType<typeof defineColumns<Row>>>>(true);
assertEqual<false, IsAny<ReturnType<typeof useDataGridVisibleColumns>>>(true);
assertEqual<false, IsAny<ReturnType<typeof useDataGridAllColumns<Row>>>>(true);

// --- cellTypes registry erasure contract ------------------------------------------
// The registry prop is untyped on purpose (spreads compile cast-free); `| null` removes a built-in.
assertEqual<CellType<any, any, any>, AnyCellType>(true); // eslint-disable-line @typescript-eslint/no-explicit-any
assertEqual<Record<string, AnyCellType | null> | undefined, DataGridProps<Row>["cellTypes"]>(true);
assertEqual<Record<string, CellType>, ReturnType<typeof useDataGridCellTypes>>(true);

// --- GlobalShortcutsConfig: flags ---------------------------------------------------
// The undo/redo/fill flags come from add-on augmentations, which apply to this whole tsc program.
assertEqual<boolean | undefined, GlobalShortcutsConfig["selectAll"]>(true);
assertEqual<boolean | undefined, GlobalShortcutsConfig["deleteRows"]>(true);

// --- StandardSchemaV1: vendored-type conformance + validate union ----------------------------
// The vendored copy stays assignable to and from the official type (devDependency for this check only).

import type { StandardSchemaV1 as OfficialStandardSchemaV1 } from "@standard-schema/spec";
import type { StandardSchemaV1 } from "./types";
import type { GRID_ATTR } from "./data-grid-sdk";
import { viewIndex, viewIndexes, type ViewCellRef, type ViewCoord } from "./types";

function assertVendoredMatchesOfficial<Input, Output>(
  _vendoredToOfficial: (v: StandardSchemaV1<Input, Output>) => OfficialStandardSchemaV1<Input, Output>,
  _officialToVendored: (v: OfficialStandardSchemaV1<Input, Output>) => StandardSchemaV1<Input, Output>,
): void {}
assertVendoredMatchesOfficial(
  (v) => v,
  (v) => v,
);

// --- validate: union detection + InferInput/InferOutput ---------------------------------------

/** Minimal mock StandardSchemaV1 for a `TValue` — no library import anywhere in repo code (per spec). */
function mockSchema<TValue>(check: (value: unknown) => boolean, message: string): StandardSchemaV1<TValue, TValue> {
  return {
    "~standard": {
      version: 1,
      vendor: "mock",
      validate: (value: unknown) => (check(value) ? { value: value as TValue } : { issues: [{ message }] }),
    },
  };
}

// InferInput/InferOutput resolve through the schema's own `~standard.types` (structural — a real
// schema library populates `types` for inference even though it's `undefined` at runtime).
type MockNumberSchema = StandardSchemaV1<number, number>;
assertEqual<number, StandardSchemaV1.InferInput<MockNumberSchema>>(true);
assertEqual<number, StandardSchemaV1.InferOutput<MockNumberSchema>>(true);

// A column's validate accepts a schema whose InferInput matches TValue.
declare const _numberColumn: ColumnDef<Row, number>;
type NumberColumnValidate = typeof _numberColumn.validate;
declare const acceptableSchema: MockNumberSchema;
const withSchemaValidate: NumberColumnValidate = acceptableSchema;
void withSchemaValidate;

// @ts-expect-error - a string-input schema doesn't match this column's number TValue
const badSchemaValidate: NumberColumnValidate = mockSchema<string>(() => true, "n/a");
void badSchemaValidate;

// The committed value is the schema output, so a transform to another type does not compile.
declare const transformingSchema: StandardSchemaV1<number, string>;
// @ts-expect-error - a number-to-string transform would store a string in a number column
const transformingValidate: NumberColumnValidate = transformingSchema;
void transformingValidate;

// The function form is untouched (still assignable, still bivariant per column-helpers.type-test.ts).
const withFnValidate: NumberColumnValidate = (value) => (value !== null && value < 0 ? "must be >= 0" : null);
void withFnValidate;

// --- DataGridRoot<TData>: typed callbacks in split composition -------------------------------
// DataGridRoot has no `data` prop to infer TData from, so the consumer annotates the generic.

// (a) default (omitted generic): every callback prop's row/value stays `unknown`.
assertEqual<GetRowClassName<unknown> | undefined, DataGridRootProps["getRowClassName"]>(true);

// (b) explicit TData: all four callback props narrow together from the one annotation.
type TypedRootProps = DataGridRootProps<Row>;
assertEqual<GetRowClassName<Row> | undefined, TypedRootProps["getRowClassName"]>(true);

// (c) renderMarker carries the row, so it narrows with TData; the marker header has no row and stays non-generic.
assertEqual<MarkerCellRenderer | undefined, DataGridRootProps["renderMarker"]>(true);
assertEqual<MarkerHeaderRenderer | undefined, DataGridRootProps["renderMarkerHeader"]>(true);
assertEqual<MarkerCellRenderer<Row> | undefined, TypedRootProps["renderMarker"]>(true);
assertEqual<MarkerHeaderRenderer | undefined, TypedRootProps["renderMarkerHeader"]>(true);
assertEqual<MarkerCellRenderer<Row> | undefined, DataGridProps<Row>["renderMarker"]>(true);
assertEqual<Readonly<Row> | undefined, Parameters<MarkerCellRenderer<Row>>[0]["row"]>(true);
assertEqual<MarkerHeaderRenderer | undefined, DataGridProps<Row>["renderMarkerHeader"]>(true);
assertEqual<HeaderMenuRenderer | undefined, DataGridRootProps["renderHeaderMenu"]>(true);
assertEqual<HeaderMenuRenderer | undefined, DataGridProps<Row>["renderHeaderMenu"]>(true);
assertEqual<HeaderFilterRenderer | undefined, DataGridRootProps["renderHeaderFilter"]>(true);
assertEqual<HeaderFilterRenderer | undefined, DataGridProps<Row>["renderHeaderFilter"]>(true);

const onCellClick: DataGridSyncProps<Row>["onCellClick"] = (ctx: CellMouseCtx<Row>) => {
  const name: string = ctx.row.name; // Row, no cast
  void name;
};
void onCellClick;

const onCellClickWrongShape: DataGridSyncProps<Row>["onCellClick"] = (ctx: CellMouseCtx<Row>) => {
  // @ts-expect-error - Row has no `totallyDifferentShape` field
  void ctx.row.totallyDifferentShape;
};
void onCellClickWrongShape;

const onCellContextMenuEvent: DataGridSyncProps<Row>["onCellContextMenu"] = (ctx) => ctx.event satisfies MouseEvent;
void onCellContextMenuEvent;

// @ts-expect-error the event is `ctx.event`; a second parameter is refused
const onCellDoubleClickTwoArgs: DataGridSyncProps<Row>["onCellDoubleClick"] = (_ctx: CellMouseCtx<Row>, _event: MouseEvent) => {};
void onCellDoubleClickTwoArgs;

// --- updateCells: patch shape + options -------------------------------------------------------
// The patch is row-id-based by construction: `rowId` is the only row address, so a coordinate cannot be
// passed by mistake, and the value stays `unknown` (a stream carries any cell type's value).
assertEqual<string, CellPatch["rowId"]>(true);
assertEqual<string, CellPatch["columnId"]>(true);
assertEqual<unknown, CellPatch["value"]>(true);

const patch: CellPatch = { rowId: "r1", columnId: "price", value: 12.5 };
void patch;

// @ts-expect-error - a view/data index is not a row address
const indexKeyedPatch: CellPatch = { rowIndex: 0, columnId: "price", value: 1 };
void indexKeyedPatch;

assertEqual<"defer" | "immediate" | "frame" | "never", UpdateCellsReorder>(true);
assertEqual<UpdateCellsReorder | undefined, UpdateCellsOptions["reorder"]>(true);
assertEqual<boolean | undefined, UpdateCellsOptions["skipValidation"]>(true);

// `source` is the shared DataChange union, so a streaming batch can be tagged as a user edit to
// make it undoable — and `"stream"` is a member of that union, not a separate opt-in type.
const streamSource: UpdateCellsOptions["source"] = "stream";
void streamSource;
const editSource: UpdateCellsOptions["source"] = "edit";
void editSource;
// @ts-expect-error - not a DataChange source
const badSource: UpdateCellsOptions["source"] = "ticker";
void badSource;

// updateRows takes partial rows; `changes` is column-id keyed, matching CellPatch's columnId.
const rowPatch: RowPatch = { rowId: "r1", changes: { price: 12.5, volume: 900 } };
void rowPatch;

// The actions surface: both take a readonly patch list and an optional options object, and return
// the per-patch verdict (applied / skipped with reason / pending for a held async batch).
declare const _actions: DataGridActions;
assertEqual<(patches: readonly CellPatch[], options: UpdateCellsOptions) => UpdateCellsVerdict, typeof _actions.updateCells>(true);
assertEqual<(updates: readonly RowPatch[], options: UpdateCellsOptions) => UpdateCellsVerdict, typeof _actions.updateRows>(true);
assertEqual<(updates: readonly RowPatch[], options?: Omit<UpdateCellsOptions, "source" | "reorder">) => UpdateCellsVerdict, typeof _actions.editRows>(true);
assertEqual<() => void, typeof _actions.reconcileView>(true);

// The public actions hook carries no internal `_` actions.
declare const publicActions: ReturnType<typeof useDataGridActions>;
// @ts-expect-error `_registerReadOnly` is internal and absent from the public actions
void publicActions._registerReadOnly;

// TValue typing flows through the usual ColumnDef conventions: a consumer builds patches from a
// typed column's own id, while the patch value stays erased at the store boundary (one runtime
// engine serves every row type — the same erasure AnyColumnDef documents).
declare const ageColumn: ColumnDef<Row, number>;
const patchFromTypedColumn: CellPatch = { rowId: "r1", columnId: ageColumn.id, value: 42 };
void patchFromTypedColumn;

// --- GRID_ATTR: SET-site literals stay in sync with the barrel constant ---
// Tailwind `data-[foo]:` variants need static strings, so the JSX keeps literals pinned here.

assertEqual<"data-pinned", typeof GRID_ATTR.pinned>(true);
assertEqual<"data-grid-pinned-row", typeof GRID_ATTR.pinnedRow>(true);
assertEqual<"data-active", typeof GRID_ATTR.active>(true);
assertEqual<"data-editing", typeof GRID_ATTR.editing>(true);
assertEqual<"data-search-match", typeof GRID_ATTR.searchMatch>(true);
assertEqual<"data-grid-row-index", typeof GRID_ATTR.rowIndex>(true);
assertEqual<"data-resizing", typeof GRID_ATTR.resizing>(true);
assertEqual<"data-row-selected", typeof GRID_ATTR.selected>(true);
assertEqual<"data-grid-rows-canvas", typeof GRID_ATTR.rowsCanvas>(true);
assertEqual<"data-grid-header-layer", typeof GRID_ATTR.headerLayer>(true);
assertEqual<"data-grid-drop-indicator", typeof GRID_ATTR.dropIndicator>(true);
assertEqual<"data-grid-header-menu-trigger", typeof GRID_ATTR.headerMenuTrigger>(true);
assertEqual<"data-grid-header-filter-slot", typeof GRID_ATTR.headerFilterSlot>(true);
assertEqual<"data-grid-header-filter-trigger", typeof GRID_ATTR.headerFilterTrigger>(true);
assertEqual<"data-grid-header-filter-popup", typeof GRID_ATTR.headerFilterPopup>(true);
assertEqual<"data-filtered", typeof GRID_ATTR.filtered>(true);
assertEqual<"data-grid-resize-handle", typeof GRID_ATTR.resizeHandle>(true);
assertEqual<"data-grid-sort-indicator", typeof GRID_ATTR.sortIndicator>(true);
assertEqual<"data-grid-marker-cell", typeof GRID_ATTR.markerCell>(true);
assertEqual<"data-grid-marker-number", typeof GRID_ATTR.markerNumber>(true);
assertEqual<"data-grid-marker-header", typeof GRID_ATTR.markerHeader>(true);
assertEqual<"data-grid-loading-skeleton", typeof GRID_ATTR.loadingSkeleton>(true);
assertEqual<"data-grid-loading-bar", typeof GRID_ATTR.loadingBar>(true);
assertEqual<"data-grid-empty-state", typeof GRID_ATTR.emptyState>(true);
assertEqual<"data-grid-pin-shadow", typeof GRID_ATTR.pinShadow>(true);
assertEqual<"data-grid-cell-editor", typeof GRID_ATTR.cellEditor>(true);
assertEqual<"data-grid-selection-overlay", typeof GRID_ATTR.selectionOverlay>(true);
assertEqual<"data-grid-active-cell-overlay", typeof GRID_ATTR.activeCellOverlay>(true);
assertEqual<"data-scrolled-start", typeof GRID_ATTR.scrolledStart>(true);
assertEqual<"data-scrolled-end", typeof GRID_ATTR.scrolledEnd>(true);
assertEqual<"data-scrolled-top", typeof GRID_ATTR.scrolledTop>(true);
assertEqual<"data-scrolled-bottom", typeof GRID_ATTR.scrolledBottom>(true);

// --- Custom commands (GridActions consumer augmentation) -----------------------
// A real `declare module` merge would break the exhaustive Record<GridAction, true> in this one tsc
// program, so the merged-in key is asserted structurally.
type FakeAugmentedGridActions = GridActions & { saveAll: true };
type FakeGridAction = keyof FakeAugmentedGridActions;
assertEqual<true, "saveAll" extends FakeGridAction ? true : false>(true);
assertEqual<true, "moveUp" extends FakeGridAction ? true : false>(true);

const customKeymap: Partial<Record<FakeGridAction, string[]>> = { saveAll: ["mod+s"], moveUp: ["ArrowUp"] };
function saveAllRun(ctx: GridCommandCtx<Row>): void {
  void ctx.api;
  void ctx.cell;
  assertEqual<number | null, typeof ctx.viewRowIndex>(true);
  assertEqual<Readonly<Row> | undefined, typeof ctx.row>(true);
  assertEqual<boolean, typeof ctx.readOnly>(true);
}
const saveAllCommand: GridCommand<Row> = {
  run: saveAllRun,
  when: (ctx) => ctx.cell !== null,
  label: "Save all",
  group: "editing",
  scope: "always",
};
// @ts-expect-error - scope is one of "grid" | "editing" | "always"
const badCommandScope: GridCommand<Row> = { run: saveAllRun, scope: "both" };
void badCommandScope;
const keyedCommand: GridCommand<Row> = { run: saveAllRun, keys: ["mod+alt+s"] };
void keyedCommand;
const commandProps: Pick<DataGridProps<Row>, "commands" | "keymap"> = {
  commands: { saveAll: saveAllCommand },
  keymap: customKeymap,
};
void commandProps;

// @ts-expect-error - group is a CommandGroup member, not an arbitrary string
const badCommandGroup: GridCommand<Row> = { run: saveAllRun, group: "nope" };
void badCommandGroup;

// --- createDataGridSelector: TData fixed at factory time, TResult inferred ---------------------
// One type argument at the factory; the call site infers the result type.

const useRowSelector = createDataGridSelector<Row>();

function useTypedGridSelector() {
  const data = useRowSelector((s) => s.data);
  assertEqual<readonly Readonly<Row>[], typeof data>(true);

  const names = useRowSelector((s) => s.data.map((r) => r.name));
  assertEqual<string[], typeof names>(true);

  const len = useRowSelector((s) => s.data.length);
  assertEqual<number, typeof len>(true);

  void names;
  void len;
  return data;
}
void useTypedGridSelector;

function useDirectGridSelector() {
  const names = useDataGridSelector<Row, string[]>((s) => s.data.map((r) => r.name));
  assertEqual<string[], typeof names>(true);
  return names;
}
void useDirectGridSelector;

export {};

// --- Async gates: each widened prop accepts the sync and the promise form ----------------------
assertEqual<((row: Readonly<Row>, rowId: string, ctx: { signal: AbortSignal }) => Record<string, string> | null | Promise<Record<string, string> | null>) | undefined, DataGridSyncProps<Row>["validateRow"]>(true);
assertEqual<((payload: { cells: string[][]; target: ViewCoord; columnIds: readonly string[]; rowIds: readonly string[]; signal: AbortSignal }, ctx: { signal: AbortSignal }) => string[][] | false | Promise<string[][] | false>) | undefined, DataGridSyncProps<Row>["processPaste"]>(true);
assertEqual<((cell: ViewCellRef, ctx: { signal: AbortSignal }) => boolean | void | Promise<boolean | void>) | undefined, DataGridSyncProps<Row>["onBeforeEditStart"]>(true);
assertEqual<((index: number, ctx: { signal: AbortSignal } & { anchorRowId: string | null; position: "above" | "below"; parentId: string | null; source: "insert" | "paste" | "spare" | "fill" }) => Row | Promise<Row>) | undefined, DataGridSyncProps<Row>["createRow"]>(true);
assertEqual<((row: Readonly<Row>, index: number, ctx: { signal: AbortSignal } & { parentId?: string | null | undefined }) => Row | Promise<Row>) | undefined, DataGridSyncProps<Row>["duplicateRow"]>(true);
const asyncGateProps: DataGridSyncProps<Row> = {
  columns: [],
  processPaste: async ({ cells }) => cells,
  processCellFromClipboard: async (text) => text,
  validateRow: async () => null,
  onBeforeEditStart: async () => false,
  createRow: async () => ({ id: "n", name: "" }) as Row,
  duplicateRow: async (row) => row,
};
void asyncGateProps;

publicActions.deleteRowsAt([4]);
publicActions.duplicateRowsAt([4]);
publicActions.setRowCheckedAt(4, true);
publicActions.setRowCheckedAt(viewIndex(4), true);
// @ts-expect-error - deleteRows takes stable row ids, not view indexes
publicActions.deleteRows([4]);
publicActions.deleteRowsAt(viewIndexes([4]));
export const gateTimeoutPerGate: DataGridProviderProps<{ id: string }>["gateTimeoutMs"] = { onBeforeDeleteRows: 5000 };
// @ts-expect-error - the import gate has no timeout
export const gateTimeoutImport: DataGridProviderProps<{ id: string }>["gateTimeoutMs"] = { import: 5000 };

export const asyncPasteParser: DataGridProviderProps<{ id: string }>["processCellFromClipboard"] = async (text) => text.trim();
export const syncPasteParser: DataGridProviderProps<{ id: string }>["processCellFromClipboard"] = (text) => (text === "" ? null : Number(text));

// updateCells and updateRows need a source.
// @ts-expect-error - options.source is required
_actions.updateCells([]);
// @ts-expect-error - options.source is required
_actions.updateRows([], {});
_actions.updateCells([], { source: "stream" });

// editAsPercent and a choice color are typed options.
export const percentOptions: GridCellTypes["number"]["options"] = { editAsPercent: true };
// @ts-expect-error - editAsPercent is a boolean
export const percentOptionsText: GridCellTypes["number"]["options"] = { editAsPercent: "yes" };
export const colorChoice: GridCellTypes["select"]["options"] = { choices: [{ value: "a", label: "A", color: "var(--chart-1)" }] };
// @ts-expect-error - a choice color is CSS color text
export const colorChoiceNumber: GridCellTypes["select"]["options"] = { choices: [{ value: "a", label: "A", color: 1 }] };
import { createFilterMatcher } from "./data-grid";
// @ts-expect-error - errorScope is internal to the grid view
export const scopedMatcher = createFilterMatcher({ columnId: "a", operator: "equals", value: "x" }, { errorScope: {} });
import { parseWithHook } from "./data-grid-sdk";
// @ts-expect-error - the 4th argument is { scope, aborted? }, not a warn function
export const parsedWithWarnOnce = parseWithHook("processCellFromText", () => 1, undefined, (_key: string, _message: () => string) => {});
export const parsedWithScope = parseWithHook("processCellFromText", () => 1, undefined, { scope: {}, aborted: () => false });
import type { GateRun } from "./data-grid-sdk";
export function gateRunIsReadOnly(run: GateRun) {
  // @ts-expect-error - only the gate tracker aborts a run
  run.aborted = true;
  // @ts-expect-error - a watch goes to gates.hold(run, watch)
  run.watch = () => true;
}

// --- checkSubtree: the third selection mode and the select-all cap reason ----------------------
import type { DataGridSelectedRows as SelectedRowsValue } from "./data-grid";
import type { SelectAllMatchingResult as SelectAllMatching } from "./store/types";
assertEqual<"ids" | "allMatching" | "tree", SelectedRowsValue["mode"]>(true);
assertEqual<{ all: boolean; checkedIds: readonly string[]; uncheckedIds: readonly string[]; exactIds: readonly string[]; mixedIds: readonly string[]; count: number | null }, Omit<Extract<SelectedRowsValue, { mode: "tree" }>, "mode" | "spec">>(true);
assertEqual<"disabled" | "needs-across-filters" | "needs-total-row-count" | "server-held" | "too-many-checks", Extract<SelectAllMatching, { ok: false }>["reason"]>(true);

// --- buildGroupView takes the open test that expandedTest returns ------------------------------
import { buildGroupView, COLLAPSED, expandedTest, type OpenTest } from "./data-grid-sdk";
export function groupViewOf(input: Parameters<typeof buildGroupView>[0]) {
  const isOpen: OpenTest = expandedTest(COLLAPSED);
  assertEqual<boolean, ReturnType<OpenTest>>(true);
  // @ts-expect-error - the open test comes from expandedTest(expanded), not ExpandedState
  buildGroupView(input, COLLAPSED);
  // @ts-expect-error - the test takes the 1-based level of the row
  isOpen("__group:a");
  return buildGroupView(input, isOpen);
}

import type { DataGridActions as PivotActions, PivotSpec } from "./data-grid";

export function pivotOffPins(actions: PivotActions, spec: PivotSpec | undefined): void {
  actions.setPivot({ columnIds: [] });
  // @ts-expect-error -- a possibly undefined spec matches neither overload; turn the pivot off with { columnIds: [] }
  actions.setPivot(spec);
}

const actionColumn: ColumnDef<Row, unknown> = { id: "actions", header: "Actions", accessorFn: () => "", selectable: false };
void actionColumn;
// @ts-expect-error - selectable is one flag per column, not a per-cell predicate
const badSelectable: ColumnDef<Row, unknown> = { id: "x", accessorKey: "name", selectable: () => false };
void badSelectable;
