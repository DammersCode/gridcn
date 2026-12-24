import { computeSearchMatches, EMPTY_CELL_ERRORS, EMPTY_FLASHING_CELLS } from "./compute";
import { EMPTY_GATES_PENDING } from "./gate-signal";
import { groupLayoutOfView } from "./view-rows";
import { NO_REMEMBERED_ROWS } from "./hidden-checked-rows";
import { resolveSelectionConfig } from "./selection-config";
import { blankColumnsFor } from "./blank-columns";
import { blankRowsFor } from "./spare-row-view";
import { NO_STALE_ROWS } from "./server-stale";
import type { StoreScope } from "./store-kit";
import type { DataGridStoreState } from "./types";
import { EMPTY_SAVE_STATUS } from "./write-ack";
import { resolveMaxWriteCells } from "./write-cap";

/** The sort, filter, search, group, and page fields of the first state, with the flags that say which of them the consumer controls. */
function initialSpecState({ init, seed }: StoreScope) {
  return {
    sortState: seed.sortState,
    sortMode: seed.sortMode,
    sortLocale: seed.sortLocale,
    filterMode: seed.filterMode,
    filterState: seed.filterState,
    filterJoin: seed.filterJoin,
    searchText: seed.searchText,
    searchMode: seed.searchMode,
    searchOptions: seed.searchOptions,
    sortControlled: init.sortState !== undefined,
    filterControlled: init.filterState !== undefined,
    filterJoinControlled: init.filterJoin !== undefined,
    groupBy: seed.groupBy,
    expanded: seed.expanded,
    expandedRule: seed.expandedRule,
    groupMode: seed.groupMode,
    serverGroupLayout: init.groupLayout ?? null,
    groupLayout: groupLayoutOfView(seed.viewIndex),
    groupingEnabled: init.groupBy !== undefined || init.defaultGroupBy !== undefined || init.onGroupByChange !== undefined,
    groupByControlled: init.groupBy !== undefined,
    requestedGroupBy: null,
    expandedControlled: init.expanded !== undefined,
    pivotColumnIds: seed.pivotColumnIds,
    pivotControlled: init.pivot !== undefined,
    page: seed.page,
    pageSize: seed.pageSize,
    pageControlled: init.page !== undefined,
    pageSizeControlled: init.pageSize !== undefined,
    onPageChange: init.onPageChange,
    onPageSizeChange: init.onPageSizeChange,
    searchControlled: init.searchText !== undefined,
  };
}

/** The state of one store at creation, without its actions; the server render and the first client paint read it. */
export function initialStoreState(scope: StoreScope): Omit<DataGridStoreState, "actions" | "plugins" | "keymap" | "commands"> {
  const { init, seed, dataWrite } = scope;
  const { layout } = seed;
  return {
    ...init,
    ...resolveSelectionConfig(init),
    maxWriteCells: resolveMaxWriteCells(init.maxWriteCells),
    cellTypes: seed.cellTypes,
    columns: layout.columns,
    data: seed.data,
    dataControlled: seed.dataControlled,
    // A resolved `selection`/`defaultSelection` seeds both the selection and the initial cursor.
    activeCell: seed.activeCell,
    selection: seed.selection,
    selectAllStage: null,
    ...NO_REMEMBERED_ROWS,
    saveStatus: EMPTY_SAVE_STATUS,
    pendingSaveCount: 0,
    gatesPending: EMPTY_GATES_PENDING,
    editing: null,
    editingError: null,
    editingRejectionCount: 0,
    cellErrors: EMPTY_CELL_ERRORS,
    flashingCells: EMPTY_FLASHING_CELLS,
    selectionPointer: "keyboard",
    lastHighlightedRow: null,
    rowRangeGesture: null,
    lastHighlightedCol: null,
    columnWidths: layout.columnWidths,
    columnOrder: layout.columnOrder,
    hiddenColumns: layout.hiddenColumns,
    columnLayout: scope.computeColumnLayout(layout.columns, layout.columnOrder, layout.columnWidths, layout.hiddenColumns),
    columnGroupModel: scope.memory.groupModel,
    ...initialSpecState(scope),
    ...computeSearchMatches({ data: seed.data, columns: layout.columns, viewIndex: seed.viewIndex, visibleColumns: seed.visibleColumns, searchText: seed.searchText, cellTypes: seed.cellTypes, searchOptions: seed.searchOptions, locale: seed.locale, getRowId: init.getRowId, dataWrite }),
    viewIndex: seed.viewIndex,
    ...scope.rowHeights.initialState({ viewIndex: seed.viewIndex, data: seed.data, getRowId: init.getRowId, dataWrite }),
    rowIdentityVersion: 0,
    viewStale: false,
    staleRowIds: NO_STALE_ROWS,
    visibleColumns: seed.visibleColumns,
    pivot: seed.pivot,
    scrollToCellImpl: null,
    focusImpl: null,
    runShortcutImpl: null,
    focusSearchImpl: null,
    measureFonts: null,
    dataWrite,
    // Seeded from the sync props so SSR and the first client paint already see them.
    readOnly: Boolean(init.readOnly),
    serverHeld: Boolean(init.serverHeld),
    atResultEnd: init.atResultEnd ?? true,
    serverPageSize: init.serverPageSize ?? null,
    renamingColumnId: null,
    spareDraft: null,
    blankRows: blankRowsFor(0),
    blankColumns: blankColumnsFor(0),
    blankEdit: null,
    blankWrites: [],
    blankColumnsAsked: 0,
    locale: seed.locale,
    labels: seed.labels,
    rowMoveAnnouncement: "",
    liveAnnouncement: null,
    announceResults: init.announceResults ?? false,
  };
}
