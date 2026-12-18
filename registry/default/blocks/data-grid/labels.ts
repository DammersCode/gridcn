/**
 * i18n via a typed labels object: nearly every user-facing string across core + add-ons lives here with
 * English defaults. Consumers pass a `labels` prop (deep-merged over {@link DEFAULT_LABELS}) to
 * `DataGridProvider`; no i18n library dependency — wiring translated strings into
 * `DEFAULT_LABELS`'s shape is the consumer's job.
 */

import type { GridAction } from "./types";
import { buildDefaultLabels } from "./label-defaults";
import { isRecord } from "./lib/typed";
import type { DataGridCommentsLabels } from "./labels-comments";
import type { DataGridColumnActionsLabels, DataGridHeaderEndLabels, DataGridSpareRowLabels } from "./labels-spreadsheet";

export type { DataGridCommentsLabels } from "./labels-comments";
export type { DataGridColumnActionsLabels, DataGridHeaderEndLabels, DataGridSpareRowLabels } from "./labels-spreadsheet";

/** Toolbar add-on strings: quick-search, filter menu, columns menu. */
export type DataGridToolbarLabels = {
  /** Accessible name of the toolbar frame when it gets no `aria-label`. */
  toolbarAriaLabel: string;
  searchPlaceholder: string;
  searchAriaLabel: string;
  searchPreviousMatch: string;
  searchNextMatch: string;
  /** e.g. "3/17". */
  searchMatches: (current: number, total: number) => string;
  /** e.g. "3/1000+" when more than 1,000 cells match. */
  searchMatchesCapped: (current: number) => string;
  /** No search performed yet / zero matches ("0/0"). */
  searchNoMatches: string;
  filter: string;
  filterAriaLabel: string;
  filterColumnAriaLabel: string;
  filterOperatorAriaLabel: string;
  filterValuePlaceholder: string;
  filterValueAriaLabel: string;
  /** Trigger text for the `isAnyOf` multi-choice input; `count` is how many choices are selected. */
  filterValueAnyOfSummary: (count: number) => string;
  /** Option text for a `checkbox`-column filter's value select. Also the checkbox text in group rows, tree labels, filter value lists, and display export. */
  filterValueTrue: string;
  filterValueFalse: string;
  /** aria-label for the `isBetween` range's minimum-value input. */
  filterValueFromAriaLabel: string;
  /** aria-label for the `isBetween` range's maximum-value input. */
  filterValueToAriaLabel: string;
  removeFilterAriaLabel: string;
  /** aria-label for a filter row's drag handle (also moved via ArrowUp/ArrowDown while focused). */
  reorderFilterAriaLabel: string;
  /** Polite live-region announcement after a filter row moves; `column` is the filter's column label, `position`/`total` are 1-based. */
  filterReorderAnnouncement: (column: string, position: number, total: number) => string;
  addFilter: string;
  clearFilters: string;
  /** Visible text of the "Add filter" button in the filter popover title row; `addFilter` stays its accessible name. */
  addFilterShort: string;
  /** Visible text of the "Add group" button; `addFilterGroup` stays its accessible name. */
  addFilterGroupShort: string;
  /** Visible text of the "Clear all" button; `clearFilters` stays its accessible name. */
  clearFiltersShort: string;
  noFiltersApplied: string;
  /** Static "Where" label shown in the first filter row's join cell. */
  filterWhere: string;
  addFilterGroup: string;
  removeFilterGroupAriaLabel: string;
  /** Name of a filter group in the reorder announcement. */
  filterGroupName: string;
  /** aria-label of the connector select, shown on the second node of a list; it sets the join of the whole list. `position` is the 1-based node position, `group` the dotted 1-based group path such as "1.2", `""` for the top level. */
  filterGroupJoinAriaLabel: (position: number, group: string) => string;
  /** "and" option of the connector select; also the text on later nodes of an "and" list. */
  filterConnectorAnd: string;
  /** "or" option of the connector select; also the text on later nodes of an "or" list. */
  filterConnectorOr: string;
  /** Summary on the left of the header of an "or" group. */
  filterGroupAny: string;
  /** Summary on the left of the header of an "and" group. */
  filterGroupAll: string;
  /** Summary on the left of the header of a negated "or" group. */
  filterGroupNone: string;
  /** Summary on the left of the header of a negated "and" group. */
  filterGroupNotAll: string;
  /** Visible text of the "Not" toggle in the header of a filter group. */
  filterGroupNot: string;
  /** aria-label of the "Not" toggle; the toggle sets `aria-pressed` while the group is negated. */
  filterGroupNotAriaLabel: string;
  columns: string;
  columnsAriaLabel: string;
  /** aria-label of the header filter button; `filtered` is true while the column has any filter, including a condition filter. */
  headerFilterAriaLabel: (column: string, filtered: boolean) => string;
  headerFilterSearchPlaceholder: string;
  /** Status line under the search; `selected` of the `total` listed values are checked. */
  headerFilterSelectedCount: (selected: number, total: number) => string;
  /** Label of the value for empty cells. */
  headerFilterBlanks: string;
  /** Hint on a hidden column in the columns menu while a filter or sort still applies to it. */
  columnsMenuActiveHint: string;
  /** Heading of a nested column group in the columns menu: the group names from the outermost in. */
  columnGroupPath: (names: readonly string[]) => string;
  /** Status line when the value list holds only the first `count` values: the grid's limit or a `fetchFilterValues` answer with `truncated: true`. */
  headerFilterCapped: (count: number) => string;
  headerFilterLoadedRowsOnly: string;
  headerFilterLoading: string;
  headerFilterError: string;
  /** Shown when the column also has filter rows inside a group; Clear removes those too. */
  headerFilterGroupRows: string;
  /** Shown when the selection would store more than `max` entries. */
  headerFilterTooManySelected: (max: number) => string;
  headerFilterSelectAll: string;
  headerFilterApply: string;
  headerFilterClear: string;
};

/** Sort-list add-on strings (`data-grid-sort-list`): toolbar sort button + popover of applied sorts. */
export type DataGridSortLabels = {
  sort: string;
  sortAriaLabel: string;
  columnAriaLabel: string;
  directionAriaLabel: string;
  ascending: string;
  descending: string;
  removeSortAriaLabel: string;
  /** aria-label for a sort row's drag handle (also moved via ArrowUp/ArrowDown while focused). */
  reorderSortAriaLabel: string;
  /** Polite live-region announcement after a sort row moves; `column` is the sort's column label, `position`/`total` are 1-based. */
  sortReorderAnnouncement: (column: string, position: number, total: number) => string;
  addSort: string;
  clearSorts: string;
  noSortsApplied: string;
};

/** Per-column filter operator display names (toolbar filter menu's operator `<Select>`). */
export type DataGridFilterOperatorLabels = {
  contains: string;
  notContains: string;
  equals: string;
  notEquals: string;
  startsWith: string;
  endsWith: string;
  empty: string;
  notEmpty: string;
  gt: string;
  gte: string;
  lt: string;
  lte: string;
  isBetween: string;
  isAnyOf: string;
  isNoneOf: string;
  /** The text of a custom operator, by its `id`; wins over the operator's own `label`. */
  [customOperator: string]: string;
};

/** Cell/header right-click context menu + header dropdown menu strings (shared verbatim between the two surfaces). */
export type DataGridContextMenuLabels = {
  cut: string;
  copy: string;
  paste: string;
  /** Tooltip shown on a blocked paste item (no clipboard-read permission granted). A function receives the platform modifier name ("Ctrl" or "⌘"). */
  pasteBlocked: string | ((modifier: string) => string);
  /** Tooltip of a disabled row item while the grid is read-only. */
  rowActionReadOnly: string;
  /** Tooltip of a disabled row item while only hidden rows are checked. */
  rowActionHiddenChecked: string;
  /** Tooltip of a disabled row item while "all matching" rows are checked. */
  rowActionAllMatching: string;
  /** Tooltip shown on Cut and Copy after the clipboard write failed (no clipboard-write permission, or no secure context). */
  clipboardFailed: string | ((modifier: string) => string);
  clearContents: string;
  fillDown: string;
  fillRight: string;
  insertRowAbove: string;
  insertRowBelow: string;
  duplicateRows: (count: number) => string;
  deleteRows: (count: number) => string;
  sortAsc: string;
  sortDesc: string;
  clearSort: string;
  /** Menu item that pins a column to the start side (`pin: "start"`). */
  pinStart: string;
  /** Menu item that pins a column to the end side (`pin: "end"`). */
  pinEnd: string;
  unpin: string;
  hideColumn: string;
  autosize: string;
  /** "Autosize all columns" — sizes every visible resizable column to its content. */
  autosizeAll: string;
  /** Menu item that moves the column one place toward the start side, within its pin zone. */
  moveTowardStart: string;
  /** Menu item that moves the column one place toward the end side, within its pin zone. */
  moveTowardEnd: string;
  /** Menu item that makes the column one step wider. */
  widenColumn: string;
  /** Menu item that makes the column one step narrower. */
  narrowColumn: string;
  /** aria-label for the per-column header dropdown's ghost chevron trigger; `column` is the header text. */
  columnMenuAriaLabel: (column: string) => string;
};

/** Keybindings-dialog add-on strings: title/description + the section headings and native-clipboard rows. */
export type DataGridKeybindingsLabels = {
  title: string;
  /** Accessible name of the X button that closes the dialog. */
  close: string;
  description: string;
  categories: {
    navigation: string;
    selection: string;
    editing: string;
    clipboardFill: string;
    history: string;
    other: string;
  };
  /** Native browser clipboard shortcuts listed alongside the keymap (not GridActions). */
  nativeCopy: string;
  nativeCut: string;
  nativePaste: string;
  /** Per-`GridAction` row label shown in the dialog; consumer-added actions absent here fall back to a humanized action name. */
  actions: Partial<Record<GridAction | (string & {}), string>>;
  /** Shown key names by their English name, for the shortcut dialog, the context menu, and the clipboard hints: `Ctrl`, `Shift`, `Alt`, `Space`, `Enter`, `Escape`, `Backspace`, `Delete`, `Home`, `End`, `PageUp`, `PageDown`, or any other key of a binding. A missing key shows its English name; the macOS glyphs and the arrows stay. */
  keys: Partial<Record<string, string>>;
};

/** Row-grouping strings: the group row and tree parent toggle, the menu items, and the announcements. */
export type DataGridGroupingLabels = {
  /** Menu item that groups the rows by `column`. */
  groupBy: (column: string) => string;
  /** Menu item that removes `column` from the group columns. */
  ungroup: (column: string) => string;
  /** Accessible name of the toggle on a closed group row or tree parent; `label` is the group's label or the parent's tree column text. A failed server tree parent takes `retryLoad`. */
  expand: (label: string) => string;
  /** Accessible name of the toggle on an open group row or tree parent. A failed server tree parent takes `retryLoad`. */
  collapse: (label: string) => string;
  expandAll: string;
  collapseAll: string;
  /** Cell menu item of a tree parent that opens every parent. */
  expandAllRows: string;
  /** Cell menu item of a tree parent that closes every parent. */
  collapseAllRows: string;
  /** Announcement when the rows of a server group or the children of a server tree parent fail to load; `label` names the group or the parent. */
  loadFailed: (label: string) => string;
  /** The `label` of `loadFailed` when more than three parents failed at once: `names` lists the first three in the grid `locale`, `count` is the rest. */
  loadFailedMore: (names: string, count: number) => string;
  /** Accessible name and title of the toggle on a server tree parent whose children failed to load; pressing it asks again. */
  retryLoad: (label: string) => string;
  /** Description of the disabled toggle of a tree parent that a filter or search holds open. */
  heldOpen: string;
  /** Label of the group that holds the rows without a value. */
  empty: string;
  /** Name of a group in announcements, such as "Role: Admin"; `column` is the column label, `label` the group label. */
  groupName: (column: string, label: string) => string;
  /** Text of a group row, such as "Role: Admin (34)"; `count` is the rows of the group. */
  rowLabel: (column: string, label: string, count: number) => string;
  /** Polite announcement after a group or tree parent opens; `count` is the rows of the group or the children of the parent. */
  expanded: (label: string, count: number) => string;
  /** Polite announcement after a server tree parent opens whose child count is not known yet. */
  expandedUncounted: (label: string) => string;
  /** Polite announcement after a group or tree parent closes. */
  collapsed: (label: string) => string;
  /** Announcement when a group, tree parent, or detail row stays closed because the expanded state names 10,000 ids. */
  tooManyOpen: string;
};

/** Detail row strings: the toggle, the region name, the error text, and the announcements; `label` names the row. */
export type DataGridDetailLabels = {
  /** Accessible name of the toggle on a row whose detail row is closed. */
  expand: (label: string) => string;
  /** Accessible name of the toggle on a row whose detail row is open. */
  collapse: (label: string) => string;
  /** Accessible name of the detail row. */
  panel: (label: string) => string;
  /** Text of a detail row whose `renderDetail` threw. */
  error: string;
  /** Live-region announcement after a detail row opens. */
  opened: (label: string) => string;
  /** Live-region announcement after a detail row closes. */
  closed: (label: string) => string;
};

/** Pivot strings: the headers of the generated columns, the note on cut columns, the menu items, and the sort list name. */
export type DataGridPivotLabels = {
  /** Header of the empty pivot key. */
  empty: string;
  /** Header of one value, such as "Sum of Amount"; `column` is the value column's label. */
  value: (reducer: "sum" | "avg" | "min" | "max" | "count", column: string) => string;
  /** Accessible name of one generated column, such as "2025, Sum of Amount". */
  columnName: (key: string, value: string) => string;
  /** Note below the grid when the server or the grid cut `count` generated columns. */
  moreColumns: (count: number) => string;
  /** Header menu item that pivots by `column`. */
  pivotBy: (column: string) => string;
  /** Header menu item that turns the pivot off. */
  turnOff: string;
  /** Sort list name of the pivot column, whose sort orders the generated columns. */
  sortColumn: (column: string) => string;
};

/** Row-marker column strings (select-all header checkbox, per-row checkbox, reorder handle). */
export type DataGridMarkerLabels = {
  /** Accessible name of the marker column header. */
  columnHeader: string;
  selectAll: string;
  /** `rowNumber` is 1-based (matches the visible row-number marker). */
  selectRow: (rowNumber: number) => string;
  /** aria-label for the reorder-mode marker handle; `rowNumber` is 1-based. */
  reorderRow: (rowNumber: number) => string;
  /**
   * Polite live-region announcement after a row move; `rowNumber` is the moved row's 1-based number BEFORE the move,
   * `position` its 1-based number after it, and `total` the row count. On a paged grid all three count the rows of the shown page, like the row-number marker.
   */
  reorderAnnouncement: (rowNumber: number, position: number, total: number) => string;
  /** Polite live-region announcement after several rows move as a block; `position` is the 1-based number of the block's first row after the move. Numbers count page rows on a paged grid. */
  reorderRowsAnnouncement: (count: number, position: number, total: number) => string;
  /** Tooltip of the disabled drag handle and the live-region text of a skipped move: a sort, filter, `groupBy`, or tree sets the row order. */
  moveBlockedViewOrdered: string;
  /** Tooltip and live-region text while the server lays out the groups. */
  moveBlockedServerGroups: string;
  /** Live-region text of a move skipped while scroll mode holds unloaded rows. */
  moveBlockedUnloadedRows: string;
  /** Tooltip and live-region text in a `readOnly` grid. */
  moveBlockedReadOnly: string;
};

/** Core grid strings not owned by a specific add-on. */
export type DataGridGridLabels = {
  /** Accessible name of a grid that sets neither `aria-label` nor `aria-labelledby`. */
  gridName: string;
  /** Shown when the source has no rows and nothing filters; the `emptyState` prop on `DataGridRoot`, when provided, wins over this default. */
  emptyState: string;
  /** Shown instead of `emptyState` when a filter or a server search leaves zero rows. */
  noResults: string;
  /** The built-in error state of `DataGridRoot` (`error`). */
  errorState: string;
  /** The Retry button of the built-in error state. */
  errorRetry: string;
  /** The `onError` message of a failed `useDataGridServerAggregate` request (`aggregate-failed`). */
  aggregateFailed: string;
  /** The `onError` message when a cell type's `resolveTexts` rejects and the paste stops (`paste-resolve-failed`), such as the `resolveLabels` of a lookup column. */
  pasteResolveFailed: string;
  /** Text of a cell whose `renderCell`, or the `Cell` or `Editor` of its cell type, threw during a render. */
  cellRenderError: string;
  /** Error of an editor whose typed text the cell type cannot read, and the `onValidationError` message of a pasted or filled cell that `fromText` refuses; a `rejectText(message)` in `fromText` gives its `message` instead. */
  editorTextRejected: string;
  /** Validation message of a `longText` cell over its `maxLength`; receives the maximum. */
  longTextTooLong: (max: number) => string;
  /** Error of a cell whose Standard Schema `validate` reports issues: one entry per issue, `path` empty without one. */
  validationIssues: (issues: readonly { path: string; message: string }[]) => string;
  /** Error of an edit, and the `onValidationError` message of a pasted, filled, deleted, or cut cell, whose value gives the row an id that another row holds. An `updateCells` patch skips with the reason `"id-taken"`. */
  rowIdTaken: string;
  /** The message of `unique()` without its own `message`. */
  notUnique: string;
  /** Text of a whole number that stands alone: a row number, the filter and sort count badges, and a sort priority. The default writes the digits of the grid locale without group separators. */
  number: (value: number) => string;
  /** Label of the screen reader progress element that the grid renders while `loading` is true. The skeleton and the bar are `aria-hidden`. */
  loading: string;
  /** Placeholder for the date editor's typed input (default hints the ISO `yyyy-mm-dd` format). */
  datePlaceholder: string;
  /** aria-label for the date editor's calendar toggle button (`calendarTrigger`). */
  dateCalendarAriaLabel: string;
  /** Name of the previous-month button of the `date` and `dateTime` calendars. Month, weekday, and day names follow the grid `locale`, or the column `locale`. */
  calendarPreviousMonth: string;
  /** Name of the next-month button of the `date` and `dateTime` calendars. */
  calendarNextMonth: string;
  /** Name of a day button of the `date` and `dateTime` calendars; `day` is the full date in the calendar's locale. */
  calendarDay: (day: string, state: { today: boolean; selected: boolean }) => string;
  /** Polite live-region announcement after the checked rows change; `count` is the new number of checked rows. */
  rowsChecked: (count: number) => string;
  /** Live-region text after "select all matching" when the size of the result is unknown. */
  allMatchingChecked: string;
  /** Polite live-region announcement after a filter or sort commit or the end of a load (`announceResults`); `count` is the view's row count, and a count of 0 reads `noResults`. */
  resultsCount: (count: number) => string;
  /** Result announcement when the source is lazy: `count` is the loaded rows in the view, so the text says so. */
  resultsCountLoaded: (count: number) => string;
  /** Polite live-region announcement when the view turns stale: a push changed a value that the sort or filter reads (at most once per 30 seconds). */
  viewStale: string;
  /** Live-region text after a save refused rows; `count` is the number of refused rows. */
  saveRejected: (count: number) => string;
  /** Live-region text when an undo or redo step needs rows that a lazy source has not loaded yet. */
  historyRowsNotLoaded: string;
  /** Live-region text when an undo or redo step is skipped because its rows no longer exist. */
  historyRowsGone: string;
  /** Live-region text when an undo or redo step is skipped because it gives a row an id that another row holds. */
  historyIdTaken: string;
  /** Live-region text when a Delete or a fill covers more cells than `maxWriteCells` and changes nothing. */
  tooManyCells: string;
  /** Live-region text when a fill changes nothing because the server hook holds the rows of the previous spec. */
  writeHeld: string;
  /** Live-region text after a key moves a column; `position` is its new 1-based place among the visible columns. */
  columnMoved: (label: string, position: number) => string;
  /** Live-region text after a key resizes a column; `width` is the new width in px. */
  columnResized: (label: string, width: number) => string;
  /** Live-region text when a copy or a paste covers more cells than `maxWriteCells` and keeps only the first rows. */
  clipboardTruncated: string;
  /** Live-region text when a checked server tree row has unloaded descendants: copy and export take the loaded rows, and cut and clear change nothing. */
  checkedRowsUnloaded: string;
};

/** Import/export add-on strings (`data-grid-io`): export dropdown + import dialog. */
export type DataGridIOLabels = {
  exportButtonAriaLabel: string;
  exportXlsx: string;
  exportCsv: string;
  exportAllXlsx: string;
  exportAllCsv: string;
  exportCancel: string;
  exportCancelled: string;
  exportFailed: string;
  exportDone: (rowCount: number, truncated: boolean) => string;
  importButton: string;
  importDialogTitle: string;
  importDialogDescription: string;
  chooseFile: string;
  /** Size limit in the empty drop zone caption; `bytes` is the import's `maxFileBytes`. */
  maxFileSize: (bytes: number) => string;
  /** Caption of the empty import drop zone; `maxSize` is the `maxFileSize` text. */
  emptyDropzoneCaption: (maxSize: string) => string;
  /** Screen-reader description of the drop zone; `types` lists the accepted extensions and `maxSize` is the `maxFileSize` text. */
  dropzoneDescription: (types: readonly string[], maxSize: string) => string;
  /** Caption on the compact drop zone shown once a file is already chosen, in the column-mapping step. */
  replaceFile: string;
  /** Fallback column header in the mapping table when "First row is a header" is unchecked; `index` is 1-based. */
  columnFallback: (index: number) => string;
  delimiter: string;
  delimiterComma: string;
  delimiterSemicolon: string;
  delimiterTab: string;
  delimiterPipe: string;
  hasHeaderRow: string;
  mapColumns: string;
  /** One-line hint under the mapping grid explaining why mapped columns disappear from other selects. */
  mapColumnsHint: string;
  mapColumnAriaLabel: (importColumn: string) => string;
  skipColumn: string;
  /** aria-label for the per-row quick-skip (X) button next to the mapping Select. */
  skipColumnQuick: string;
  preview: string;
  previewTruncated: (shown: number, total: number) => string;
  /** Label of the sheet picker shown when an imported workbook has more than one sheet. */
  sheet: string;
  import: string;
  cancel: string;
  /** Footer button of the import dialog once the rows are written and the build cleared cells. */
  close: string;
  errorParseFailed: string;
  errorNoRows: string;
  errorUnsupportedFile: string;
  /** Shown for an Excel file that is neither xlsx nor Excel 97-2003 (BIFF8) xls, e.g. an HTML table or Excel 2003 XML saved as .xls. */
  errorUnsupportedExcelFormat: string;
  /** Shown when a chosen file exceeds the import size limit. */
  errorFileTooLarge: string;
  /** Shown when one part of an xlsx file (a worksheet, the shared strings) is too large to read safely; the app owner raises `importLimits.maxCells` or `maxDecompressedBytes`. */
  errorPartTooLarge: string;
  /** Shown when a file exceeds the import row, column, or cell limit. */
  errorTooManyCells: string;
  /** @deprecated Not shown: the import dialog shows `importedRows` and `valuesLeftEmpty`, which name the columns. A translation warns once in development. */
  importRejectedCells: (count: number) => string;
  /** Tooltip of the dimmed import button and message in the dialog when the grid holds a window of a server result and has no `onImport`. */
  importNeedsOnImport: string;
  /** Tooltip of the dimmed import button and message in the dialog when the grid is read-only and has no `onImport`. */
  importReadOnly: string;
  /** Shown when the `onImport` callback rejected; the dialog stays open and the import can be retried. */
  importMergeFailed: string;
  /** Shown when `onImport` rejects with an error that has a message. */
  importFailedWithMessage: (message: string) => string;
  /** Shown when a row hook, `createRow`, or a cell hook failed before `onImport` ran. */
  importBuildFailed: string;
  /** aria-label for the print toolbar button. */
  printButtonAriaLabel: string;
  /** The `onError` message of a failed print of the print button (`print-failed`). */
  printFailed: string;
  /** Note shown under the printed table when the row cap cut the output; `printed` is the table's rows, `total` the scope rows. */
  printTruncated: (printed: number, total: number) => string;
  /** Note shown under a table printed from a `source` when a limit cut the output; the total is unknown. */
  printTruncatedSource: (printed: number) => string;
  /** Title of the step that lists the rows the server refused before the import is saved. */
  checkStepTitle: string;
  /** Summary line of the check step: the refused row count and the counts the server reported. */
  checkSummary: (counts: { refused: number; created?: number | undefined; updated?: number | undefined; skipped?: number | undefined }) => string;
  /** Last line of the check step when the server refused more rows than the list shows. */
  checkAndMore: (count: number) => string;
  /** Shown when `checkImport` failed or answered in a shape the dialog does not accept; the import can be retried. */
  checkFailed: string;
  /** Column heading of the row number in the check step. */
  checkRowHeading: string;
  /** Column heading of the grid column in the check step. */
  checkColumnHeading: string;
  /** Column heading of the server's message in the check step. */
  checkMessageHeading: string;
  /** Button of the check step that saves the rows although the server refused some. */
  importAnyway: string;
  /** Button of the check step that returns to the mapping step. */
  back: string;
  /** Mapping-menu option that imports a file column as a new grid column; shown when the import has `onAddColumns`. */
  addAsNewColumn: string;
  /** Badge on a mapping column that the import skips. */
  skippedColumnBadge: string;
  /** Badge on a mapping column that the import adds as a new grid column. */
  newColumnBadge: string;
  /** Badge on a mapping column whose `count` values fail its check and import empty. */
  invalidValuesBadge: (count: number) => string;
  /** Reason on a preview cell and a column badge when the text names no choice of a choice column, such as a select. */
  notAnOption: (column: string) => string;
  /** Status line under the mapping preview, one per grid column with values that import empty; `reasons` are up to three distinct failure reasons. */
  invalidValuesSummary: (column: string, count: number, reasons: readonly string[]) => string;
  /** Hover title of a mapping column's invalid badge: its distinct failure reasons as one line. */
  invalidReasonsTitle: (reasons: readonly string[]) => string;
  /** Hover title of a preview cell whose value imports empty: the cell text and its reason. */
  invalidCellTitle: (text: string, reason: string) => string;
  /** First sentence of the import dialog's result once the rows are written and some cells were cleared. */
  importedRows: (count: number) => string;
  /** Sentence per grid column after `importedRows`: how many of its values the import cleared. */
  valuesLeftEmpty: (column: string, count: number) => string;
  /** Import error when `onAddColumns` settled and the grid still lacks some of the new columns; `columns` are their headers. */
  columnsNotAdded: (columns: readonly string[]) => string;
  /** Placeholder of an undecided mapping menu, with `mappingMode: "explicit"`. */
  chooseMapping: string;
  /** Badge on an undecided mapping column, with `mappingMode: "explicit"`. */
  notMappedBadge: string;
  /** Why Import is disabled, with `mappingMode: "explicit"`: `count` columns are still undecided. */
  columnsNotMapped: (count: number) => string;
  /** Button that sets every undecided mapping column to skip, with `mappingMode: "explicit"`. */
  skipUnmapped: string;
};

/** Pagination add-on strings (`data-grid-pagination`): footer prev/next, page numbers, page-size select, range label. */
export type DataGridPaginationLabels = {
  firstPage: string;
  previousPage: string;
  nextPage: string;
  lastPage: string;
  /** aria-label for a numbered page button; `page` is 1-based. */
  pageAriaLabel: (page: number) => string;
  /** Text of a numbered page button; `page` is 1-based. The default writes the digits of the grid locale without group separators. */
  pageNumber: (page: number) => string;
  pageSizeAriaLabel: string;
  /** Option text in the page-size select, e.g. "25 / page". */
  pageSizeOption: (size: number) => string;
  /** Footer range label, e.g. "1–25 of 240". `totalRowCount === 0` renders {@link DataGridPaginationLabels.rangeEmpty} instead. */
  range: (from: number, to: number, totalRowCount: number) => string;
  rangeEmpty: string;
  /** Footer range label of a grouped grid, e.g. "1–10 of 42 groups": a page holds top-level groups. */
  rangeGroups: (from: number, to: number, totalGroups: number) => string;
  /** aria-label of the page-size select of a grouped grid. */
  pageSizeGroupsAriaLabel: string;
  /** Footer range label of a tree, e.g. "1–10 of 42 top-level rows": a page holds roots with their open rows. */
  rangeRoots: (from: number, to: number, totalRoots: number) => string;
  /** aria-label of the page-size select of a tree. */
  pageSizeRootsAriaLabel: string;
  /** Footer range label when the server sends no row count, e.g. "Page 3". */
  rangeUnknown: (page: number) => string;
};

/** Status-bar add-on strings (`data-grid-status-bar`): aggregate labels and the capped-walk `title`. */
export type DataGridStatusBarLabels = {
  count: string;
  sum: string;
  avg: string;
  min: string;
  max: string;
  /** The tooltip on the ≈ sign and the screen reader note while the walk stopped at the cell cap; `count` is the cap. */
  approximate: (count: number) => string;
  /** The tooltip on the ≈ sign and the screen reader note while checked server tree rows are not loaded (`checkSubtree`), so the stats leave them out. */
  approximateUnloaded: string;
  /** Item beside the selection stats; `count` is the number of hidden checked rows (`checkedRowsLifetime="across-filters"`). */
  hiddenChecked: (count: number) => string;
  /** Stand-alone text when fewer than two cells are selected, so the bar has no stats to attach `hiddenChecked` to. */
  hiddenCheckedOnly: (count: number) => string;
  /** Select-all banner: every row of the page is checked and the result is larger. `count` is the rows on the page. */
  pageSelected: (count: number) => string;
  /** Select-all banner button. `total` is `null` when the size of the result is unknown. */
  selectAllMatching: (total: number | null) => string;
  /** Select-all banner after "select all matching". `count` is `null` when the size of the result is unknown. */
  allSelected: (count: number | null) => string;
  clearSelection: string;
};

/** Saved-views add-on strings (`data-grid-views`): the menu, its buttons, and its live-region messages. */
export type DataGridViewsLabels = {
  views: string;
  modified: string;
  loading: string;
  empty: string;
  loadFailed: string;
  saveFailed: string;
  /** Receives the most views a grid keeps. */
  limit: (max: number) => string;
  /** The line shown while the view state is over a limit; `part` names what is over, and `limits` holds the limits of a view. */
  overLimit: (
    part: "sorts" | "filters" | "search" | "layout",
    limits: { sorts: number; filters: number; filterGroups: number; valueLength: number; listEntries: number; searchLength: number; columnWidth: number; layoutEntries: number },
  ) => string;
  importedName: string;
  retry: string;
  setDefault: (name: string) => string;
  unsetDefault: (name: string) => string;
  rename: (name: string) => string;
  delete: (name: string) => string;
  confirmDelete: (name: string) => string;
  newViewName: string;
  saveNew: string;
  updateActive: (name: string) => string;
  confirmRename: string;
  cancel: string;
  fileLabel: string;
  exportView: string;
  importView: string;
  saved: (name: string) => string;
  updated: (name: string) => string;
  renamed: (name: string) => string;
  deleted: (name: string) => string;
  applied: (name: string) => string;
  imported: (name: string, dropped: number) => string;
  exported: string;
  exportTooLarge: string;
  importFailed: (reason: "too-large" | "invalid" | "limit" | "loading") => string;
};

/** Find-and-replace panel strings. */
export type DataGridFindReplaceLabels = {
  dialogLabel: string;
  findLabel: string;
  replaceLabel: string;
  matchCase: string;
  wholeCell: string;
  previous: string;
  next: string;
  /** Tooltip of the previous button; name the key. */
  previousTitle: string;
  /** Tooltip of the next button; name the key. */
  nextTitle: string;
  replace: string;
  replaceAll: string;
  toggleReplace: string;
  close: string;
  noMatches: string;
  /** Status line while the Find field is empty. */
  typeToSearch: string;
  /** `capped` is true while the highlight list stopped at its cap, so `total` is a lower bound. */
  position: (index: number, total: number, capped: boolean) => string;
  replaced: (replaced: number, skipped: number) => string;
  moreRemain: string;
  /** Status note after a Replace all in a tree with matches under closed parents, which it never changes. */
  closedParentMatches: string;
  /** Status line after a Replace all that left matches; joins the `replaced` text and `moreRemain` or `closedParentMatches`. */
  replacedAndMore: (replacedText: string, moreRemainText: string) => string;
  validating: string;
  scopeLoadedRows: string;
  /** Scope note under the Find field when `findScope="result"`. */
  scopeResult: string;
  /** Count line when `findScope="result"`; `total` is the size of the narrowed result. */
  resultRows: (total: number) => string;
  /** Tooltip and description of Replace all when `findScope="result"`. */
  replaceLoadedRows: string;
  /** Status line text when `processReplace` vetoed the replace or returned an unusable plan. */
  replaceCancelled: string;
};

/** Text of the `lookup` editor; each field falls back to English. */
export type DataGridLookupLabels = {
  searching: string;
  noResults: string;
  loadFailed: string;
  retry: string;
  /** Receives the missing character count. */
  typeMore: (missing: number) => string;
};

/** Text of the `multiSelect` editor and cell; each field falls back to English. */
export type DataGridMultiSelectLabels = {
  search: string;
  noResults: string;
  /** Receives the number of checked values. */
  selectedCount: (count: number) => string;
  /** The indicator after the shown chips; receives the number of values the cell hides. Default `+n`. Autosize reserves the width of the column's own `moreCount`. */
  moreCount: (count: number) => string;
  /** The last option while the search text equals no label or value (in any letter case) and the column has `onCreateChoice`; receives the trimmed search text. */
  create: (text: string) => string;
  /** Read after Backspace on an empty search removes the last value; receives its label. */
  removed: (label: string) => string;
};

/** Text of the `dateTime` editor. */
export type DataGridDateTimeLabels = {
  /** The placeholder of the typed input. Default `"yyyy-mm-dd hh:mm"`. */
  placeholder: string;
  /** The message an editor draft that does not parse shows and announces. Default `"Not a valid date and time"`. */
  invalid: string;
};

/** Every user-facing default string across core + every add-on, grouped by owning surface. */
export interface DataGridLabels {
  toolbar: DataGridToolbarLabels;
  sort: DataGridSortLabels;
  filterOperators: DataGridFilterOperatorLabels;
  contextMenu: DataGridContextMenuLabels;
  keybindings: DataGridKeybindingsLabels;
  markers: DataGridMarkerLabels;
  grouping: DataGridGroupingLabels;
  detail: DataGridDetailLabels;
  pivot: DataGridPivotLabels;
  grid: DataGridGridLabels;
  io: DataGridIOLabels;
  pagination: DataGridPaginationLabels;
  statusBar: DataGridStatusBarLabels;
  views: DataGridViewsLabels;
  findReplace: DataGridFindReplaceLabels;
  spareRow: DataGridSpareRowLabels;
  headerEnd: DataGridHeaderEndLabels;
  columnActions: DataGridColumnActionsLabels;
  /** Overrides for the comments add-on; the add-on holds the defaults. */
  comments?: Partial<DataGridCommentsLabels> | undefined;
  /** Overrides for every `lookup` column; a column's `options.labels` wins. */
  lookup?: Partial<DataGridLookupLabels> | undefined;
  /** Overrides for every `multiSelect` column; a column's `options.labels` wins. */
  multiSelect?: Partial<DataGridMultiSelectLabels> | undefined;
  /** Overrides for every `dateTime` column; a column's `options.labels` wins. */
  dateTime?: Partial<DataGridDateTimeLabels> | undefined;
}

/** English defaults — nearly every string in the shipped UI, verbatim (so adopting `labels` never changes visible copy without an explicit override). */
export const DEFAULT_LABELS: DataGridLabels = buildDefaultLabels("en-US");

const MAX_CACHED_LOCALES = 16;
const labelsByLocale = new Map<string, DataGridLabels>();

export function canonicalLocale(locale: string): string {
  try {
    return Intl.getCanonicalLocales(locale)[0] ?? "en-US";
  } catch {
    return "en-US";
  }
}

/** {@link DEFAULT_LABELS} with numbers formatted in `locale`; one object per canonical locale, the 16 most recent cached. */
export function defaultLabelsFor(locale: string): DataGridLabels {
  const key = canonicalLocale(locale);
  if (key === "en-US") return DEFAULT_LABELS;
  let labels = labelsByLocale.get(key);
  if (!labels) {
    labels = buildDefaultLabels(key);
    const oldest = labelsByLocale.keys().next();
    if (labelsByLocale.size >= MAX_CACHED_LOCALES && !oldest.done) labelsByLocale.delete(oldest.value);
    labelsByLocale.set(key, labels);
  }
  return labels;
}

/** Recursive partial override of {@link DataGridLabels}: arrays and functions are replaced wholesale, plain objects merge key-by-key. */
export type DeepPartialLabels<T = DataGridLabels> = {
  [K in keyof T]?:
    | (T[K] extends (...args: never[]) => unknown
        ? T[K]
        : T[K] extends readonly unknown[]
          ? T[K]
          : T[K] extends object
            ? DeepPartialLabels<T[K]>
            : T[K])
    | undefined;
};

/** Merges label layers left to right, skipping `undefined` values: a flat label set, or the base of a deep merge. */
export function mergeLabelLayers<T extends object>(...layers: readonly ({ [K in keyof T]?: T[K] | undefined } | undefined)[]): T {
  const result: Record<string, unknown> = {};
  for (const layer of layers) {
    if (!layer) continue;
    for (const [key, value] of Object.entries(layer)) {
      if (value !== undefined && key !== "__proto__") result[key] = value;
    }
  }
  return result as T; // the merge keeps the shape of T
}

/** `labels` with its `key` slice deep-merged with the local `labels` override of an add-on component; `labels` itself without one. */
export function withLocalLabels<K extends keyof DataGridLabels>(labels: DataGridLabels, key: K, local: DeepPartialLabels<DataGridLabels[K]> | undefined): DataGridLabels {
  return local ? { ...labels, [key]: deepMergeLabels(labels[key], local) } : labels;
}

/** Pure deep merge for label overrides: plain objects merge recursively, everything else (functions, arrays, primitives) replaces the base value wholesale. An `undefined` override value keeps the base. */
export function deepMergeLabels<T>(base: T, override: DeepPartialLabels<T> | undefined): T {
  if (!override) return base;
  if (!isRecord(base) || !isRecord(override)) return (override as T) ?? base; // a non-plain-object override stands in for T

  const overrideRecord: Record<string, unknown> = override;
  const result: Record<string, unknown> = { ...base };
  for (const key of Object.keys(overrideRecord)) {
    const overrideValue = overrideRecord[key];
    // a `__proto__` key of parsed JSON would replace the prototype of the result
    if (overrideValue === undefined || key === "__proto__") continue;
    const baseValue = base[key];
    result[key] = isRecord(baseValue) && isRecord(overrideValue) ? deepMergeLabels(baseValue, overrideValue) : overrideValue;
  }
  return result as T; // the merge keeps the shape of T
}
