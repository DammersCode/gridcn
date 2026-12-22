"use client";

import { useImperativeHandle, type ReactNode, type Ref } from "react";
import type { DataGridApi, ReadonlyRow } from "./types";
import {
  DataGridProvider,
  createDataGridSelector,
  useDataGridActions,
  useDataGridAllColumns,
  useDataGridRow,
  useDataGridRawStore,
  useDataGridVisibleColumns,
  type ColumnDefOf,
  type DataGridActions,
  type DataGridProviderProps,
  type ExternalStoreProps,
  type OwnedStoreProps,
  type RowIdProps,
} from "./store";
import { apiHandleOf } from "./store/api";
import { DataGridRoot } from "./root";
import { DATA_GRID_ROOT_PROP_KEYS, type DataGridRootProps } from "./root-props";
import { DataGridHeader, type HeaderCellRenderer } from "./header";
import { DataGridBody } from "./body";

/** Public entry point — the only module consumers/docs import from. */
export { DataGridRoot } from "./root";
export type { DataGridRootProps, EmptyStateReason, EmptyStateRenderer, HeaderEndRenderer, LoadingStateReason, LoadingStateRenderer, ErrorStateContext, ErrorStateRenderer } from "./root-props";
export type { GridErrorCode, GridErrorEvent } from "./store/grid-error";
export type { DataGridDetailFeature, DataGridTreeFeature } from "./store/feature-slots";
export { DataGridHeader, type DataGridHeaderProps, type HeaderCellRenderCtx, type HeaderCellRenderer } from "./header";
export { DataGridBody, type DataGridBodyProps } from "./body";
/** The per-cell renderer — `data-grid-pinned-rows`'s `DataGridPinnedRow` reuses this in `pinned` mode for identical cell-type rendering/alignment as data rows. */
export { DataGridCell, type DataGridCellProps } from "./cell";
export type { TreeCellMeta } from "./rows/tree-cell-meta";
export type { DetailCellMeta } from "./rows/detail-cell-meta";
export type { CellClassNameReader } from "./rows/use-class-name-revision";
export {
  DataGridOverlays,
  type DataGridOverlaysProps,
  type OverlayPluginCtx,
  type PinTrackData,
  type RectSegment,
} from "./overlays";
export type { RowTrack } from "./virtualization/overlay-runs";
/** Primitives for custom cell-type editors: seed the input's focus with the caret at the end, and guard a one-shot commit against Enter-then-blur double-commits. `useCellEditor` bundles both plus the draft state and the Enter/Escape/blur bindings a text-input editor needs. `CELL_INPUT_CLASS` styles an input like the built-in editors, `useRejectDraft` shows a refused draft, and `useCellTextInsets` places a popover editor over the cell text. */
export { useSeedFocus } from "./interaction/use-seed-focus";
export { useCommitGuard } from "./interaction/use-commit-guard";
export { useCellEditor, useRejectDraft, useCellTextInsets, CELL_INPUT_CLASS, type CellEditorCodec, type CellTextInsets } from "./interaction/use-cell-editor";
/** The `direction` prop's value space (add-ons' direction math lives in `./data-grid-sdk`). */
export type { GridDirection } from "./virtualization/direction";
/** The `plugins` prop's surface: one entry per add-on that reaches into the grid — overlay painter, row-band contribution, data-change observer, commands/keymap, and root mount. `DataGridReadState` is what `api.store` exposes. */
export type { DataGridPlugin, PluginRowBands, DataGridPluginCtx, DataGridReadState, DataGridStoreWrapper } from "./types";
export type { DataGridKeyDownCtx, DataGridKeyProps, OnCellKeyDown } from "./store/key-props";
export type { DataGridFeatureProps } from "./store/feature-props";
export type { DataGridScrollProps } from "./store/scroll-props";
export type { ApplyCellUpdatesOptions, DeleteRowsOptions, MoveRowsTarget, SelectAllMatchingResult } from "./store/action-types";
export type { ExtendDirection } from "./selection/extend-selection";
export type { SelectLineOptions } from "./selection/select-line-options";
export type { ColRange } from "./selection/selected-col-ranges-for-row";
export type { GroupLabelRenderer } from "./layout-context";
export type { PluginCellMenuCtx, PluginCellMenuItems, PluginMenuItem } from "./plugin-menu-types";
export type {
  StandardSchemaV1FailureResult,
  StandardSchemaV1Issue,
  StandardSchemaV1PathSegment,
  StandardSchemaV1Props,
  StandardSchemaV1Result,
  StandardSchemaV1SuccessResult,
  StandardSchemaV1Types,
} from "./standard-schema";
export { type RowBandRenderCtx, type GridColumnLayout, type RenderedColumn } from "./layout-context";
/** The custom row-marker render slots (`DataGridRootProps.renderMarker`/`renderMarkerHeader`) and their ctx types. */
export { type HeaderFilterRenderer, type HeaderMenuRenderer, type MarkerCellRenderCtx, type MarkerHeaderRenderCtx, type MarkerCellRenderer, type MarkerHeaderRenderer } from "./layout-context";

export {
  cellErrorKey,
  DataGridProvider,
  useDataGridStoreProps,
  useDataGridActions,
  useDataGridScrollToCell,
  useDataGridScrollToCellAt,
  useDataGridReadOnly,
  useDataGridKeymap,
  useDataGridLabels,
  useDataGridLiveAnnouncement,
  useDataGridActiveCell,
  useDataGridActiveColumn,
  useDataGridCellTypes,
  useDataGridSelection,
  useDataGridGetSelectionValues,
  useDataGridEditing,
  useDataGridCellErrors,
  useDataGridViewIndex,
  useDataGridViewStale,
  useDataGridVisibleColumns,
  useDataGridAllColumns,
  useDataGridIsColumnHidden,
  useDataGridColumnWidth,
  useDataGridColumnWidths,
  useDataGridSortState,
  useDataGridFilterState,
  useDataGridSearchText,
  useDataGridRow,
  useDataGridRowId,
  useDataGridRowIds,
  useDataGridRowIdToViewRow,
  useDataGridCellEditingError,
  useDataGridCellState,
  type DataGridCellState,
  useDataGridRowCellState,
  type DataGridRowCellState,
  useDataGridHiddenCheckedCount,
  useDataGridSelectedRows,
  useDataGridRowSaveStatus,
  useDataGridPendingSaveCount,
  useDataGridGatePending,
  type DataGridSyncProps,
  type RowIdProps,
  type DataGridColumnActions,
  type ColumnActionRecord,
  type ColumnInsertAt,
  type DataGridSelectedRows,
  type RowSaveStatus,
  type GateContext,
  type GateName,
  type SaveAck,
  type SaveContext,
  type RowActionResult,
  type RowActionSkipReason,
  type ColumnOrderResult,
  type ColumnOrderSkipReason,
  type SaveConflictContext,
  type SaveRejectedContext,
  type SaveResolution,
  type SaveRejection,
  type SelectionChangeDetails,
  type SelectionChangePhase,
  type SelectionPointer,
  type RowActionName,
  type LiveAnnouncement,
  type LiveAnnouncementKind,
  type DetailRenderCtx,
  type RowHeightCtx,
  type SelectLineActionOptions,
  type CellPatch,
  type RowPatch,
  type UpdateCellsOptions,
  type UpdateCellsReorder,
  type UpdateCellsSkip,
  type UpdateCellsVerdict,
  type CellErrorTarget,
  type CellErrorEntry,
  type DataGridStoreStateOf,
  type DataGridActions,
  type DataGridStore,
  type DataGridProviderProps,
  type ExternalStoreProps,
  type OwnedStoreProps,
  type GateAbortReason,
  type AnyColumnDef,
  createDataGridSelector,
} from "./store";
export type { AnyCellType, ColumnDefOf, ClipboardProcessCtx, ClipboardCopyCtx, ClipboardPasteCtx } from "./store";

export { useDataGridClipboard, type UseDataGridClipboardOptions, type UseDataGridClipboardResult, type PasteFromClipboardResult } from "./clipboard/use-data-grid-clipboard";
export { sanitizeFormulaCell } from "./clipboard/serialize-cells";
export { DataGridGlobalShortcuts, type DataGridGlobalShortcutsProps } from "./keyboard/use-data-grid-global-shortcuts";
export {
  type GlobalShortcutAction,
  type GlobalShortcutsConfig,
  type DataGridGlobalShortcutActions,
} from "./keyboard/global-shortcuts";
export { isMacPlatform, formatShortcut, useShortcutLabel } from "./keyboard";
export { serverSpecKey, type RowRange, type ServerAggregate, type ServerSpec } from "./server-spec";
export { isPlaceholderRowId } from "./store/compute";

export {
  cellTypes,
  defineCellType,
  textCellType,
  numberCellType,
  checkboxCellType,
  selectCellType,
  dateCellType,
  urlCellType,
  longTextCellType,
  safeHref,
} from "./cell-types/cell-types";
export { displayText } from "./cell-types/display-text";
export { columnLabelText } from "./columns/column-format-helpers";
export { rejectText } from "./cell-types/safe-from-text";
export { unique, type CellValidateContext, type UniqueOptions } from "./validation/validate-context";
export { CellSpan } from "./cell-types/cell-span";

export { CompactSelection, type CompactSelectionSlice } from "./selection/compact-selection";
export { viewIndex, viewIndexes } from "./types";
export { getCellValue } from "./columns/column-helpers";
export { defineColumns } from "./data-grid-shared";
export type { KeysMatching, TypedColumnDef, TypedTextColumnDef, AnyTypedColumn, AccessorLike, InferredValue, RejectExcessColumnKeys, ExtraCellTypes, ExtraTypedColumnDef } from "./columns/column-helpers";
export type { KeyPart, ModifierPrefix, LetterKey, NumberKey, FunctionKey, NavigationKey, EditingKey, PunctuationKey } from "./keyboard/key-syntax";
/** A column's sort-direction arrow + multi-sort priority number — string headers get it automatically while the column is sorted and not `sortable: false`; embed it inside a custom (ReactNode) header when you want it there. */
export { DataGridSortIndicator, type DataGridSortIndicatorProps } from "./columns/sort-indicator";

export { DEFAULT_KEYMAP } from "./keyboard";

/** A `SelectionState` with nothing selected: the initial value for a controlled `selection` prop. */
export { EMPTY_SELECTION_STATE } from "./store/selection-state";

export { applyChange, invertChange } from "./interaction/history";
export { groupChangeByRow, saveByRow, type RowChange, type SaveByRowOptions } from "./store/write-ack";

export {
  DEFAULT_LABELS,
  type DataGridLabels,
  type DeepPartialLabels,
  type DataGridToolbarLabels,
  type DataGridContextMenuLabels,
  type DataGridKeybindingsLabels,
  type DataGridMarkerLabels,
  type DataGridColumnActionsLabels,
  type DataGridSpareRowLabels,
  type DataGridHeaderEndLabels,
  type DataGridGridLabels,
  type DataGridGroupingLabels,
  type DataGridDetailLabels,
  type DataGridPivotLabels,
  type DataGridIOLabels,
  type DataGridPaginationLabels,
  type DataGridStatusBarLabels,
  type DataGridViewsLabels,
  type DataGridSortLabels,
  type DataGridFindReplaceLabels,
  type DataGridFilterOperatorLabels,
  type DataGridLookupLabels,
  type DataGridMultiSelectLabels,
  type DataGridDateTimeLabels,
} from "./labels";


export type {
  CellRef,
  CellRange,
  SelectionState,
  DataGridApi,
  ViewCellRef,
  ViewCoord,
  ViewIndex,
  GridRect,
  GridSelection,
  CompactSelectionLike,
  DataOp,
  DataChange,
  ReadonlyRow,
  CellRenderProps,
  CellEditorProps,
  CellType,
  CellTypeValueInput,
  CellTypeFilter,
  ColumnFilter,
  FilterValueInputProps,
  ColumnDef,
  SortSpec,
  SearchMode,
  SearchOptions,
  BuiltInFilterOperator,
  CustomFilterOperator,
  FilterOperator,
  FilterOperatorInput,
  FilterSpec,
  FilterGroup,
  FilterNode,
  FilterValue,
  FetchFilterValues,
  FetchFilterValuesContext,
  FilterJoinOperator,
  CheckedRowsLifetime,
  GridActions,
  GridAction,
  CommandGroup,
  GridCommand,
  GridCommandCtx,
  KeyBinding,
  Keymap,
  GridCellTypes,
  CellTypeKey,
  CellValueOf,
  CellOptionsOf,
  RowMarkersContent,
  RowMarkersMode,
  SelectionConfig,
  DensityMode,
  HeaderClickBehavior,
  AutosizeOptions,
  ColumnGroupDef,
  ColumnLayout,
  ColumnPin,
  StandardSchemaV1,
  AccessorKeyOf,
  BivariantMethod,
  GetRowClassName,
  GetCellClassName,
  CellClassNameCtx,
  RowClassNameCtx,
  CellCtx,
  CellMouseCtx,
  CellMouseHandler,
  GridEditEndEvent,
  GridEditCancelReason,
  GridBulkValidationError,
  GridValidationErrorEvent,
} from "./types";
export { createFilterMatcher, createFilterTreeMatcher, type FilterMatcherOptions, type FilterTreeMatcherOptions, type SearchMatch } from "./sort-filter";
export { isFilterGroup } from "./data-grid-shared";
export type { AggregateReducer, ExpandedRuleCtx, ExpandedState, GroupActionResult, GroupKey, GroupLabelCtx, GroupPathSegment, PivotColumnDescriptor, PivotSpec, ServerGroupLayout, ServerGroupSlot, ServerPivotLayout, ServerTreeLayout } from "./group-types";

/** Props for {@link DataGrid}: the sync props (the store's home) plus the root's render/layout props; each prop belongs to exactly one of the two surfaces. */
export type DataGridProps<TData> = (ExternalStoreProps | OwnedStoreProps<TData>) &
  DataGridRootProps<TData> & {
    /**
     * Imperative handle (React 19 ref-as-prop): assigned with this grid's {@link DataGridApi} once
     * mounted; stable for the grid's lifetime. Manual composition gets the same handle from
     * `DataGridProvider`'s `ref` or from {@link useDataGridApi}.
     */
    ref?: Ref<DataGridApi<TData>> | undefined;
    /** Per-column header cell slot of the default header — see {@link HeaderCellRenderer}. With `children`, pass it to `DataGridHeader` instead. */
    renderHeaderCell?: HeaderCellRenderer | undefined;
    /** Rendered inside the provider, above the grid: a toolbar, a search field, or a status bar that reads the grid's store. */
    toolbar?: ReactNode | undefined;
  };

/**
 * The imperative API of one grid — see {@link DataGridApi}. Call it anywhere under the grid's
 * `DataGridProvider`, a toolbar sibling of `DataGridRoot` included. `scrollTo` and `focus` no-op
 * until a `DataGridRoot` mounts. Pass a `ref` to hand the handle out; the returned object is
 * stable for the grid's lifetime, safe to close over.
 */
export function useDataGridApi<TData = unknown>(ref?: Ref<DataGridApi<TData>>): DataGridApi<TData> {
  const api = apiHandleOf<TData>(useDataGridRawStore());
  useImperativeHandle(ref, () => api, [api]);
  return api;
}

/**
 * Types every hook that reads or takes rows once for a row type: `export const { useDataGridRow, useDataGridApi } = createDataGridHooks<Order>();`.
 * The returned hooks are the plain hooks with `TData` fixed, so a component reads `Order` rows and passes them to the actions without a type argument at each call.
 */
export function createDataGridHooks<TData>() {
  return {
    useDataGridApi: useDataGridApi as (ref?: Ref<DataGridApi<TData>>) => DataGridApi<TData>, // fixes TData on the plain hooks, which are generic over the erased row type
    useDataGridActions: useDataGridActions as () => DataGridActions<TData>, // same TData fix
    useDataGridRow: useDataGridRow as (viewRowIndex: number) => ReadonlyRow<TData> | undefined, // same TData fix
    useDataGridVisibleColumns: useDataGridVisibleColumns as () => readonly ColumnDefOf<TData>[], // same TData fix
    useDataGridAllColumns: useDataGridAllColumns as () => readonly ColumnDefOf<TData>[], // same TData fix
    useDataGridSelector: createDataGridSelector<TData>(),
  };
}

const ROOT_PROP_KEYS: ReadonlySet<string> = new Set(DATA_GRID_ROOT_PROP_KEYS);

/**
 * Convenience wrapper: provider + scroll root + header + body. Compose the
 * parts directly (`DataGridProvider`/`DataGridRoot`/`DataGridHeader`/`DataGridBody`)
 * for custom layouts (toolbar, overlays, context menu).
 */
export function DataGrid<TData>(props: DataGridProps<TData> & (ExternalStoreProps | RowIdProps<TData>)): ReactNode {
  const { renderHeaderCell, toolbar, children, ...rest } = props;
  const rootProps: Record<string, unknown> = {};
  const providerProps: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(rest)) (ROOT_PROP_KEYS.has(key) ? rootProps : providerProps)[key] = value;
  return (
    <DataGridProvider
      // the loop above split the props by key, so this record holds the provider's props; the signature checked the row ids
      {...(providerProps as DataGridProviderProps<never>)}
    >
      {toolbar}
      <DataGridRoot
        // and this record the root's props
        {...rootProps}
      >
        {children ?? (
          <>
            <DataGridHeader renderHeaderCell={renderHeaderCell} />
            <DataGridBody />
          </>
        )}
      </DataGridRoot>
    </DataGridProvider>
  );
}