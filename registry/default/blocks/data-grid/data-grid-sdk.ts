/**
 * Public API for add-on and plugin authors, the same surface the first-party add-ons build on.
 * Every export is covered by the version policy; app code imports from `./data-grid`. Add-on
 * imports of this file are rewritten to the registry alias by scripts/fix-registry-imports.mjs at registry build.
 */

import { use, useCallback, useEffect, useLayoutEffect, useState } from "react";
import { useStore } from "zustand";
import { createStore, type StoreApi } from "zustand/vanilla";
import { shallow } from "zustand/vanilla/shallow";
import { useDataGridInternalActions, useDataGridRawStore } from "./store";
import { gridStoreWrapper, setServerReshapeHandler } from "./store/api";
import { nextAnnouncement } from "./store/announcements";
import type { GateTracker } from "./store/gate-signal";
import { DataGridStoreContext } from "./store/store-context";
import { gateTrackerOf } from "./store/internal-actions";
import { pluginCellMenuItems } from "./store/plugins";
import type { PluginCellMenuCtx, PluginMenuItem } from "./plugin-menu-types";
import type { CellErrorEntry, LiveAnnouncementKind } from "./store/types";

export { setServerReshapeHandler };
export { registerServerWiring, type SaveFn, type ServerWiring } from "./store/server-wiring";
import type { DataChange, DataGridStoreWrapper } from "./types";

export type { DataGridReadState, DataGridStoreWrapper, Resolved } from "./types";
export type { CheckDecision, CheckRule, TreeCheckState, TreeChecks } from "./store/checked-rows";
export type { PivotTextState, PivotView } from "./store/pivot-view";
export type { RowGeometry } from "./virtualization/row-geometry";
export { scrollContentBy } from "./virtualization/use-scroll-snapshot";
export { emitAddonError, emitGridError, type ErrorSink, type GridErrorInput } from "./store/grid-error";
export { callIsolated, reportCallbackError, reportCallbackErrorOnce, type Isolated } from "./store/write-ack";
export { sourceRefusal, type WriteRefusalReason } from "./store/write-refusal";

export {
  applyInlineScrollDelta,
  directionSign,
  inlineAutoScrollStep,
  inlineDelta,
  inlineStartX,
  isInlineStartHalf,
  normalizeScrollLeft,
  visualArrowKey,
  type GridDirection,
} from "./virtualization/direction";

export { rowOperationTargets, type RowOperationTargets, type TargetSource } from "./store/row-operation-targets";
export type { PluginDataChangeObserver, ResolvedBandSegment, ResolvedPluginMount, ResolvedPluginOverlay, ResolvedPlugins } from "./store/resolved-plugins";
export { GRID_LAYER, cellLayer, type GridLayer } from "./layers";
export { hasAnyPin } from "./overlays";
export { OverlayRect, type OverlayRectProps } from "./overlay-rect";

export { safeSetPointerCapture } from "./interaction/safe-set-pointer-capture";
export { pointerToCoord, type GridInteractionHandlers, type InteractionLayout } from "./interaction/use-grid-interaction";
export type { ScrollCellOptions } from "./interaction/pointer-geometry";
export { useDataGridContainer } from "./interaction/use-data-grid-container";
export { isOwnEvent } from "./interaction/event-ownership";
export { isFocusFree, isPressOutsideGrid, usePressedControl } from "./interaction/focus-is-free";

export {
  useDataGridRootContext,
  type DataGridRootContextValue,
  type GridColumnLayout,
  type RenderedColumn,
} from "./layout-context";

export {
  runValidateSync,
  runValidatePending,
  isStandardSchema,
  formatIssues,
  type CellValidate,
  type ValidateResult,
} from "./validation/validate-cell";
export {
  runValidateBatch,
  resolveBulkWrites,
  VALIDATE_CONCURRENCY,
  type ValidateBatchItem,
  type BulkCandidate,
  type BulkWrite,
  type BulkResolution,
} from "./validation/validate-batch";
export {
  COMPARISON_FILTER_OPERATORS,
  SET_FILTER_OPERATORS,
  TEXT_FILTER_OPERATORS,
  filterOperatorInput,
  operatorsForColumnType,
  resolveColumnValidate,
  resolveCustomFilterOperators,
  resolveFilterOperators,
  resolveFilterValueInput,
} from "./cell-types/capabilities";
export { displayText, exportText } from "./cell-types/display-text";
export { textAccessorFor as rowAccessorFor } from "./store/compute";
export { sortCollator, withSortLocale } from "./sort-filter/sort-collator";
export { followSearchHit, type SearchHit } from "./sort-filter/find-search-matches";
export { isBuiltInOperator } from "./sort-filter/matches-filter";
export { filterSpecKey } from "./store/sync-helpers";
export { makeFilterPredicate } from "./sort-filter/incremental-view-index";
export { setFilterListBound, setFilterValuesOf, type SetFilterValuesInput } from "./sort-filter/set-filter-values";
export type { CellAccessor } from "./sort-filter/build-view-index";
export type { SortKeyCache, SortKeyReader, SortKeys } from "./sort-filter/keyed-sort";
export { MAX_FILTER_GROUP_DEPTH, MAX_SPEC_SEARCH_LENGTH, MAX_SPEC_SORTS, countFilterSpecs, forEachFilterSpec, groupChildren, hasActiveFilters, hasBlankOperand, isFilterGroup, pruneFilterSpecs } from "./sort-filter/filter-tree";
export { compareSelect, resolveSelectChoices, type Choice } from "./cell-types/select";
export { ChoiceChip, CHOICE_CHIP_ROW_CLASS, CHOICE_CHIP_OVERFLOW_CLASS } from "./cell-types/choice-chip";
export { toSafeText } from "./cell-types/safe-text";
export { safeFromText, UNPARSEABLE_MESSAGE, isRejectedText, isUnparseable, rejectText, UnparseableTextError, parseWithHook, settleHookFailure, type ParsedCellText } from "./cell-types/safe-from-text";
export {
  useBulkGeneration,
  snapshotBulkBatch,
  candidateRowIds,
  isBulkBatchCurrent,
  type BulkGeneration,
  type BulkBatchSnapshot,
} from "./validation/bulk-generation";

export { combineRects, getSelectedViewRows, selectionContainsCell, selectionRects } from "./selection";
export { computeVisibleColumns, holeRowId, isColumnReadOnly, rowIdAtViewRow, viewRowsMoved, visibleColumnsMoved, fullViewOf, effectivePage, pageStartOf } from "./store/compute";
export { matchingRowTotal } from "./store/matching-total";
export { pageOfFullRow, pageUnitsOf } from "./store/view-paging";
export { viewShapeOf, type ViewShape, type ViewShapeState } from "./store/view-shape";
export { measureColumnAutosizeWidth } from "./columns/measure-column-text";
export { groupPathOf, columnStepMove, type ColumnGroupModel, type GroupNode as ColumnGroupNode, type HeaderSegment } from "./columns/column-groups";
export { createWarnOnce, isDev, warnDevOnce } from "./is-dev";
export { isThenable } from "./store/async-gate";
export { keepsCheckedRows } from "./store/hidden-checked-rows";
export { isComposingKey } from "./interaction/is-composing-key";
export { createTextMatcher, searchWords } from "./sort-filter";
export { stripDiacritics } from "./sort-filter/strip-diacritics";
export {
  useDataGridColumnFeatureFlags,
  useDataGridColumnGroupModel,
  useDataGridCommands,
  useDataGridSelectionPointer,
  useDataGridInstanceId,
  useDataGridInputDebounce,
  useDataGridMarkGatePending,
  useDataGridIsColumnFiltered,
  useDataGridSearchCapped,
  useDataGridSearchMatches,
  useDataGridSelector,
  useDataGridSelectionConfig,
  type DataGridStoreState,
} from "./store";

/**
 * The grid's read-only store view for add-ons: `getState`/`getInitialState`/`subscribe`, no
 * `setState` (writes go through the actions). One wrapper identity per store; use it with
 * zustand's `useStore` for per-field subscriptions.
 */
export function useDataGridStoreApi(): DataGridStoreWrapper {
  return gridStoreWrapper(useDataGridRawStore());
}

/** The enclosing grid's read-only store view, or `null` outside a `DataGridProvider`. */
export function useOptionalDataGridStoreApi(): DataGridStoreWrapper | null {
  const store = use(DataGridStoreContext);
  return store && gridStoreWrapper(store);
}

/** Registers `focus` as what the `focusSearch` action runs while the caller is mounted; without one the action leaves its key to the browser. */
export function useDataGridFocusSearchRegistration(focus: () => void): void {
  const internalActions = useDataGridInternalActions();
  useEffect(() => {
    return internalActions._registerFocusSearch(focus);
  }, [internalActions, focus]);
}

/** The column actions of the header menu: each is `undefined` while its `columnActions` callback is not set. */
export function useDataGridColumnActionItems(): {
  insert: ((anchorColumnId: string | null, side: "left" | "right") => void) | undefined;
  startRename: ((columnId: string) => void) | undefined;
  remove: ((columnIds: readonly string[]) => void) | undefined;
} {
  const internalActions = useDataGridInternalActions();
  const store = useDataGridRawStore();
  const canInsert = useStore(store, (s) => s.columnActions?.insert !== undefined);
  const canRename = useStore(store, (s) => s.columnActions?.rename !== undefined);
  const canRemove = useStore(store, (s) => s.columnActions?.remove !== undefined);
  return {
    insert: canInsert ? internalActions._insertColumn : undefined,
    startRename: canRename ? (columnId) => internalActions._setRenamingColumn(columnId) : undefined,
    remove: canRemove ? internalActions._removeColumns : undefined,
  };
}

/** Whether a search box registered with {@link useDataGridFocusSearchRegistration} is mounted, so the `focusSearch` action does something. */
export function useDataGridHasSearch(): boolean {
  return useStore(useDataGridRawStore(), (s) => s.focusSearchImpl !== null);
}

/** Returns a stable function that sets many generated column widths in one write and returns the widths whose columns are not held; `resetOthers` drops the other generated widths. */
export function useDataGridPivotWidthsWriter(): (widths: Readonly<Record<string, number>>, options?: { resetOthers?: boolean | undefined }) => Map<string, number> {
  return useDataGridInternalActions()._setPivotWidths;
}

/** Returns a stable `commitChange` that also merges `flags` into `cellErrors` in the same write; flags of rows the change did not leave in the data drop. */
export function useDataGridFlaggedCommit(): (change: DataChange<unknown>, flags: readonly CellErrorEntry[]) => void {
  return useDataGridInternalActions()._commitChange;
}

/** Returns a stable function that collects the plugins' cell menu items for a cell, in plugin order; a throwing plugin adds none. */
export function useDataGridPluginCellMenuItems(): (ctx: PluginCellMenuCtx) => PluginMenuItem[] {
  const store = useDataGridRawStore();
  return useCallback((ctx) => pluginCellMenuItems(store.getState().plugins, ctx), [store]);
}

export { matchKeymap, type KeymapEvent } from "./keyboard";
export { withPayloadSignal, type GateAbortReason, type GateRun, type GateTracker, type GateWatch } from "./store/gate-signal";

/** The grid's gate tracker: an add-on that runs a consumer hook of its own holds a {@link GateRun} on it, so `gateTimeoutMs`, `onGateAborted`, and `useDataGridGatePending` cover that hook. */
export function useDataGridGateTracker(): GateTracker {
  return useDataGridInternalActions()._gates();
}

/** The enclosing grid's gate tracker, or `null` outside a `DataGridProvider`; for a gate of an add-on that also works without a grid. */
export function useOptionalDataGridGateTracker(): GateTracker | null {
  const store = use(DataGridStoreContext);
  return (store && gateTrackerOf(store)) ?? null;
}

/** Returns a stable function that sets the grid's live-region announcement; `partial` marks a count over loaded rows only. The detail kinds need a row label, so only the grid sends them. */
export function useDataGridAnnounce(): (kind: Exclude<LiveAnnouncementKind, "detailOpened" | "detailClosed" | "columnMoved" | "columnResized" | "rowMoveSkipped">, count: number, partial?: boolean) => void {
  const store = useDataGridRawStore();
  return useCallback(
    (kind, count, partial) => store.setState((s) => ({ liveAnnouncement: nextAnnouncement(s.liveAnnouncement, kind, count, partial) })),
    [store],
  );
}
const objectIds = new WeakMap<object, number>();
let nextObjectId = 0;

/** A number that names `value` for its lifetime; for a key built from object identity. */
export function objectIdOf(value: object): number {
  let id = objectIds.get(value);
  if (id === undefined) objectIds.set(value, (id = nextObjectId++));
  return id;
}

class KeyedHolder<T> {
  private key: string | null = null;
  private value: T;
  constructor(value: T) {
    this.value = value;
  }
  hold(key: string, value: T): T {
    if (key !== this.key) [this.key, this.value] = [key, value];
    return this.value;
  }
}

/** Returns the value of the last render with an equal `key`, so a new value with an equal key keeps the identity of the first. */
export function useStableByKey<T>(key: string, value: T): T {
  // held outside state, so a new value on every render cannot start a render loop
  const [holder] = useState(() => new KeyedHolder(value));
  return holder.hold(key, value);
}

/** The latest options of a plugin hook, as a read-only store for zustand's `useStore`. */
export type PluginOptionsStore<T> = Pick<StoreApi<T>, "getState" | "getInitialState" | "subscribe">;

/**
 * Holds the latest `options` of a hook that returns a stable plugin: seeded on the first render and
 * updated in a layout effect, so the plugin reads a callback with `getState()` when it runs, and a
 * component of the plugin subscribes to a rendered option with `useStore(store, selector)`.
 */
export function usePluginOptions<T extends object>(options: T): PluginOptionsStore<T> {
  const [store] = useState(() => createStore<T>()(() => options));
  // hosts pass a fresh object each render, so an equal one must not notify every listener
  useLayoutEffect(() => {
    if (!shallow(store.getState(), options)) store.setState(options, true);
  });
  return store;
}

/** Whether the source can pivot: `true` on a client grid, `false` while the server layout says `pivotable: false`. */
export function useDataGridSourcePivots(): boolean {
  return useStore(useDataGridRawStore(), (s) => s.groupMode !== "server" || s.serverGroupLayout?.pivotable !== false);
}
export { setCellValue } from "./columns/column-helpers";
export { columnLabelText } from "./columns/column-format-helpers";
export { DropLine, dropEdgeAt, type DropEdge, type DropLineProps } from "./drop-line";
export { COLUMN_WIDTH_STEP, shownColumnWidth } from "./columns/column-step";
export { validateContextsFor } from "./validation/validate-context";
export { applyChangeWith, createHistory, type ApplyChangeOptions, type History, type HistoryOptions } from "./interaction/history";
export { buildRollback, rebaseOntoCurrent, type OrphanReverts, type RollbackSource } from "./interaction/rollback";
export { BLANK_COLUMN_WIDTH } from "./store/blank-columns";
export { addBlankColumnsOf, applyCellUpdatesInPlace, blankColumnsOf, blankRowsOf, createSpareRowsOf, dataIndexesOf, replayColumnAction, spareRowOf, takenRowIdsOf } from "./store/api";
export type { ColumnReplayResult } from "./store/column-actions";
export { canonicalLocale, deepMergeLabels, mergeLabelLayers, withLocalLabels, type DataGridFilterOperatorLabels, type DataGridCommentsLabels, type DataGridLookupLabels, type DataGridMultiSelectLabels, type DataGridDateTimeLabels } from "./labels";
export { useOptionalDataGridColumnSource, useOptionalDataGridLabels } from "./store";
export { GRID_ATTR, GRID_ROLE_SELECTOR, gridAttrSelector, type GridAttrName, type GridAttr, type GridAttrValue } from "./data-attributes";
export { EMPTY_SERVER_SPEC, serverSpecOf, type ServerAggregate } from "./server-spec";
export { defaultGetRowId, type AutosizeMeasureContext, type InternalSyncProps, type LiveAnnouncementKind, type DataGridInternalStateKey } from "./store/types";
export { dataIndexAt, dataIndexOf, forEachDataIndex, groupIndexAt, groupLayoutOfView, rowAtViewRow, viewEntryAt, type ViewEntry, type ViewRowsState } from "./store/view-rows";
export { isPivotColumn, pivotCellAt, pivotCellText, pivotWidthsOf } from "./store/pivot-view";
export { leafCountOf, leafViewOf, groupRowsOf, type GroupedState } from "./store/group-readers";
export { isolatedExpandedRule } from "./store/group-sync";
export { isGroupRowId, groupIdOf, groupKeyText, MAX_GROUP_LEVELS, COLLAPSED, expandedTest, normalizeExpanded, type OpenTest } from "./store/group-state";
export { requestedGroupByOf } from "./store/group-sync";
export { buildGroupView, type GroupAggregateSpec, type GroupBuildInput, type GroupedView } from "./sort-filter/build-group-view";
export { useDataGridGroupRow, useDataGridLayoutGeometry } from "./store/hooks";
export type { GroupPosition, GroupRowMeta } from "./store/group-positions";
export { useDataGridTreeCellMeta, type TreeCellMeta } from "./rows/tree-cell-meta";
export { treeRowLabel, type TreeLabelState } from "./store/tree-label";
export { aggregateNumber, aggregateNumbers, aggregateValues } from "./aggregate";
export type { AggregateReducer, AggregateSpecs, ExpandedRule, ExpandedRuleCtx, ExpandedState, GroupActionResult, GroupKey, GroupLabelCtx, GroupLayout, GroupNode, GroupPathSegment, GroupStoreState, PivotColumnDescriptor, PivotSpec, ServerGroupLayout, ServerGroupSlot, ServerPivotLayout, ServerTreeLayout } from "./group-types";
export { MAX_PIVOT_COLUMNS, pivotColumnId, pivotSorts, type PivotColumnDef } from "./pivot-columns";
export type { RenderedRows, RowClassNameReader } from "./rows/use-class-name-revision";
export type { AutosizeFonts } from "./columns/autosize-columns";
export type { DataWriteContext, Emit } from "./store/data-write-core";
export type { DetailFeature, TreeFeature } from "./store/feature-slots";
export type { TreeViewFeature } from "./store/tree-ops";
export type { RowHeightsState } from "./store/row-heights";
export type { ReadableStoreState, ReadonlyStateArrays } from "./store/types";
export type { DetailAt, DetailProps, DetailRowsState, FocusState as DetailFocusState, FocusStore as DetailFocusStore, Inputs as DetailRowsInputs, OpenRows as OpenDetailRows, Warn as DetailRowsWarn } from "./store/detail-state";
export type { DataGridDetailRowProps } from "./rows/detail-row";
export type { DataGridDetailToggleProps } from "./rows/detail-toggle";
export type { DataGridTreeLeadProps } from "./rows/tree-lead";
export type { DataGridDetailShadowMaskProps } from "./virtualization/use-detail-shadow-mask";
export type { KeptRows } from "./rows/kept-details";
export type { ChipMetrics } from "./columns/measure-chips";
export type { CheckPatch, CheckSource } from "./store/tree-checks";
export type { ServerTreeInput } from "./store/server-tree-view";
export type { TreeGroupingState, TreeInput } from "./store/tree-view-dispatch";
export type { EchoSequence } from "./store/echo-sequence";
export type { FrameTimer } from "./store/frame-timer";
export type { RowIdOf, RowIndexCache } from "./store/row-index";
export type { RowRangeGesture } from "./selection/row-range-gesture";
