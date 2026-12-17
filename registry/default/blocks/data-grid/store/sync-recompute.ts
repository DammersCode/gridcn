import { buildColumnGroupModel, columnGroupModelsEqual } from "../columns/column-groups";
import { isSelectionEmpty } from "../selection";
import {
  computeSearchMatches,
  computeViewIndex,
  fullViewOf,
  windowView,
  usablePageSize,
  viewSorts,
  carryRuntimePins,
  firstChangedSeedField,
  pinsOf,
  defHiddenColumnIds,
  DEFAULT_LOCALE,
  withGridLocale,
  isColumnLayoutObject,
  layoutSnapshotsEqual,
  pruneCellErrors,
  sanitizeColumnLayout,
  resolveSortMode,
  resolveFilterMode,
  withFilterIds,
  withIgnoreDiacritics,
} from "./compute";
import { badDepthMessage, expandedTest, laidRuleOf, sameGroupBy } from "./group-state";
import { EXPANDED_CUT_MESSAGE, syncGroupState, syncPivotState } from "./group-sync";
import { groupModeOf, groupingOf, heldSetOf, warnerOf } from "./group-view";
import { parentIdOf, reflattenTreeView } from "./feature-slots";
import { dataIndexAt, groupLayoutOfView } from "./view-rows";
import { appendedPivotLayout } from "./group-patch";
import { dropRemovedColumnSpecs, firstSortPerColumn } from "./known-columns";
import { withFilterFlags } from "./filter-match-case";
import { warnDev } from "../is-dev";
import { NO_REMEMBERED_ROWS, hiddenCheckedRowsActive } from "./hidden-checked-rows";
import { freezeForSpec, treeChecksOf } from "./checked-rows";
import { callIsolated } from "./write-ack";
import { forgetDeferredRows, resetDeferredRows } from "./deferred-rows";
import { isLateEcho } from "./echo-sequence";
import { clearStaleRows, pruneStaleRows, serverSpecChanged, staleStateAfterPrune } from "./server-stale";
import { resolveSelectionState, selectionStatesEqual } from "./selection-state";
import { pivotWidthsOf, withoutGeneratedWidths } from "./pivot-view";
import { keepIds, withColumnsAtDefPlace } from "./column-layout";
import type { FilterNode, SortSpec } from "../types";
import type { DataGridStoreState, InternalSyncProps, SyncInputs } from "./types";
import { syncInputsEqual, treeSyncInputs } from "./types";
import { viewFilters, viewSearchOf } from "./view-filters";
import { activeFilterSpecKey, endAllMatching, filterSpecKey, resolveCellTypes, resolveSortLocale, sameCellTypeEntries, sampledRowIdsDiffer, sortSpecKey, withCheckboxLabels, type ProvidedCellTypes } from "./sync-helpers";
import type { SyncMemory, SyncPhaseDeps } from "./sync-props";
declare const process: { env: { NODE_ENV?: string | undefined } };

/** What the recompute reads beside the state and the props: the sync memory and the store factory's closures. */
export type SyncEnv = { memory: SyncMemory; deps: SyncPhaseDeps };

type Base = { s: DataGridStoreState; props: InternalSyncProps };

/** The sort and filter specs of this sync: a defined controlled prop is the source of truth; otherwise the store keeps its own state. */
function syncSpecs({ memory, deps }: SyncEnv, { s, props }: Base) {
  const propsCellTypes: ProvidedCellTypes = props.cellTypes;
  const nextCellTypes = sameCellTypeEntries(propsCellTypes, memory.lastPropsCellTypes) ? s.cellTypes : withCheckboxLabels(resolveCellTypes(propsCellTypes), s.labels);
  memory.lastPropsCellTypes = propsCellTypes;
  const propsSortState = props.sortState && firstSortPerColumn(props.sortState);
  const syncedSortState = propsSortState === undefined || sortSpecKey(propsSortState) === sortSpecKey(s.sortState) ? s.sortState : propsSortState;
  // A controlled filterState can omit filterId; the same prop reference reuses s.filterState.
  const propsFilterStateChanged = props.filterState !== memory.lastPropsFilterState;
  memory.lastPropsFilterState = props.filterState;
  const syncedFilterState =
    props.filterState === undefined || !propsFilterStateChanged || filterSpecKey(props.filterState) === filterSpecKey(s.filterState) ? withFilterFlags(s.filterState, props.columns, nextCellTypes) : withFilterFlags(withFilterIds(props.filterState, deps.warnStoreOnce), props.columns, nextCellTypes);
  const nextFilterJoin = props.filterJoin === undefined ? s.filterJoin : props.filterJoin === "or" ? "or" : "and";
  const kept = props.columnActions ? keepColumnSpecs(memory, s, props, syncedSortState, syncedFilterState) : null;
  const nextSortState = kept ? kept.sorts : syncedSortState;
  const nextFilterState = kept ? kept.filters : syncedFilterState;
  const nextSortMode = resolveSortMode(props);
  const nextSortLocale = resolveSortLocale(props);
  const nextFilterMode = resolveFilterMode(props);
  const nextViewSorts = viewSorts(nextSortMode, nextSortState);
  const serverRows = nextSortMode === "server" || nextFilterMode === "server";
  if (serverRows && s.checkedRowsLifetime === "across-filters" && s.totalRowCount === undefined) {
    if (process.env.NODE_ENV !== "production") deps.warnHiddenCheckedIgnored("with sortMode=\"server\" or filterMode=\"server\" (the grid does not hold every row)");
  }
  return { nextCellTypes, nextSortState, nextFilterState, nextFilterJoin, nextSortMode, nextSortLocale, nextFilterMode, nextViewSorts, serverRows };
}

/**
 * With `columnActions`, the sorts and filters of a column that left `columns` drop. The drop is reported once,
 * on the sync that removed the column; a controlled prop that keeps the spec stays pruned.
 */
function keepColumnSpecs(memory: SyncMemory, s: DataGridStoreState, props: InternalSyncProps, sorts: SortSpec[], filters: FilterNode[]): { sorts: SortSpec[]; filters: FilterNode[] } {
  const columnsChanged = props.columns !== memory.lastPropsColumns;
  if (columnsChanged) {
    const next = new Set(props.columns.map((c) => c.id));
    const removed = new Set([...memory.removedColumnIds].filter((id) => !next.has(id)));
    for (const c of memory.lastPropsColumns) if (!next.has(c.id)) removed.add(c.id);
    memory.removedColumnIds = removed;
  }
  const dropped = dropRemovedColumnSpecs(sorts, filters, memory.removedColumnIds);
  const keptSorts = dropped.sorts !== sorts && sortSpecKey(dropped.sorts) === sortSpecKey(s.sortState) ? s.sortState : dropped.sorts;
  const keptFilters = dropped.filters !== filters && filterSpecKey(dropped.filters) === filterSpecKey(s.filterState) ? s.filterState : dropped.filters;
  if (columnsChanged && dropped.sorts !== sorts) queueMicrotask(() => callIsolated("onSortStateChange threw:", () => props.onSortStateChange?.(dropped.sorts)));
  if (columnsChanged && dropped.filters !== filters) queueMicrotask(() => callIsolated("onFilterStateChange threw:", () => props.onFilterStateChange?.(dropped.filters)));
  return { sorts: keptSorts, filters: keptFilters };
}

type Specs = Base & ReturnType<typeof syncSpecs>;

/** Reports the reset to page 1 after a spec prop change; the restore hold does not apply, since a prop cannot tell a restore from a user change. */
const reportPageOne = (s: DataGridStoreState): void => queueMicrotask(() => callIsolated("onPageChange threw:", () => s.onPageChange?.(1)));

/** The search, and whether a sort, filter or client search changed, which resets the page in {@link syncPageReset}. */
function syncSearchAndPage({ s, props, nextFilterMode, nextFilterState, nextFilterJoin, nextSortState }: Specs) {
  const nextSearchText = props.searchText ?? s.searchText;
  const nextSearchMode: DataGridStoreState["searchMode"] = props.searchMode === "highlight" ? "highlight" : "filter";
  const searchFilterKey = (mode: string, text: string) => (mode === "filter" && nextFilterMode === "client" ? text.trim() : "");
  const searchFilterChanged = searchFilterKey(nextSearchMode, nextSearchText) !== searchFilterKey(s.searchMode, s.searchText);
  const specChanged = activeFilterSpecKey(nextFilterState) !== activeFilterSpecKey(s.filterState) || nextFilterJoin !== s.filterJoin || searchFilterChanged || nextSortState !== s.sortState;
  const nextPageSize = props.pageSize !== undefined ? usablePageSize(props.pageSize) : s.pageSize;
  const nextSearchOptions = withIgnoreDiacritics(s.searchOptions, props.ignoreDiacritics === true);
  return { nextSearchText, nextSearchMode, nextSearchOptions, nextPageSize, pageSpecChanged: specChanged };
}

/** Dev-warns once when an inline `getRowId` returns other ids for the same rows. */
function warnRowIdSwap(memory: SyncMemory, dataControlled: boolean): void {
  if (memory.warnedGetRowIdSwap || process.env.NODE_ENV === "production") return;
  memory.warnedGetRowIdSwap = true;
  warnDev(
    dataControlled
      ? "getRowId returns other ids but data kept its array; pass a new data array together with a new getRowId"
      : "getRowId returns other ids but the grid keeps its seeded rows; remount the grid with a new `key` to apply a new getRowId",
  );
}

/** The rows and their ids: controlled data mirrors the prop, uncontrolled keeps the store's array, and `defaultData` is init-only. */
function syncRows({ memory, deps }: SyncEnv, { s, props }: Base) {
  const { dataWrite, rowHeights } = deps;
  // A `data` prop that was undefined at mount, with no `defaultData` and no own write since, makes the grid controlled once.
  const adopts = !s.dataControlled && props.data !== undefined && !memory.dataSeeded && dataWrite.lastEmittedData === null;
  const controlled = s.dataControlled || adopts;
  const nextData = controlled && props.data !== undefined && !isLateEcho(dataWrite.echoes, props.data, s.data) ? props.data : s.data;
  // Our own onDataChange array fed back is an echo; skipping its view rebuild saves ~56 ms at 100k sorted rows.
  // A foreign sync in between replaced s.data, so a late-adopted emitted array is foreign too.
  const isEcho = nextData === dataWrite.lastEmittedData && nextData === s.data;
  const foreignData = nextData !== s.data;
  // An inline `getRowId` is a new function every render; keep the old one unless the ids differ or the data is foreign.
  const idsSwapped = !foreignData && props.getRowId !== s.getRowId && sampledRowIdsDiffer(nextData, s.getRowId, props.getRowId);
  const nextGetRowId = foreignData || idsSwapped ? props.getRowId : s.getRowId;
  // An inline `getParentId` is a new function every render too; keep the old one while it places every sampled row alike.
  const parentsOf = (getParentId: NonNullable<typeof s.getParentId>) => (row: unknown, index: number) => parentIdOf(getParentId, row, index, warnerOf(s.dataWrite));
  const keepsParents = !foreignData && props.getParentId !== undefined && s.getParentId !== undefined && (props.getParentId === s.getParentId || !sampledRowIdsDiffer(nextData, parentsOf(s.getParentId), parentsOf(props.getParentId)));
  const nextGetParentId = keepsParents ? s.getParentId : props.getParentId;
  const heightsStale = rowHeights.adopt(props, s.activeCell ? (dataIndexAt(s, s.activeCell.row) ?? -1) : -1);
  const nextDetailExpanded = rowHeights.detail.sync(s.detailExpanded, props.detailExpanded);
  if (idsSwapped) {
    warnRowIdSwap(memory, s.dataControlled);
    deps.rowIndexCache.invalidate();
  }
  // A foreign array can move or drop rows, so prune errors and rebuild the id map; our own echo keeps both.
  const nextCellErrors = foreignData ? pruneCellErrors(s.cellErrors, nextData, props.getRowId) : s.cellErrors;
  if (foreignData) {
    deps.rowIndexCache.invalidate();
    forgetDeferredRows(dataWrite);
    deps.rowValidation.prune(nextData, props.getRowId);
  }
  return { nextData, adopts, isEcho, foreignData, nextGetRowId, nextGetParentId, heightsStale, nextDetailExpanded, nextCellErrors };
}

/** Dev-warns once when a new `columns` array changes the seed `pin` or `hidden` of a column id the grid already knows. */
function warnSeedChange(memory: SyncMemory, s: DataGridStoreState, props: InternalSyncProps, previousPropsColumns: SyncMemory["lastPropsColumns"]): void {
  if (memory.warnedSeedChange || props.columnLayout !== undefined || process.env.NODE_ENV === "production") return;
  const changed = firstChangedSeedField(previousPropsColumns, props.columns, s);
  if (!changed) return;
  memory.warnedSeedChange = true;
  const action = changed.field === "pin" ? "setColumnPin" : "setColumnHidden";
  warnDev(`the ${changed.field} of column "${changed.id}" changed in a new columns array, and a known column id keeps its runtime ${changed.field}; call ${action}, or control the layout with columnLayout`);
}

/** An inline `columnGroups` literal rebuilds the model; the old model stays while structure and headers are equal. */
function syncGroupModel({ memory, deps }: SyncEnv, columnGroups: InternalSyncProps["columnGroups"], columnIds: string[]): void {
  memory.lastPropsColumnGroups = columnGroups;
  const candidate = buildColumnGroupModel(columnGroups, columnIds);
  if (columnGroupModelsEqual(candidate, memory.groupModel)) return;
  memory.groupModel = candidate;
  deps.warnGroupIssues(candidate);
}

/** The columns: a def's `pin` and `hidden` seed when its id first appears; a known id keeps its runtime pin and visibility. */
function syncColumns(env: SyncEnv, { s, props, nextCellTypes }: Specs) {
  const { memory, deps } = env;
  const propsColumnsChanged = props.columns !== memory.lastPropsColumns;
  const previousPropsColumns = memory.lastPropsColumns;
  memory.lastPropsColumns = props.columns;
  if (propsColumnsChanged) warnSeedChange(memory, s, props, previousPropsColumns);
  const knownColumns = propsColumnsChanged ? new Map(s.columns.map((c) => [c.id, c])) : null;
  const nextLocale = props.locale ?? DEFAULT_LOCALE;
  const localeChanged = nextLocale !== memory.lastColumnsLocale;
  memory.lastColumnsLocale = nextLocale;
  const nextColumns = knownColumns
    ? withGridLocale(carryRuntimePins(props.columns, knownColumns), nextLocale, nextCellTypes, deps.warnStoreOnce)
    : localeChanged || nextCellTypes !== s.cellTypes
      ? withGridLocale(s.columns, nextLocale, nextCellTypes, deps.warnStoreOnce)
      : s.columns;
  const reseededHidden = knownColumns ? defHiddenColumnIds(props.columns.filter((c) => !knownColumns.has(c.id))) : [];
  const keptHidden = knownColumns && props.columnActions ? keepIds(s.hiddenColumns, props.columns) : s.hiddenColumns;
  const nextHiddenColumns = reseededHidden.length > 0 ? [...keptHidden, ...reseededHidden] : keptHidden;
  // With `columnActions` the app places its columns: `move` makes the `columns` order win, else a new column joins a local order next to its neighbor.
  const nextColumnOrder = knownColumns && props.columnActions && s.columnOrder ? (props.columnActions.move ? null : withColumnsAtDefPlace(s.columnOrder, props.columns)) : s.columnOrder;
  if (props.columnGroups !== memory.lastPropsColumnGroups || propsColumnsChanged) syncGroupModel(env, props.columnGroups, nextColumns.map((c) => c.id));
  return { propsColumnsChanged, nextLocale, nextColumns, nextHiddenColumns, nextColumnOrder, groupsChanged: memory.groupModel !== s.columnGroupModel };
}

type Shaped = Specs & ReturnType<typeof syncSearchAndPage> & ReturnType<typeof syncColumns>;

/**
 * The one page reset of a prop sync: a changed sort, filter, client search, grouping or pivot goes back to page 1 and
 * reports it, on a controlled page too, unless the page prop already says 1.
 */
function syncPageReset(s: DataGridStoreState, props: InternalSyncProps, nextPageSize: number | null, changed: boolean): number {
  if (changed && nextPageSize !== null && (props.page ?? s.page) !== 1) reportPageOne(s);
  return props.page ?? (changed ? 1 : s.page);
}

/** The grouping, the pivot, the page and the view filters. */
function syncGrouping({ memory, deps }: SyncEnv, w: Shaped) {
  const { s, props, nextColumns, nextPageSize, nextHiddenColumns } = w;
  const { warnStoreOnce } = deps;
  const nextGroup = syncGroupState(s, props, nextColumns, memory.group, () => warnStoreOnce("expanded cut", EXPANDED_CUT_MESSAGE), warnStoreOnce, (depth) => process.env.NODE_ENV !== "production" && warnerOf(memory)("expanded depth", badDepthMessage(depth)));
  const nextPivotColumnIds = syncPivotState(s.pivotColumnIds, props.pivot, memory.group, warnStoreOnce);
  const nextPage = syncPageReset(s, props, nextPageSize, w.pageSpecChanged || !sameGroupBy(nextGroup.groupBy, s.groupBy) || nextPivotColumnIds !== s.pivotColumnIds);
  const nextGroupMode = groupModeOf(props);
  const nextRequestedGroupBy = nextGroupMode === "server" && nextGroup.groupByControlled ? nextGroup.requestedGroupBy : null;
  const nextServerLayout = props.groupLayout ?? null;
  const nextSearch = viewSearchOf({ searchMode: w.nextSearchMode, filterMode: w.nextFilterMode, searchText: w.nextSearchText, searchOptions: w.nextSearchOptions, columns: nextColumns, hiddenColumns: nextHiddenColumns, groupBy: nextGroup.groupBy, pivotColumnIds: nextPivotColumnIds });
  const nextViewFilters = viewFilters(w.nextFilterMode, w.nextFilterState, { join: w.nextFilterJoin, search: nextSearch, ignoreDiacritics: w.nextSearchOptions.ignoreDiacritics });
  return { nextGroup, nextPivotColumnIds, nextPage, nextGroupMode, nextRequestedGroupBy, nextServerLayout, nextViewFilters };
}

type Grouped = Shaped & ReturnType<typeof syncRows> & ReturnType<typeof syncGrouping>;

function syncInputsOf(memory: SyncMemory, w: Grouped): SyncInputs {
  return {
    data: w.nextData,
    cellTypes: w.nextCellTypes,
    columns: w.nextColumns,
    sortState: w.nextViewSorts,
    filterState: w.nextViewFilters,
    searchText: w.nextSearchText,
    columnOrder: w.nextColumnOrder,
    hiddenColumns: w.nextHiddenColumns,
    columnGroupModel: memory.groupModel,
    pageKey: `${w.nextPage}|${w.nextPageSize}`,
    sortLocale: w.nextSortLocale,
    ignoreDiacritics: w.nextSearchOptions.ignoreDiacritics,
    groupBy: w.nextGroup.groupBy,
    expanded: w.nextGroup.expanded,
    groupMode: w.nextGroupMode,
    serverGroupLayout: w.nextServerLayout,
    pivotColumnIds: w.nextPivotColumnIds,
    ...treeSyncInputs(w.nextGetParentId, w.nextFilterState),
  };
}

/** The full view rebuild over the inputs of this sync. */
function rebuiltViewIndex(w: Grouped): number[] {
  const { s, nextGroup, nextPageSize, nextPage } = w;
  const grouping = groupingOf({ ...nextGroup, expandedRule: s.expandedRule, groupMode: w.nextGroupMode, serverGroupLayout: w.nextServerLayout, totalRowCount: s.totalRowCount, sortMode: w.nextSortMode, dataWrite: s.dataWrite, pivotColumnIds: w.nextPivotColumnIds, columns: w.nextColumns, groupLayout: s.groupLayout, getParentId: w.nextGetParentId, getRowId: w.nextGetRowId, filterState: w.nextFilterState, filterMode: w.nextFilterMode, searchMode: w.nextSearchMode, searchText: w.nextSearchText, tree: s.tree });
  return computeViewIndex(w.nextData, w.nextColumns, w.nextViewSorts, w.nextViewFilters, s.viewIndex, w.nextCellTypes, nextPageSize === null ? null : { page: nextPage, pageSize: nextPageSize }, w.nextSortLocale, grouping, s.dataWrite);
}

/** The view: an echo whose data is the only moved input keeps it, a tree whose `expanded` alone moved flattens again, anything else rebuilds. */
function syncView({ memory, deps }: SyncEnv, w: Grouped) {
  const { s, nextGroup, nextPageSize, nextPage } = w;
  const nextSyncInputs = syncInputsOf(memory, w);
  // An echo skips the recompute only when `data` is the only input that moved.
  const dataOnly = syncInputsEqual({ ...nextSyncInputs, data: memory.lastSyncInputs.data }, memory.lastSyncInputs);
  // A tree whose controlled `expanded` is the only input that moved flattens its sibling lists again, as a toggle does.
  const expandedOnly = nextSyncInputs.expanded !== memory.lastSyncInputs.expanded && syncInputsEqual({ ...nextSyncInputs, expanded: memory.lastSyncInputs.expanded }, memory.lastSyncInputs);
  const reflattened = expandedOnly ? reflattenTreeView(fullViewOf(s.viewIndex), expandedTest(nextGroup.expanded, laidRuleOf(s.expandedRule))) : null;
  const echoOnly = w.isEcho && dataOnly;
  const unchanged = syncInputsEqual(nextSyncInputs, memory.lastSyncInputs) || echoOnly;
  memory.lastSyncInputs = nextSyncInputs;

  const appendedLayout = !unchanged && dataOnly && w.foreignData ? appendedPivotLayout(s, w.nextData, w.nextViewFilters) : null;
  const nextViewIndex = unchanged || appendedLayout
    ? s.viewIndex
    : reflattened
      ? windowView(reflattened, nextPageSize === null ? null : { page: nextPage, pageSize: nextPageSize }, s.viewIndex)
      : rebuiltViewIndex(w);
  const nextPivot = unchanged ? s.pivot : deps.pivotOf(heldSetOf({ groupMode: w.nextGroupMode, serverGroupLayout: w.nextServerLayout, groupLayout: groupLayoutOfView(nextViewIndex) }), w.nextColumns, s.labels);
  const nextVisibleColumns = unchanged ? s.visibleColumns : deps.computeVisibleColumns(w.nextColumns, w.nextColumnOrder, w.nextHiddenColumns, nextPivot, nextGroup.groupBy);
  return { unchanged, appendedLayout, nextViewIndex, nextPivot, nextVisibleColumns };
}

type Viewed = Grouped & ReturnType<typeof syncView>;

/**
 * Controlled columnLayout: the same echo/structural-equal rule as selection, merged over the incoming
 * column state; a new `columns` array re-applies the controlled parts over the new defs (normalize
 * re-seeds def-hidden and ignores pins on `pinnable: false` columns).
 */
function syncLayout({ memory, deps }: SyncEnv, w: Viewed): Partial<DataGridStoreState> | null {
  const { s, props, nextColumns, nextHiddenColumns } = w;
  memory.layoutControlled = isColumnLayoutObject(props.columnLayout);
  if (!memory.layoutControlled) memory.layoutEchoQueue = [];
  if (!isColumnLayoutObject(props.columnLayout)) return null;
  const echoIndex = memory.layoutEchoQueue.indexOf(props.columnLayout);
  if (echoIndex !== -1) {
    // The echo and every older entry leave the queue; newer entries stay.
    memory.layoutEchoQueue.splice(0, echoIndex + 1);
    return null;
  }
  const pins = pinsOf(nextColumns);
  const given = sanitizeColumnLayout(props.columnLayout);
  const normalized = deps.normalizeColumnLayout(
    nextColumns,
    {
      widths: given.widths ?? s.columnWidths,
      order: given.order !== undefined ? given.order : s.columnOrder,
      pins: given.pins ?? pins,
      hidden: given.hidden ?? nextHiddenColumns,
    },
    defHiddenColumnIds(nextColumns),
  );
  const snapshot = deps.computeColumnLayout(normalized.columns, normalized.columnOrder, normalized.columnWidths, normalized.hiddenColumns);
  if (layoutSnapshotsEqual(snapshot, s.columnLayout)) return null;
  return {
    columns: normalized.columns,
    columnWidths: normalized.columnWidths,
    columnOrder: normalized.columnOrder,
    hiddenColumns: normalized.hiddenColumns,
    visibleColumns: deps.computeVisibleColumns(normalized.columns, normalized.columnOrder, normalized.hiddenColumns, w.nextPivot, w.nextGroup.groupBy),
    columnLayout: snapshot,
  };
}

type SelectionSync = { selectionApply: Partial<DataGridStoreState> | null; echo: DataGridStoreState["selection"] | null };

const NO_SELECTION_SYNC: SelectionSync = { selectionApply: null, echo: null };

/** A controlled selection value that is neither an echo nor equal, resolved against the incoming view, so it stays positional when a data swap lands in the same sync. */
function resolveControlledSelection({ memory, deps }: SyncEnv, w: Viewed, selection: NonNullable<InternalSyncProps["selection"]>, visibleColumns: DataGridStoreState["visibleColumns"]): SelectionSync {
  const { s } = w;
  const resolved = resolveSelectionState(
    { data: w.nextData, getRowId: w.nextGetRowId, viewIndex: w.nextViewIndex, visibleColumns, selection: s.selection },
    deps.rowIndexCache,
    selection,
    deps.warnedControlledSelection,
  );
  memory.lastKnownSelection = resolved.selection;
  const treeState = { ...s, sortMode: w.nextSortMode, filterMode: w.nextFilterMode, data: w.nextData, viewIndex: w.nextViewIndex, getRowId: w.nextGetRowId, selection: resolved.grid };
  const tree = treeChecksOf(treeState)?.fromIds(treeState, new Set(selection.rowIds ?? []));
  const activeCell = resolved.activeCell !== undefined ? { activeCell: resolved.activeCell } : null;
  // An exact echo keeps the rule that followView carries into this sync's view, and the cell range and columns of the value.
  const same = tree?.treeChecks === s.treeChecks;
  const echo = tree && same && resolved.grid !== s.selection ? resolved.grid : null;
  if (tree !== undefined) return { selectionApply: tree && !same ? { ...tree, ...activeCell } : activeCell, echo };
  if (resolved.grid === s.selection) return { selectionApply: null, echo };
  return {
    selectionApply: {
      selection: resolved.grid,
      ...(isSelectionEmpty(resolved.grid) ? NO_REMEMBERED_ROWS : {}),
      ...(resolved.activeCell !== undefined ? { activeCell: resolved.activeCell } : {}),
    },
    echo,
  };
}

/** An echo or an equal selection applies nothing; another value resolves against the incoming view. */
function syncSelection(env: SyncEnv, w: Viewed, visibleColumns: DataGridStoreState["visibleColumns"]): SelectionSync {
  const { memory } = env;
  const { selection } = w.props;
  if (selection === undefined) {
    memory.selectionControlled = false;
    memory.selectionEchoQueue = [];
    return NO_SELECTION_SYNC;
  }
  memory.selectionControlled = true;
  const echoIndex = memory.selectionEchoQueue.indexOf(selection);
  if (echoIndex !== -1) {
    // The echo and every older entry leave the queue; newer entries stay.
    memory.selectionEchoQueue.splice(0, echoIndex + 1);
    memory.lastKnownSelection = selection;
    return NO_SELECTION_SYNC;
  }
  if (selectionStatesEqual(selection, memory.lastKnownSelection)) {
    memory.lastKnownSelection = selection;
    return NO_SELECTION_SYNC;
  }
  return resolveControlledSelection(env, w, selection, visibleColumns);
}

/** The stale rows after this sync: a server spec change clears them, a foreign array prunes them. */
function syncStaleRows({ deps }: SyncEnv, w: Viewed): DataGridStoreState["staleRowIds"] {
  const { s } = w;
  const { dataWrite } = deps;
  if (dataWrite.staleRows.size === 0) return s.staleRowIds;
  if (serverSpecChanged(s, { sortState: w.nextSortState, filterState: w.nextFilterState, filterJoin: w.nextFilterJoin, searchText: w.nextSearchText, searchOptions: s.searchOptions })) return clearStaleRows(dataWrite).staleRowIds;
  if (w.foreignData) return staleStateAfterPrune(dataWrite, s.staleRowIds, pruneStaleRows(dataWrite, w.nextData, w.nextGetRowId));
  return s.staleRowIds;
}

/** Whether a spec or a controlled flag of the sort, filter and search moved. */
function specFlagsChanged({ s, props, ...w }: Viewed): boolean {
  return (
    s.sortControlled !== (props.sortState !== undefined) ||
    s.sortMode !== w.nextSortMode ||
    s.filterMode !== w.nextFilterMode ||
    s.filterState !== w.nextFilterState ||
    s.filterJoin !== w.nextFilterJoin ||
    s.filterJoinControlled !== (props.filterJoin !== undefined) ||
    s.sortState !== w.nextSortState ||
    s.filterControlled !== (props.filterState !== undefined) ||
    s.searchControlled !== (props.searchText !== undefined) ||
    s.searchMode !== w.nextSearchMode
  );
}

/** Whether a grouping, pivot or detail value or its controlled flag moved. */
function groupFlagsChanged({ s, props, ...w }: Viewed): boolean {
  return (
    s.groupBy !== w.nextGroup.groupBy ||
    s.requestedGroupBy !== w.nextRequestedGroupBy ||
    s.expanded !== w.nextGroup.expanded ||
    s.pivotColumnIds !== w.nextPivotColumnIds ||
    s.pivotControlled !== (props.pivot !== undefined) ||
    s.detailExpanded !== w.nextDetailExpanded ||
    s.detailExpandedControlled !== (props.detailExpanded !== undefined)
  );
}

type Applied = Viewed & SelectionSync & {
  layoutApply: Partial<DataGridStoreState> | null;
  finalColumns: DataGridStoreState["columns"];
  finalVisibleColumns: DataGridStoreState["visibleColumns"];
  nextStaleRowIds: DataGridStoreState["staleRowIds"];
};

/** An echo-only sync: every recompute input unchanged, selection and layout no-ops, flags stable. */
function echoOnlySync(s: DataGridStoreState, w: Applied): boolean {
  return w.unchanged && w.nextGetRowId === s.getRowId && w.nextGetParentId === s.getParentId && !w.heightsStale && w.layoutApply === null && w.selectionApply === null && w.echo === null && !specFlagsChanged(w) && !groupFlagsChanged(w);
}

/** The column slice of the recompute: the layout apply wins, then the defaults of this sync. */
function columnSlice({ memory, deps }: SyncEnv, w: Applied): Partial<DataGridStoreState> {
  const { s, layoutApply, nextPivot, nextColumns, nextHiddenColumns } = w;
  return {
    columns: w.finalColumns,
    hiddenColumns: layoutApply?.hiddenColumns ?? nextHiddenColumns,
    visibleColumns: w.finalVisibleColumns,
    pivot: nextPivot,
    columnWidths: layoutApply?.columnWidths
      ? { ...layoutApply.columnWidths, ...pivotWidthsOf(s.columnWidths, nextPivot) }
      : nextPivot?.columns === s.pivot?.columns
        ? s.columnWidths
        : withoutGeneratedWidths(s.columnWidths, w.finalVisibleColumns),
    columnOrder: layoutApply?.columnOrder ?? (w.groupsChanged && w.nextColumnOrder ? deps.completeColumnOrder(nextColumns, w.nextColumnOrder) : w.nextColumnOrder),
    columnGroupModel: memory.groupModel,
    // A `columns` or group swap re-seeds the snapshot even uncontrolled.
    columnLayout:
      layoutApply?.columnLayout ??
      (w.propsColumnsChanged || w.groupsChanged ? deps.computeColumnLayout(nextColumns, w.nextColumnOrder, s.columnWidths, nextHiddenColumns) : s.columnLayout),
  };
}

/** The spec and page slice of the recompute, with the controlled flags. */
function specSlice({ props, ...w }: Applied): Partial<DataGridStoreState> {
  return {
    sortState: w.nextSortState,
    sortMode: w.nextSortMode,
    sortLocale: w.nextSortLocale,
    filterMode: w.nextFilterMode,
    filterState: w.nextFilterState,
    filterJoin: w.nextFilterJoin,
    searchText: w.nextSearchText,
    searchMode: w.nextSearchMode,
    searchOptions: w.nextSearchOptions,
    sortControlled: props.sortState !== undefined,
    filterControlled: props.filterState !== undefined,
    filterJoinControlled: props.filterJoin !== undefined,
    searchControlled: props.searchText !== undefined,
    page: w.nextPage,
    pageSize: w.nextPageSize,
    pageControlled: props.page !== undefined,
    pageSizeControlled: props.pageSize !== undefined,
  };
}

/** The grouping, pivot and detail slice of the recompute, with the controlled flags. */
function groupSlice({ s, props, nextGroup, ...w }: Applied): Partial<DataGridStoreState> {
  return {
    groupBy: nextGroup.groupBy,
    requestedGroupBy: w.nextRequestedGroupBy,
    expanded: nextGroup.expanded,
    groupMode: w.nextGroupMode,
    serverGroupLayout: w.nextServerLayout,
    groupingEnabled: s.groupingEnabled || props.groupBy !== undefined,
    groupByControlled: nextGroup.groupByControlled,
    expandedControlled: nextGroup.expandedControlled,
    pivotColumnIds: w.nextPivotColumnIds,
    pivotControlled: props.pivot !== undefined,
    detailExpanded: w.nextDetailExpanded,
    detailExpandedControlled: props.detailExpanded !== undefined,
  };
}

/** The cursor and checks carried into the view of this sync; a layout-only apply still remaps the selection's column channel. */
function followedSelection({ deps }: SyncEnv, w: Applied, specChanged: boolean): Partial<DataGridStoreState> {
  const { s } = w;
  // A tree check rule follows the modes of this sync: a mode that stops remembering hidden rows drops their checks.
  const modal = s.treeChecks && (w.nextSortMode !== s.sortMode || w.nextFilterMode !== s.filterMode) ? { ...s, sortMode: w.nextSortMode, filterMode: w.nextFilterMode } : s;
  const frozen = specChanged ? freezeForSpec(modal) : modal;
  if (!w.unchanged || w.layoutApply !== null) return deps.followView(frozen, w.nextViewIndex, w.finalVisibleColumns, w.nextData, w.nextGetRowId, !w.foreignData);
  if (frozen === s) return {};
  return treeChecksOf(frozen)?.carry(frozen, frozen) ?? { treeChecks: frozen.treeChecks, selection: frozen.selection };
}

/** The search matches of this sync: an unchanged view without a layout apply keeps them. */
function searchSlice(w: Applied): Partial<DataGridStoreState> {
  const { s } = w;
  // A layout-only apply moves visible columns, so the search-match row map re-runs with it.
  if (w.unchanged && w.layoutApply === null) return { searchMatches: s.searchMatches, searchMatchSet: s.searchMatchSet, searchMatchRows: s.searchMatchRows, searchMatchesCapped: s.searchMatchesCapped };
  return computeSearchMatches(s, { data: w.nextData, columns: w.finalColumns, viewIndex: w.nextViewIndex, visibleColumns: w.finalVisibleColumns, searchText: w.nextSearchText, cellTypes: w.nextCellTypes, locale: w.nextLocale, getRowId: w.nextGetRowId });
}

/** The view slice of the recompute: the view, the stale flag, the cursor carried into the view, and the search matches. */
function viewSlice(env: SyncEnv, w: Applied): Partial<DataGridStoreState> {
  const { s, unchanged, nextStaleRowIds } = w;
  const specChanged = w.nextSearchText !== s.searchText || activeFilterSpecKey(w.nextFilterState) !== activeFilterSpecKey(s.filterState) || w.nextFilterJoin !== s.filterJoin;
  const followed = followedSelection(env, w, specChanged);
  const selectionApply = w.echo ? { ...w.selectionApply, selection: { ...w.echo, rows: (followed.selection ?? s.selection).rows } } : w.selectionApply;
  const staleChanged = nextStaleRowIds !== s.staleRowIds;
  const clientViewActive = viewSorts(w.nextSortMode, w.nextSortState).length > 0 || w.nextViewFilters.length > 0;
  const forgetsRemembered = w.serverRows && s.hiddenCheckedRowIds.size > 0 && !hiddenCheckedRowsActive({ ...s, sortMode: w.nextSortMode, filterMode: w.nextFilterMode });
  return {
    viewIndex: w.nextViewIndex,
    ...(w.appendedLayout ? { groupLayout: w.appendedLayout } : null),
    // A real recompute reconciles a deferred updateCells; an echo or unchanged sync keeps the flag. Stale rows stay until the server delivers them.
    viewStale: !staleChanged && unchanged ? s.viewStale : nextStaleRowIds.size > 0 || (unchanged && s.viewStale && clientViewActive),
    staleRowIds: nextStaleRowIds,
    // Rows move only on a foreign data replacement, never on our own echo.
    rowIdentityVersion: w.foreignData ? s.rowIdentityVersion + 1 : s.rowIdentityVersion,
    ...followed,
    ...(forgetsRemembered ? NO_REMEMBERED_ROWS : {}),
    ...searchSlice(w),
    ...(s.allMatching && specChanged ? endAllMatching(followed.selection ?? s.selection) : {}),
    // The controlled values win over the remapped ones.
    ...selectionApply,
  };
}

/**
 * The recompute slice of one `syncProps` call; the config slice (callbacks, enable* flags, readOnly, keymap, …) is
 * owned by `_syncConfig`, so a data/sort/filter sync never rewrites it. An echo-only sync returns `s` itself, so
 * zustand skips every listener: the controlled loop pays zero store work per drag step.
 */
export function recomputeSync(env: SyncEnv, s: DataGridStoreState, props: InternalSyncProps): DataGridStoreState | Partial<DataGridStoreState> {
  const specs = { s, props, ...syncSpecs(env, { s, props }) };
  const searched = { ...specs, ...syncSearchAndPage(specs) };
  const rows = syncRows(env, { s, props });
  const shaped = { ...searched, ...syncColumns(env, specs) };
  const grouped = { ...shaped, ...rows, ...syncGrouping(env, shaped) };
  const viewed = { ...grouped, ...syncView(env, grouped) };
  const layoutApply = syncLayout(env, viewed);
  const finalVisibleColumns = layoutApply?.visibleColumns ?? viewed.nextVisibleColumns;
  const selection = syncSelection(env, viewed, finalVisibleColumns);
  // A full rebuild leaves nothing pending for the incremental path to replay.
  if (!viewed.unchanged) resetDeferredRows(env.deps.dataWrite);
  const applied: Applied = { ...viewed, ...selection, layoutApply, finalColumns: layoutApply?.columns ?? viewed.nextColumns, finalVisibleColumns, nextStaleRowIds: syncStaleRows(env, viewed) };
  if (echoOnlySync(s, applied)) return s;
  return {
    ...(rows.adopts ? { dataControlled: true } : null),
    data: rows.nextData,
    getRowId: rows.nextGetRowId,
    getParentId: rows.nextGetParentId,
    cellErrors: rows.nextCellErrors,
    ...columnSlice(env, applied),
    cellTypes: applied.nextCellTypes,
    ...specSlice(applied),
    ...groupSlice(applied),
    ...viewSlice(env, applied),
  };
}
