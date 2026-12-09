import type { DataGridLabels } from "./labels";

/** A byte count as "512 KB" or "1.5 MB" in `locale`: one decimal below 10, whole numbers above. */
function formatFileSize(bytes: number, locale: string): string {
  const units = ["B", "KB", "MB", "GB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toLocaleString(locale, { maximumFractionDigits: unit && value < 10 ? 1 : 0 })} ${units[unit]}`;
}

type Format = (value: number) => string;

function toolbarLabels(fmt: Format): DataGridLabels["toolbar"] {
  return {
    toolbarAriaLabel: "Grid toolbar",
    searchPlaceholder: "Search…",
    searchAriaLabel: "Search grid",
    searchPreviousMatch: "Previous match",
    searchNextMatch: "Next match",
    searchMatches: (current, total) => `${fmt(current)}/${fmt(total)}`,
    searchMatchesCapped: (current) => `${fmt(current)}/${fmt(1000)}+`,
    searchNoMatches: "0/0",
    filter: "Filter",
    filterAriaLabel: "Filters",
    filterColumnAriaLabel: "Filter column",
    filterOperatorAriaLabel: "Filter operator",
    filterValuePlaceholder: "Value",
    filterValueAriaLabel: "Filter value",
    filterValueAnyOfSummary: (count) => (count === 0 ? "Any value" : `${fmt(count)} selected`),
    filterValueTrue: "true",
    filterValueFalse: "false",
    filterValueFromAriaLabel: "Filter value from",
    filterValueToAriaLabel: "Filter value to",
    removeFilterAriaLabel: "Remove filter",
    reorderFilterAriaLabel: "Reorder filter",
    filterReorderAnnouncement: (column, position, total) => `${column} filter moved to position ${fmt(position)} of ${fmt(total)}`,
    addFilter: "Add filter",
    clearFilters: "Clear all",
    addFilterShort: "Filter",
    addFilterGroupShort: "Group",
    clearFiltersShort: "Clear",
    noFiltersApplied: "No filters applied.",
    filterWhere: "Where",
    addFilterGroup: "Add group",
    removeFilterGroupAriaLabel: "Remove group",
    filterGroupName: "Group",
    filterGroupJoinAriaLabel: (position, group) => (group ? `Connector of filter ${fmt(position)} in group ${group}` : `Connector of filter ${fmt(position)}`),
    filterConnectorAnd: "And",
    filterConnectorOr: "Or",
    filterGroupAny: "Any of the following are true…",
    filterGroupAll: "All of the following are true…",
    filterGroupNone: "None of the following are true…",
    filterGroupNotAll: "Not all of the following are true…",
    filterGroupNot: "Not",
    filterGroupNotAriaLabel: "Not: negate the filter group",
    columns: "Columns",
    columnsAriaLabel: "Columns",
    headerFilterAriaLabel: (column, filtered) => (filtered ? `Filter ${column}, filtered` : `Filter ${column}`),
    headerFilterSearchPlaceholder: "Search values…",
    headerFilterSelectedCount: (selected, total) => `${fmt(selected)} of ${fmt(total)} selected`,
    headerFilterBlanks: "(Blanks)",
    columnsMenuActiveHint: "Filtered or sorted",
    headerFilterCapped: "Too many values. Showing the first values only.",
    headerFilterLoadedRowsOnly: "From loaded rows",
    headerFilterLoading: "Loading values…",
    headerFilterError: "Could not load values.",
    headerFilterGroupRows: "This column also has filters in a group. Clear removes them too.",
    headerFilterTooManySelected: (max) => `Too many values selected. Select at most ${fmt(max)}.`,
    headerFilterSelectAll: "Select all",
    headerFilterApply: "Apply",
    headerFilterClear: "Clear",
  };
}

function sortLabels(fmt: Format): DataGridLabels["sort"] {
  return {
    sort: "Sort",
    sortAriaLabel: "Sorts",
    columnAriaLabel: "Sort column",
    directionAriaLabel: "Sort direction",
    ascending: "Ascending",
    descending: "Descending",
    removeSortAriaLabel: "Remove sort",
    reorderSortAriaLabel: "Reorder sort",
    sortReorderAnnouncement: (column, position, total) => `${column} sort moved to position ${fmt(position)} of ${fmt(total)}`,
    addSort: "Add sort",
    clearSorts: "Clear all",
    noSortsApplied: "No sorts applied.",
  };
}

function filterOperatorsLabels(): DataGridLabels["filterOperators"] {
  return {
    contains: "contains",
    notContains: "does not contain",
    equals: "equals",
    notEquals: "does not equal",
    startsWith: "starts with",
    endsWith: "ends with",
    empty: "is empty",
    notEmpty: "is not empty",
    gt: "greater than",
    gte: "greater than or equal",
    lt: "less than",
    lte: "less than or equal",
    isBetween: "is between",
    isAnyOf: "is any of",
    isNoneOf: "is none of",
  };
}

function contextMenuLabels(): DataGridLabels["contextMenu"] {
  return {
    cut: "Cut",
    copy: "Copy",
    paste: "Paste",
    pasteBlocked: (modifier) => `Paste needs clipboard permission. Use ${modifier}+V.`,
    rowActionReadOnly: "The grid is read-only",
    rowActionHiddenChecked: "Only hidden rows are checked",
    rowActionAllMatching: "All matching rows are checked; use the bulk action",
    clipboardFailed: (modifier) => `Clipboard access failed. Use ${modifier}+C or ${modifier}+X.`,
    clearContents: "Clear contents",
    fillDown: "Fill down",
    fillRight: "Fill right",
    insertRowAbove: "Insert row above",
    insertRowBelow: "Insert row below",
    duplicateRows: (count) => (count > 1 ? "Duplicate rows" : "Duplicate row"),
    deleteRows: (count) => (count > 1 ? "Delete rows" : "Delete row"),
    sortAsc: "Sort ascending",
    sortDesc: "Sort descending",
    clearSort: "Clear sort",
    pinStart: "Pin to start",
    pinEnd: "Pin to end",
    unpin: "Unpin",
    hideColumn: "Hide column",
    autosize: "Autosize column",
    autosizeAll: "Autosize all columns",
    moveTowardStart: "Move start",
    moveTowardEnd: "Move end",
    widenColumn: "Widen column",
    narrowColumn: "Narrow column",
    columnMenuAriaLabel: (column) => `${column} column menu`,
  };
}

function keybindingActionLabels(): DataGridLabels["keybindings"]["actions"] {
  return {
    moveUp: "Move up",
    moveDown: "Move down",
    moveLeft: "Move left",
    moveRight: "Move right",
    moveUpKeepSelection: "Move up (keep selection)",
    moveDownKeepSelection: "Move down (keep selection)",
    moveLeftKeepSelection: "Move left (keep selection)",
    moveRightKeepSelection: "Move right (keep selection)",
    scrollActiveIntoView: "Scroll active cell into view",
    moveRowStart: "Move to row start",
    moveRowEnd: "Move to row end",
    jumpUp: "Jump to edge (up)",
    jumpDown: "Jump to edge (down)",
    jumpLeft: "Jump to edge (left)",
    jumpRight: "Jump to edge (right)",
    moveFirstCell: "Move to first cell",
    moveLastCell: "Move to last cell",
    pageUp: "Page up",
    pageDown: "Page down",
    extendUp: "Extend selection up",
    extendDown: "Extend selection down",
    extendLeft: "Extend selection left",
    extendRight: "Extend selection right",
    extendJumpUp: "Extend selection to edge (up)",
    extendJumpDown: "Extend selection to edge (down)",
    extendJumpLeft: "Extend selection to edge (left)",
    extendJumpRight: "Extend selection to edge (right)",
    extendFirstCell: "Extend selection to first cell",
    extendLastCell: "Extend selection to last cell",
    extendRowsToStart: "Check rows up to the first row",
    extendRowsToEnd: "Check rows down to the last row",
    extendRowsPageUp: "Check rows up one page",
    extendRowsPageDown: "Check rows down one page",
    selectRow: "Select row",
    selectColumn: "Select column",
    selectAll: "Select all",
    toggleRow: "Check or uncheck row",
    toggleAllRows: "Check or uncheck all rows",
    openColumnMenu: "Open column menu",
    openColumnFilter: "Open column filter",
    addSort: "Add column to sort",
    openFind: "Find",
    focusSearch: "Search",
    openFindReplace: "Find and replace",
    openKeybindings: "Show keyboard shortcuts",
    openComments: "Open comments",
    edit: "Edit cell",
    typeToReplace: "Type to replace",
    cancel: "Clear selection",
    clearContents: "Delete contents",
    insertRowBelow: "Insert row below",
    insertRowAbove: "Insert row above",
    duplicateRow: "Duplicate row",
    deleteRows: "Delete row(s)",
    moveRowsUp: "Move rows up",
    moveRowsDown: "Move rows down",
    moveColumnTowardStart: "Move column toward start",
    moveColumnTowardEnd: "Move column toward end",
    widenColumn: "Widen column",
    narrowColumn: "Narrow column",
    fillDown: "Fill down",
    fillRight: "Fill right",
    fillSeriesDown: "Fill series down",
    fillSeriesRight: "Fill series right",
    undo: "Undo",
    redo: "Redo",
    openLink: "Open link",
    openCellMenu: "Open cell menu",
    toggleGroupRow: "Open or close a group or parent row",
    toggleDetail: "Open or close detail row",
    expandGroupRow: "Open a group or parent row",
    collapseGroupRow: "Close a group or parent row",
  };
}

function keybindingsLabels(): DataGridLabels["keybindings"] {
  return {
    title: "Keyboard shortcuts",
    close: "Close",
    description: "Every shortcut currently bound in this grid.",
    categories: {
      navigation: "Navigation",
      selection: "Selection",
      editing: "Editing",
      clipboardFill: "Clipboard & Fill",
      history: "History",
      other: "Other",
    },
    nativeCopy: "Copy",
    nativeCut: "Cut",
    nativePaste: "Paste",
    keys: {},
    actions: keybindingActionLabels(),
  };
}

function groupingLabels(fmt: Format): DataGridLabels["grouping"] {
  return {
    groupBy: (column) => `Group by ${column}`,
    ungroup: (column) => `Ungroup ${column}`,
    expand: (label) => `Expand ${label}`,
    collapse: (label) => `Collapse ${label}`,
    expandAll: "Expand all groups",
    collapseAll: "Collapse all groups",
    empty: "(empty)",
    groupName: (column, label) => `${column}: ${label}`,
    rowLabel: (column, label, count) => `${column}: ${label} (${fmt(count)})`,
    expanded: (label, count) => `${label} expanded, ${fmt(count)} ${count === 1 ? "row" : "rows"}`,
    expandedUncounted: (label) => `${label} expanded`,
    collapsed: (label) => `${label} collapsed`,
    loadFailed: (label) => `${label} failed to load`,
    loadFailedMore: (names, count) => `${names} and ${fmt(count)} more`,
    retryLoad: (label) => `Retry loading ${label}`,
    heldOpen: "A filter or search holds this row open. Clear it to close the row.",
    tooManyOpen: "Too many rows to open.",
  };
}

function detailLabels(): DataGridLabels["detail"] {
  return {
    expand: (label) => `Expand detail of ${label}`,
    collapse: (label) => `Collapse detail of ${label}`,
    panel: (label) => `Detail of ${label}`,
    error: "Could not show this detail.",
    opened: (label) => `Detail of ${label} opened`,
    closed: (label) => `Detail of ${label} closed`,
  };
}

function pivotLabels(fmt: Format): DataGridLabels["pivot"] {
  return {
    empty: "(empty)",
    value: (reducer, column) => `${{ sum: "Sum", avg: "Average", min: "Min", max: "Max", count: "Count" }[reducer]} of ${column}`,
    columnName: (key, value) => `${key}, ${value}`,
    moreColumns: (count) => `+${fmt(count)} more ${count === 1 ? "column" : "columns"}`,
    pivotBy: (column) => `Pivot by ${column}`,
    turnOff: "Turn off pivot",
    sortColumn: (column) => `${column} (pivot)`,
  };
}

function markersLabels(fmt: Format): DataGridLabels["markers"] {
  return {
    columnHeader: "Row markers",
    selectAll: "Select all rows",
    selectRow: (rowNumber) => `Select row ${fmt(rowNumber)}`,
    reorderRow: (rowNumber) => `Reorder row ${fmt(rowNumber)}`,
    reorderAnnouncement: (rowNumber, position, total) => `Row ${fmt(rowNumber)} moved to position ${fmt(position)} of ${fmt(total)}`,
    reorderRowsAnnouncement: (count, position, total) => `${fmt(count)} rows moved to position ${fmt(position)} of ${fmt(total)}`,
  };
}

function gridLabels(fmt: Format): DataGridLabels["grid"] {
  return {
    gridName: "Data grid",
    emptyState: "No rows",
    noResults: "No results",
    errorState: "Could not load rows.",
    errorRetry: "Retry",
    aggregateFailed: "Could not load the totals.",
    pasteResolveFailed: "Could not look up the pasted values.",
    cellRenderError: "Could not show this value.",
    editorTextRejected: "Could not read this value.",
    longTextTooLong: (max) => `Too long: max ${fmt(max)} characters`,
    rowIdTaken: "Another row already has this id.",
    loading: "Loading…",
    datePlaceholder: "yyyy-mm-dd",
    dateCalendarAriaLabel: "Calendar",
    calendarPreviousMonth: "Go to the previous month",
    calendarNextMonth: "Go to the next month",
    calendarDay: (day, { today, selected }) => `${today ? "Today, " : ""}${day}${selected ? ", selected" : ""}`,
    rowsChecked: (count) => `${fmt(count)} ${count === 1 ? "row" : "rows"} checked`,
    allMatchingChecked: "All matching rows checked",
    resultsCount: (count) => `${fmt(count)} ${count === 1 ? "row" : "rows"}`,
    resultsCountLoaded: (count) => `${fmt(count)} loaded ${count === 1 ? "row" : "rows"}`,
    viewStale: "Some rows changed and may no longer match the sort or filter.",
    saveRejected: (count) => `${fmt(count)} ${count === 1 ? "row" : "rows"} not saved`,
    historyRowsNotLoaded: "Undo or redo needs rows that are not loaded yet",
    historyRowsGone: "Undo or redo skipped: the rows no longer exist",
    tooManyCells: "Too many cells. Nothing changed. Select fewer cells.",
    writeHeld: "Rows are loading. Nothing changed. Try again in a moment.",
    columnMoved: (label, position) => `${label} moved to position ${fmt(position)}`,
    columnResized: (label, width) => `${label} width ${fmt(width)} pixels`,
    clipboardTruncated: "Too many cells. Only the first rows were copied or pasted.",
    checkedRowsUnloaded: "Some checked rows are not loaded. Copy and export take only the loaded rows. Cut and clear change nothing.",
  };
}

function ioLabels(fmt: Format, locale: string): DataGridLabels["io"] {
  return {
    exportButtonAriaLabel: "Export",
    exportXlsx: "Export as Excel (.xlsx)",
    exportCsv: "Export as CSV",
    exportAllXlsx: "Export all rows as Excel (.xlsx)",
    exportAllCsv: "Export all rows as CSV",
    exportCancel: "Cancel export",
    exportCancelled: "Export cancelled",
    exportFailed: "Export failed",
    exportDone: (rowCount, truncated) => `${fmt(rowCount)} ${rowCount === 1 ? "row" : "rows"} exported${truncated ? ", file is incomplete: a limit stopped the export" : ""}`,
    importButton: "Import",
    importDialogTitle: "Import file",
    importDialogDescription: "Choose a CSV or Excel file, then map its columns to the grid.",
    chooseFile: "Choose file",
    maxFileSize: (bytes) => `up to ${formatFileSize(bytes, locale)}`,
    emptyDropzoneCaption: (maxSize) => `No file chosen — ${maxSize}`,
    dropzoneDescription: (types, maxSize) => (types.length === 0 ? `All file types accepted — ${maxSize}` : `Accepted types: ${types.join(", ")} — ${maxSize}`),
    replaceFile: "Drop or click to replace",
    columnFallback: (index) => `Column ${fmt(index)}`,
    delimiter: "Delimiter",
    delimiterComma: "Comma (,)",
    delimiterSemicolon: "Semicolon (;)",
    delimiterTab: "Tab",
    delimiterPipe: "Pipe (|)",
    hasHeaderRow: "First row is a header",
    mapColumns: "Map columns",
    mapColumnsHint: "Each grid column can only be mapped from one source column.",
    mapColumnAriaLabel: (importColumn) => `Map "${importColumn}" to grid column`,
    skipColumn: "— Skip —",
    skipColumnQuick: "Skip column",
    preview: "Preview",
    previewTruncated: (shown, total) => `Showing ${fmt(shown)} of ${fmt(total)} rows`,
    sheet: "Sheet",
    import: "Import",
    cancel: "Cancel",
    close: "Close",
    errorParseFailed: "Could not read this file.",
    errorNoRows: "No rows found in this file.",
    errorUnsupportedFile: "Unsupported file type — choose a .csv, .tsv, .xlsx, or .xls file.",
    errorUnsupportedExcelFormat: "This Excel format can't be imported — save the file as .xlsx and try again.",
    errorFileTooLarge: "This file is too large to import.",
    errorPartTooLarge: "A part of this file is too large to read safely. Save a smaller file, or ask the app owner to raise the import limit.",
    errorTooManyCells: "This file has too many rows or columns to import.",
    importRejectedCells: (count) => `${fmt(count)} cell${count === 1 ? "" : "s"} failed validation and ${count === 1 ? "was" : "were"} left empty.`,
    importNeedsOnImport: "Import is not available: this grid loads its rows from a server.",
    importReadOnly: "Import is not available: this grid is read-only.",
    importMergeFailed: "The import could not be completed. Try again.",
    importFailedWithMessage: (message) => `The import failed: ${message}`,
    importBuildFailed: "The rows could not be prepared for import. Check the file and try again.",
    printButtonAriaLabel: "Print",
    printFailed: "Print failed",
    printTruncated: (printed, total) => `Printed ${fmt(printed)} of ${fmt(total)} rows`,
    printTruncatedSource: (printed) => `Printed the first ${fmt(printed)} rows`,
    checkStepTitle: "Review before importing",
    checkSummary: ({ refused, created, updated, skipped }) =>
      [`${fmt(refused)} row${refused === 1 ? "" : "s"} refused`, created !== undefined && `${fmt(created)} new`, updated !== undefined && `${fmt(updated)} updated`, skipped !== undefined && `${fmt(skipped)} skipped`].filter(Boolean).join(", ") + ".",
    checkAndMore: (count) => `and ${fmt(count)} more`,
    checkFailed: "The rows could not be checked. Try again.",
    checkRowHeading: "Row",
    checkColumnHeading: "Column",
    checkMessageHeading: "Message",
    importAnyway: "Import anyway",
    back: "Back",
  };
}

function paginationLabels(fmt: Format): DataGridLabels["pagination"] {
  return {
    firstPage: "First page",
    previousPage: "Previous page",
    nextPage: "Next page",
    lastPage: "Last page",
    pageAriaLabel: (page) => `Go to page ${fmt(page)}`,
    pageSizeAriaLabel: "Rows per page",
    pageSizeOption: (size) => `${fmt(size)} / page`,
    range: (from, to, totalRowCount) => `${fmt(from)}–${fmt(to)} of ${fmt(totalRowCount)}`,
    rangeEmpty: "0 of 0",
    rangeGroups: (from, to, totalGroups) => `${fmt(from)}–${fmt(to)} of ${fmt(totalGroups)} ${totalGroups === 1 ? "group" : "groups"}`,
    pageSizeGroupsAriaLabel: "Groups per page",
    rangeRoots: (from, to, totalRoots) => `${fmt(from)}–${fmt(to)} of ${fmt(totalRoots)} top-level ${totalRoots === 1 ? "row" : "rows"}`,
    pageSizeRootsAriaLabel: "Top-level rows per page",
    rangeUnknown: (page) => `Page ${fmt(page)}`,
  };
}

function statusBarLabels(fmt: Format): DataGridLabels["statusBar"] {
  return {
    count: "Count",
    sum: "Sum",
    avg: "Avg",
    min: "Min",
    max: "Max",
    approximate: (count) => `From the first ${fmt(count)} cells`,
    approximateUnloaded: "From the loaded rows only",
    hiddenChecked: (count) => `(plus ${fmt(count)} hidden checked ${count === 1 ? "row" : "rows"})`,
    hiddenCheckedOnly: (count) => `${fmt(count)} hidden checked ${count === 1 ? "row" : "rows"}`,
    pageSelected: (count) => `All ${fmt(count)} on this page are selected.`,
    selectAllMatching: (total) => (total === null ? "Select all matching" : `Select all ${fmt(total)} matching`),
    allSelected: (count) => (count === null ? "All matching rows are selected." : `All ${fmt(count)} selected.`),
    clearSelection: "Clear selection",
  };
}

function viewsLabels(fmt: Format): DataGridLabels["views"] {
  return {
    views: "Views",
    modified: "Modified",
    loading: "Loading views…",
    empty: "No saved views yet.",
    loadFailed: "Saved views could not be loaded.",
    saveFailed: "Your last change could not be saved.",
    limit: (max) => `The limit of ${fmt(max)} views is reached.`,
    overLimit: (part) =>
      ({
        sorts: "The sorts are over the view limit of 64. Remove one to save the view.",
        filters: "The filters are over a view limit: 64 filters, 16 groups, 1,000 characters in a value, or 1,000 entries in a value list. A filter value that does not fit its operator also counts. Remove or shorten them to save the view.",
        search: "The search text is over the view limit of 500 characters. Shorten it to save the view.",
        layout: "The column layout is over a view limit: a column wider than 10,000 px or a layout list over 1,000 entries. Reset the layout to save the view.",
      })[part],
    importedName: "Imported view",
    retry: "Retry",
    setDefault: (name) => `Use ${name} as the default view`,
    unsetDefault: (name) => `Stop using ${name} as the default view`,
    rename: (name) => `Rename ${name}`,
    delete: (name) => `Delete ${name}`,
    confirmDelete: (name) => `Confirm delete ${name}`,
    newViewName: "View name",
    saveNew: "Save as new view",
    updateActive: (name) => `Update ${name}`,
    confirmRename: "Save name",
    cancel: "Cancel",
    fileLabel: "View as JSON",
    exportView: "Export active view",
    importView: "Import view",
    saved: (name) => `Saved view ${name}`,
    updated: (name) => `Updated view ${name}`,
    renamed: (name) => `Renamed to ${name}`,
    deleted: (name) => `Deleted view ${name}`,
    applied: (name) => `Applied view ${name}`,
    imported: (name, dropped) => (dropped > 0 ? `Imported view ${name}. Left out because they do not fit this grid: ${fmt(dropped)}.` : `Imported view ${name}`),
    exported: "Exported the active view as JSON below",
    exportTooLarge: "This view is too large to export as text.",
    importFailed: (reason) =>
      reason === "too-large" ? "The text is too long to be a view." : reason === "limit" ? "The view limit is reached." : reason === "loading" ? "Views are still loading." : "The text is not a valid view.",
  };
}

function findReplaceLabels(fmt: Format): DataGridLabels["findReplace"] {
  return {
    dialogLabel: "Find and replace",
    findLabel: "Find",
    replaceLabel: "Replace with",
    matchCase: "Match case",
    wholeCell: "Whole cell",
    previous: "Previous match",
    next: "Next match",
    previousTitle: "Previous match (Shift+Enter)",
    nextTitle: "Next match (Enter)",
    replace: "Replace",
    replaceAll: "Replace all",
    toggleReplace: "Toggle replace",
    close: "Close",
    noMatches: "No results",
    typeToSearch: "Type to search",
    position: (index, total, capped) => `${fmt(index)} of ${fmt(total)}${capped ? "+" : ""} ${total === 1 && !capped ? "cell" : "cells"}`,
    replaced: (replaced, skipped) => (skipped > 0 ? `${fmt(replaced)} replaced, ${fmt(skipped)} skipped` : `${fmt(replaced)} replaced`),
    moreRemain: "More matches remain. Run Replace all again.",
    closedParentMatches: "Matches under closed parents stay unchanged.",
    replacedAndMore: (replacedText, moreRemainText) => `${replacedText}. ${moreRemainText}`,
    validating: "Validating…",
    scopeLoadedRows: "Searches loaded rows only",
    scopeResult: "Searches every row of the result",
    resultRows: (total) => `${fmt(total)} ${total === 1 ? "row" : "rows"} match`,
    replaceLoadedRows: "Replace all changes loaded rows only",
    replaceCancelled: "Replace cancelled",
  };
}

/** The default labels in English; every number in a label is formatted with `locale`. */
export function buildDefaultLabels(locale: string): DataGridLabels {
  const fmt = (value: number): string => value.toLocaleString(locale);
  return {
    toolbar: toolbarLabels(fmt),
    sort: sortLabels(fmt),
    filterOperators: filterOperatorsLabels(),
    contextMenu: contextMenuLabels(),
    keybindings: keybindingsLabels(),
    grouping: groupingLabels(fmt),
    detail: detailLabels(),
    pivot: pivotLabels(fmt),
    markers: markersLabels(fmt),
    grid: gridLabels(fmt),
    io: ioLabels(fmt, locale),
    pagination: paginationLabels(fmt),
    statusBar: statusBarLabels(fmt),
    views: viewsLabels(fmt),
    findReplace: findReplaceLabels(fmt),
  };
}
