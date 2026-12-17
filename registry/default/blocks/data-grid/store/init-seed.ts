import type { CellType, ViewCoord } from "../types";
import type { DataGridLabels } from "../labels";
import { warnDev } from "../is-dev";
import { emptySelection } from "../selection";
import {
  DEFAULT_SEARCH_OPTIONS,
  withIgnoreDiacritics,
  computeViewIndex,
  defHiddenColumnIds,
  isColumnLayoutObject,
  pinsOf,
  resolveFilterMode,
  resolveSortMode,
  sanitizeColumnLayout,
  usablePageSize,
  viewSorts,
  withFilterIds,
} from "./compute";
import type { ColumnBindings } from "./column-bindings";
import type { DataWriteContext } from "./data-write-core";
import { withFilterFlags } from "./filter-match-case";
import { plainSeed } from "./function-seed";
import { EXPANDED_CUT_MESSAGE, createExpandedRule, initGroupMemory, initialExpanded, initialGroupBy, normalizePivot } from "./group-sync";
import { badDepthMessage } from "./group-state";
import { groupModeOf, groupingOf, heldSetOf, warnerOf } from "./group-view";
import { firstSortPerColumn, type UnknownColumnDrops as Drops } from "./known-columns";
import type { RowIndexCache } from "./row-index";
import { EMPTY_SELECTION_STATE, resolveSelectionState, type ResolveWarnFlag } from "./selection-state";
import { resolveSortLocale, type SyncMemory } from "./sync-props";
import { treeSyncInputs, type AnyColumnDef, type InternalSyncProps, type SyncInputs } from "./types";
import { viewFilters, viewSearchOf } from "./view-filters";
import { groupLayoutOfView } from "./view-rows";
declare const process: { env: { NODE_ENV?: string | undefined } };

type WarnOnce = (key: string, message: string) => void;

/** `columnLayout` wins over `defaultColumnLayout`; omitted parts fall back to the seeded values, so the server render already shows the controlled layout. */
export function resolveInitLayout(init: InternalSyncProps, initColumns: readonly AnyColumnDef[], columns: ColumnBindings) {
  const defHidden = defHiddenColumnIds(initColumns);
  const seeded = columns.applyDefaultColumnLayout(initColumns, defHidden, plainSeed(init.defaultColumnLayout));
  const initLayout = isColumnLayoutObject(init.columnLayout) ? sanitizeColumnLayout(init.columnLayout) : null;
  if (!initLayout) return seeded;
  return columns.normalizeColumnLayout(
    initColumns,
    {
      widths: initLayout.widths ?? seeded.columnWidths,
      order: initLayout.order !== undefined ? initLayout.order : seeded.columnOrder,
      pins: initLayout.pins ?? pinsOf(seeded.columns),
      hidden: initLayout.hidden ?? seeded.hiddenColumns,
    },
    defHidden,
  );
}

type InitLayout = ReturnType<typeof resolveInitLayout>;

type SpecEnv = { memory: SyncMemory; warnStoreOnce: WarnOnce; drops: Drops };

/** Warns after mount when `totalRowCount` makes sort and filter server-side and nothing handles them; true when it warns. */
function warnUnhandledSpecAtMount(init: InternalSyncProps): boolean {
  const unhandled = init.totalRowCount !== undefined && init.sortMode === undefined && init.filterMode === undefined && init.onSortStateChange === undefined && init.onFilterStateChange === undefined && init.sortState === undefined && init.filterState === undefined;
  if (process.env.NODE_ENV !== "production" && unhandled) {
    queueMicrotask(() => warnDev('totalRowCount makes sorting and filtering server-side by default, and nothing here handles onSortStateChange or onFilterStateChange, so the grid will not reorder or narrow its rows. Fetch rows for the spec, or set sortMode="client" and filterMode="client" to work on the loaded rows'));
  }
  return unhandled;
}

function initialFilters(init: InternalSyncProps, cellTypes: Record<string, CellType>, { warnStoreOnce, drops }: SpecEnv) {
  const filterState = withFilterFlags(withFilterIds(init.filterState ?? drops.dropUnknownFilters(plainSeed(init.defaultFilterState) ?? [], init.columns), warnStoreOnce), init.columns, cellTypes);
  const filterJoin: "and" | "or" = (init.filterJoin ?? init.defaultFilterJoin) === "or" ? "or" : "and";
  const searchText = init.searchText ?? plainSeed(init.defaultSearchText) ?? "";
  const searchMode: "filter" | "highlight" = init.searchMode === "highlight" ? "highlight" : "filter";
  return { filterState, filterJoin, searchText, searchMode, searchOptions: withIgnoreDiacritics(DEFAULT_SEARCH_OPTIONS, init.ignoreDiacritics === true) };
}

/** The sort, filter, search, page, and group state of the first render, controlled props first, then the seeds. */
export function resolveInitSpec(init: InternalSyncProps, layout: InitLayout, cellTypes: Record<string, CellType>, env: SpecEnv) {
  const { memory, warnStoreOnce, drops } = env;
  const sortMode = resolveSortMode(init);
  const filterMode = resolveFilterMode(init);
  const warnsUnhandledSpecAtMount = warnUnhandledSpecAtMount(init);
  const groupBy = initialGroupBy(init, layout.columns, warnStoreOnce);
  const pivotColumnIds = normalizePivot(init.pivot ?? plainSeed(init.defaultPivot), warnStoreOnce);
  const expanded = initialExpanded(init, () => warnStoreOnce("expanded cut", EXPANDED_CUT_MESSAGE), (depth) => process.env.NODE_ENV !== "production" && warnerOf(memory)("expanded depth", badDepthMessage(depth)));
  const filters = initialFilters(init, cellTypes, env);
  const search = viewSearchOf({ ...filters, filterMode, columns: layout.columns, hiddenColumns: layout.hiddenColumns, groupBy, pivotColumnIds });
  return {
    // `data` wins over `defaultData` at mount; a later `data` controls the store only when no seed or own write came first.
    dataControlled: init.data !== undefined,
    data: init.data ?? init.defaultData ?? [],
    sortState: (init.sortState && firstSortPerColumn(init.sortState)) ?? drops.dropUnknownSorts(plainSeed(init.defaultSortState) ?? [], init.columns).slice(0, init.enableMultiSort === false ? 1 : undefined),
    sortMode,
    sortLocale: resolveSortLocale(init),
    filterMode,
    pageSize: usablePageSize(init.pageSize !== undefined ? init.pageSize : plainSeed(init.defaultPageSize)),
    page: init.page ?? plainSeed(init.defaultPage) ?? 1,
    warnsUnhandledSpecAtMount,
    groupBy,
    pivotColumnIds,
    groupMode: groupModeOf(init),
    expanded,
    ...filters,
    viewFilters: viewFilters(filterMode, filters.filterState, { join: filters.filterJoin, search, ignoreDiacritics: filters.searchOptions.ignoreDiacritics }),
  };
}

type SpecSeed = ReturnType<typeof resolveInitSpec>;

/** Seeds the sync memory, so the first real sync has a previous value to compare against. */
export function seedSyncMemory(memory: SyncMemory, init: InternalSyncProps, seed: SpecSeed & { layout: InitLayout; locale: string; cellTypes: Record<string, CellType> }): void {
  Object.assign(memory, {
    dataSeeded: init.data === undefined && init.defaultData !== undefined,
    lastPropsCellTypes: init.cellTypes,
    lastSyncInputs: {
      data: seed.data,
      cellTypes: seed.cellTypes,
      columns: seed.layout.columns,
      sortState: viewSorts(seed.sortMode, seed.sortState),
      filterState: seed.viewFilters,
      searchText: seed.searchText,
      columnOrder: seed.layout.columnOrder,
      hiddenColumns: seed.layout.hiddenColumns,
      columnGroupModel: memory.groupModel,
      pageKey: `${seed.page}|${seed.pageSize}`,
      sortLocale: seed.sortLocale,
      ignoreDiacritics: seed.searchOptions.ignoreDiacritics,
      groupBy: seed.groupBy,
      expanded: seed.expanded,
      groupMode: seed.groupMode,
      serverGroupLayout: init.groupLayout ?? null,
      pivotColumnIds: seed.pivotColumnIds,
      ...treeSyncInputs(init.getParentId, seed.filterState),
    } satisfies SyncInputs,
    group: initGroupMemory(init),
    lastPropsColumnGroups: init.columnGroups,
    lastPropsColumns: init.columns,
    removedColumnIds: new Set<string>(),
    lastColumnsLocale: seed.locale,
    lastKeymapProp: init.keymap,
    lastCommandsProp: init.commands,
    lastPluginsProp: init.plugins,
    lastPropsFilterState: init.filterState,
    warnedCommandShadow: false,
    warnedMovedCommands: false,
    claimedPlugins: undefined,
    releasePluginClaims: null,
    warnedGetRowIdSwap: false,
    warnedSeedChange: false,
    // lastKnownSelection is the last emitted or applied selection; the fire guard and the sync compare read it.
    // The queue holds the emitted values no prop confirmed yet, so a consumer that lags a drag never snaps it back.
    selectionControlled: init.selection !== undefined,
    lastKnownSelection: EMPTY_SELECTION_STATE,
    selectionEchoQueue: [],
    selectionPress: null,
    layoutEchoQueue: [],
    layoutControlled: isColumnLayoutObject(init.columnLayout),
  } satisfies Partial<SyncMemory>);
}

type ViewDeps = { memory: SyncMemory; dataWrite: DataWriteContext; rowIndexCache: RowIndexCache; columns: ColumnBindings; warnedControlledSelection: ResolveWarnFlag };

/** The first view: the grouping, the row order, the pivot, the visible columns, and the resolved `selection`/`defaultSelection`. */
export function resolveInitView(init: InternalSyncProps, seed: SpecSeed & { layout: InitLayout; labels: DataGridLabels; cellTypes: Record<string, CellType> }, deps: ViewDeps) {
  const { layout } = seed;
  const expandedRule = createExpandedRule(deps.memory.group, deps.dataWrite);
  const grouping = groupingOf({ groupBy: seed.groupBy, expanded: seed.expanded, expandedRule, groupMode: seed.groupMode, serverGroupLayout: init.groupLayout ?? null, totalRowCount: init.totalRowCount, sortMode: seed.sortMode, dataWrite: deps.dataWrite, pivotColumnIds: seed.pivotColumnIds, columns: layout.columns, groupLayout: null, getParentId: init.getParentId, getRowId: init.getRowId, filterState: seed.filterState, filterMode: seed.filterMode, searchMode: seed.searchMode, searchText: seed.searchText, tree: init.tree, checkSubtree: init.checkSubtree });
  const pageWindow = seed.pageSize === null ? null : { page: seed.page, pageSize: seed.pageSize };
  const viewIndex = computeViewIndex(seed.data, layout.columns, viewSorts(seed.sortMode, seed.sortState), seed.viewFilters, undefined, seed.cellTypes, pageWindow, seed.sortLocale, grouping, deps.dataWrite);
  const pivot = deps.columns.pivotOf(heldSetOf({ groupMode: seed.groupMode, serverGroupLayout: init.groupLayout ?? null, groupLayout: groupLayoutOfView(viewIndex) }), layout.columns, seed.labels);
  const visibleColumns = deps.columns.computeVisibleColumns(layout.columns, layout.columnOrder, layout.hiddenColumns, pivot, seed.groupBy);
  // `selection` wins over `defaultSelection`, and both resolve here (not in the provider), so the
  // server render and the first client paint already show them.
  const selectionValue = init.selection ?? plainSeed(init.defaultSelection);
  if (process.env.NODE_ENV !== "production" && init.selection !== undefined && init.defaultSelection !== undefined) warnDev("both `selection` and `defaultSelection` were provided; `selection` wins (controlled) and `defaultSelection` is ignored");
  let selection = emptySelection();
  let activeCell: ViewCoord | null = null;
  if (selectionValue) {
    const resolved = resolveSelectionState({ data: seed.data, getRowId: init.getRowId, viewIndex, visibleColumns, selection }, deps.rowIndexCache, selectionValue, deps.warnedControlledSelection);
    selection = resolved.grid;
    activeCell = resolved.activeCell ?? null;
    deps.memory.lastKnownSelection = resolved.selection;
  }
  return { expandedRule, viewIndex, pivot, visibleColumns, selection, activeCell };
}

export type InitSeed = SpecSeed & ReturnType<typeof resolveInitView> & { layout: InitLayout; locale: string; labels: DataGridLabels; cellTypes: Record<string, CellType> };
