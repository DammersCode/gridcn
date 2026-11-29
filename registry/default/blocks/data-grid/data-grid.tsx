"use client";

import { useImperativeHandle, type ReactNode, type Ref } from "react";
import type { DataGridApi } from "./types";
import {
  DataGridProvider,
  createDataGridSelector,
  useDataGridAllColumns,
  useDataGridRow,
  useDataGridStoreApi,
  useDataGridVisibleColumns,
  type ColumnDefOf,
  type ExternalStoreProps,
  type OwnedStoreProps,
} from "./store";
import { apiHandleOf } from "./store/api";
import { DataGridRoot } from "./root";
import type { DataGridRootProps } from "./root-props";
import { DataGridHeader, type HeaderCellRenderer } from "./header";
import { DataGridBody } from "./body";

/** Public entry point — the only module consumers/docs should import from. */
export { DataGridRoot } from "./root";
export type { DataGridRootProps, EmptyStateReason, EmptyStateRenderer, LoadingStateReason, LoadingStateRenderer, ErrorStateContext, ErrorStateRenderer } from "./root-props";
export type { GridErrorCode, GridErrorEvent } from "./store/grid-error";
export type { DataGridDetailFeature, DataGridTreeFeature } from "./store/feature-slots";
export { DataGridHeader, type DataGridHeaderProps, type HeaderCellRenderCtx, type HeaderCellRenderer } from "./header";
export { DataGridBody, type DataGridBodyProps } from "./body";
/** The per-cell renderer — `data-grid-pinned-rows`'s `DataGridPinnedRow` reuses this in `pinned` mode for identical cell-type rendering/alignment as data rows. */
export { DataGridCell, type DataGridCellProps } from "./cell";
export {
  DataGridOverlays,
  type DataGridOverlaysProps,
  type OverlayPluginCtx,
  type PinTrackData,
  type RectSegment,
} from "./overlays";
export type { RowTrack } from "./virtualization/overlay-runs";
/** Primitives for custom cell-type editors: seed the input's focus with the caret at the end, and guard a one-shot commit against Enter-then-blur double-commits. `useCellEditor` bundles both plus the draft state and the Enter/Escape/blur bindings a text-input editor needs. */
export { useSeedFocus } from "./interaction/use-seed-focus";
export { useCommitGuard } from "./interaction/use-commit-guard";
export { useCellEditor, type CellEditorCodec } from "./interaction/use-cell-editor";
/** The `direction` prop's value space (add-ons' direction math lives in `./data-grid-sdk`). */
export type { GridDirection } from "./virtualization/direction";
/** The `plugins` prop's surface: one entry per add-on that reaches into the grid — overlay painter, row-band contribution, data-change observer, commands/keymap, and root mount. `DataGridReadState` is what `api.store` exposes. */
export type { DataGridPlugin, PluginRowBands, DataGridPluginCtx, DataGridReadState, DataGridStoreWrapper } from "./types";
export { type RowBandRenderCtx } from "./layout-context";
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
  type DetailRenderCtx,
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
export { serverSpecKey, type RowRange, type ServerSpec } from "./server-spec";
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

export { CompactSelection } from "./selection/compact-selection";
export { viewIndex, viewIndexes } from "./types";
export { getCellValue } from "./columns/column-helpers";
export { defineColumns } from "./data-grid-shared";
export type { KeysMatching, TypedColumnDef, TypedTextColumnDef, AnyTypedColumn, AccessorLike, InferredValue } from "./columns/column-helpers";
/** A column's sort-direction arrow + multi-sort priority number — string headers get it automatically while the column is sorted and not `sortable: false`; embed it inside a custom (ReactNode) header when you want it there. */
export { DataGridSortIndicator, type DataGridSortIndicatorProps } from "./columns/sort-indicator";

export { DEFAULT_KEYMAP } from "./keyboard";

/** A `SelectionState` with nothing selected: the initial value for a controlled `selection` prop. */
export { EMPTY_SELECTION_STATE } from "./store/selection-state";

export { applyChange, invertChange } from "./interaction/history";

export {
  DEFAULT_LABELS,
  type DataGridLabels,
  type DeepPartialLabels,
  type DataGridToolbarLabels,
  type DataGridContextMenuLabels,
  type DataGridKeybindingsLabels,
  type DataGridMarkerLabels,
  type DataGridGridLabels,
  type DataGridIOLabels,
  type DataGridPaginationLabels,
  type DataGridStatusBarLabels,
  type DataGridViewsLabels,
  type DataGridSortLabels,
  type DataGridFindReplaceLabels,
  type DataGridFilterOperatorLabels,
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
  CellRenderProps,
  CellEditorProps,
  CellType,
  CellTypeValueInput,
  CellTypeFilter,
  ColumnFilter,
  FilterValueInputProps,
  ColumnDef,
  SortSpec,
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
  GetRowClassName,
  GetCellClassName,
  CellClassNameCtx,
  OnCellClick,
  OnCellDoubleClick,
  OnCellContextMenu,
  CellClickCtx,
  GridEditEndEvent,
  GridBulkValidationError,
  GridValidationErrorEvent,
} from "./types";
export { createFilterMatcher, type SearchMatch } from "./sort-filter";
export { isFilterGroup } from "./data-grid-shared";
export type { PivotSpec } from "./group-types";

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
  const api = apiHandleOf<TData>(useDataGridStoreApi());
  useImperativeHandle(ref, () => api, [api]);
  return api;
}

/**
 * Types every row-reading hook once for a row type: `export const { useDataGridRow, useDataGridApi } = createDataGridHooks<Order>();`.
 * The returned hooks are the plain hooks with `TData` fixed, so a component reads `Order` rows without a type argument at each call.
 */
export function createDataGridHooks<TData>() {
  return {
    useDataGridApi: useDataGridApi as (ref?: Ref<DataGridApi<TData>>) => DataGridApi<TData>,
    useDataGridRow: useDataGridRow as (viewRowIndex: number) => TData | undefined,
    useDataGridVisibleColumns: useDataGridVisibleColumns as () => readonly ColumnDefOf<TData>[],
    useDataGridAllColumns: useDataGridAllColumns as () => readonly ColumnDefOf<TData>[],
    useDataGridSelector: createDataGridSelector<TData>(),
  };
}

/**
 * Convenience wrapper: provider + scroll root + header + body. Compose the
 * parts directly (`DataGridProvider`/`DataGridRoot`/`DataGridHeader`/`DataGridBody`)
 * for custom layouts (toolbar, overlays, context menu).
 */
export function DataGrid<TData>(props: DataGridProps<TData>): ReactNode {
  // The root keeps exactly DATA_GRID_ROOT_PROP_KEYS; the rest (the sync props plus `store`) goes to the provider.
  const {
    className,
    "aria-label": ariaLabel,
    "aria-labelledby": ariaLabelledBy,
    rowHeight,
    markerWidth,
    density,
    headerHeight,
    columnOverscan,
    direction,
    emptyState,
    loading,
    loadingState,
    error,
    onRetry,
    errorState,
    renderHeaderCell,
    renderHeaderMenu,
    renderHeaderFilter,
    renderMarker,
    renderMarkerHeader,
    getRowClassName,
    getCellClassName,
    children,
    toolbar,
    ...rest
  } = props;
  return (
    <DataGridProvider {...rest}>
      {toolbar}
      <DataGridRoot
        className={className}
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        rowHeight={rowHeight}
        markerWidth={markerWidth}
        density={density}
        headerHeight={headerHeight}
        columnOverscan={columnOverscan}
        direction={direction}
        emptyState={emptyState}
        error={error}
        onRetry={onRetry}
        errorState={errorState}
        loading={loading}
        loadingState={loadingState}
        renderHeaderMenu={renderHeaderMenu}
        renderHeaderFilter={renderHeaderFilter}
        renderMarker={renderMarker}
        renderMarkerHeader={renderMarkerHeader}
        getRowClassName={getRowClassName}
        getCellClassName={getCellClassName}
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