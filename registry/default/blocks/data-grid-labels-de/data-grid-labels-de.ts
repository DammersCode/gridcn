import { DEFAULT_LABELS, type DataGridLabels, type DataGridLookupLabels, type DataGridMultiSelectLabels, type DataGridDateTimeLabels } from "@/registry/default/blocks/data-grid/data-grid";
import type { DataGridCommentsLabels } from "@/registry/default/blocks/data-grid/data-grid-sdk";

type Format = (value: number) => string;

const rows = (count: number): string => (count === 1 ? "Zeile" : "Zeilen");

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

function toolbarLabels(fmt: Format): DataGridLabels["toolbar"] {
  return {
    toolbarAriaLabel: "Tabellen-Symbolleiste",
    searchPlaceholder: "Suchen…",
    searchAriaLabel: "Tabelle durchsuchen",
    searchPreviousMatch: "Vorheriger Treffer",
    searchNextMatch: "Nächster Treffer",
    searchMatches: (current, total) => `${fmt(current)}/${fmt(total)}`,
    searchMatchesCapped: (current) => `${fmt(current)}/${fmt(1000)}+`,
    searchNoMatches: "0/0",
    filter: "Filter",
    filterAriaLabel: "Filter",
    filterColumnAriaLabel: "Filterspalte",
    filterOperatorAriaLabel: "Filteroperator",
    filterValuePlaceholder: "Wert",
    filterValueAriaLabel: "Filterwert",
    filterValueAnyOfSummary: (count) => (count === 0 ? "Beliebiger Wert" : `${fmt(count)} ausgewählt`),
    filterValueTrue: "wahr",
    filterValueFalse: "falsch",
    filterValueFromAriaLabel: "Filterwert von",
    filterValueToAriaLabel: "Filterwert bis",
    removeFilterAriaLabel: "Filter entfernen",
    reorderFilterAriaLabel: "Filter verschieben",
    filterReorderAnnouncement: (column, position, total) => `Filter ${column} auf Position ${fmt(position)} von ${fmt(total)} verschoben`,
    addFilter: "Filter hinzufügen",
    clearFilters: "Alle entfernen",
    addFilterShort: "Filter",
    addFilterGroupShort: "Gruppe",
    clearFiltersShort: "Entfernen",
    noFiltersApplied: "Keine Filter aktiv.",
    filterWhere: "Wo",
    addFilterGroup: "Gruppe hinzufügen",
    removeFilterGroupAriaLabel: "Gruppe entfernen",
    filterGroupName: "Gruppe",
    filterGroupJoinAriaLabel: (position, group) => (group ? `Verknüpfung von Filter ${fmt(position)} in Gruppe ${group}` : `Verknüpfung von Filter ${fmt(position)}`),
    filterConnectorAnd: "Und",
    filterConnectorOr: "Oder",
    filterGroupAny: "Mindestens eine Bedingung trifft zu…",
    filterGroupAll: "Alle Bedingungen treffen zu…",
    filterGroupNone: "Keine Bedingung trifft zu…",
    filterGroupNotAll: "Nicht alle Bedingungen treffen zu…",
    filterGroupNot: "Nicht",
    filterGroupNotAriaLabel: "Nicht: Filtergruppe umkehren",
    columns: "Spalten",
    columnsAriaLabel: "Spalten",
    headerFilterAriaLabel: (column, filtered) => (filtered ? `${column} filtern, gefiltert` : `${column} filtern`),
    headerFilterSearchPlaceholder: "Werte suchen…",
    headerFilterSelectedCount: (selected, total) => `${fmt(selected)} von ${fmt(total)} ausgewählt`,
    headerFilterBlanks: "(Leer)",
    columnsMenuActiveHint: "Gefiltert oder sortiert",
    columnGroupPath: (names) => names.join(" / "),
    headerFilterCapped: (count) => `Die ersten ${fmt(count)} Werte werden angezeigt. Zum Eingrenzen tippen.`,
    headerFilterLoadedRowsOnly: "Aus geladenen Zeilen",
    headerFilterLoading: "Werte werden geladen…",
    headerFilterError: "Werte konnten nicht geladen werden.",
    headerFilterGroupRows: "Diese Spalte hat auch Filter in einer Gruppe. Zurücksetzen entfernt auch diese.",
    headerFilterTooManySelected: (max) => `Zu viele Werte ausgewählt. Höchstens ${fmt(max)} auswählen.`,
    headerFilterSelectAll: "Alle auswählen",
    headerFilterApply: "Anwenden",
    headerFilterClear: "Zurücksetzen",
  };
}

function sortLabels(fmt: Format): DataGridLabels["sort"] {
  return {
    sort: "Sortieren",
    sortAriaLabel: "Sortierungen",
    columnAriaLabel: "Sortierspalte",
    directionAriaLabel: "Sortierrichtung",
    ascending: "Aufsteigend",
    descending: "Absteigend",
    removeSortAriaLabel: "Sortierung entfernen",
    reorderSortAriaLabel: "Sortierung verschieben",
    sortReorderAnnouncement: (column, position, total) => `Sortierung ${column} auf Position ${fmt(position)} von ${fmt(total)} verschoben`,
    addSort: "Sortierung hinzufügen",
    clearSorts: "Alle entfernen",
    noSortsApplied: "Keine Sortierung aktiv.",
  };
}

const filterOperatorsLabels: DataGridLabels["filterOperators"] = {
  contains: "enthält",
  notContains: "enthält nicht",
  equals: "ist gleich",
  notEquals: "ist ungleich",
  startsWith: "beginnt mit",
  endsWith: "endet mit",
  empty: "ist leer",
  notEmpty: "ist nicht leer",
  gt: "größer als",
  gte: "größer oder gleich",
  lt: "kleiner als",
  lte: "kleiner oder gleich",
  isBetween: "liegt zwischen",
  isAnyOf: "ist eines von",
  isNoneOf: "ist keines von",
};

const contextMenuLabels: DataGridLabels["contextMenu"] = {
  cut: "Ausschneiden",
  copy: "Kopieren",
  paste: "Einfügen",
  pasteBlocked: (modifier) => `Einfügen braucht Zugriff auf die Zwischenablage. ${modifier}+V verwenden.`,
  rowActionReadOnly: "Die Tabelle ist schreibgeschützt",
  rowActionHiddenChecked: "Nur ausgeblendete Zeilen sind markiert",
  rowActionAllMatching: "Alle passenden Zeilen sind markiert; die Sammelaktion verwenden",
  clipboardFailed: (modifier) => `Zugriff auf die Zwischenablage fehlgeschlagen. ${modifier}+C oder ${modifier}+X verwenden.`,
  clearContents: "Inhalte löschen",
  fillDown: "Nach unten ausfüllen",
  fillRight: "Nach rechts ausfüllen",
  insertRowAbove: "Zeile oberhalb einfügen",
  insertRowBelow: "Zeile unterhalb einfügen",
  duplicateRows: (count) => (count > 1 ? "Zeilen duplizieren" : "Zeile duplizieren"),
  deleteRows: (count) => (count > 1 ? "Zeilen löschen" : "Zeile löschen"),
  sortAsc: "Aufsteigend sortieren",
  sortDesc: "Absteigend sortieren",
  clearSort: "Sortierung entfernen",
  pinStart: "Am Anfang fixieren",
  pinEnd: "Am Ende fixieren",
  unpin: "Fixierung aufheben",
  hideColumn: "Spalte ausblenden",
  autosize: "Spaltenbreite automatisch anpassen",
  autosizeAll: "Alle Spaltenbreiten automatisch anpassen",
  moveTowardStart: "Nach vorne verschieben",
  moveTowardEnd: "Nach hinten verschieben",
  widenColumn: "Spalte verbreitern",
  narrowColumn: "Spalte verschmälern",
  columnMenuAriaLabel: (column) => `Spaltenmenü ${column}`,
};

const keybindingsLabels: DataGridLabels["keybindings"] = {
  title: "Tastenkombinationen",
  close: "Schließen",
  description: "Alle Tastenkombinationen dieser Tabelle.",
  categories: {
    navigation: "Navigation",
    selection: "Auswahl",
    editing: "Bearbeiten",
    clipboardFill: "Zwischenablage & Ausfüllen",
    history: "Verlauf",
    other: "Sonstiges",
  },
  nativeCopy: "Kopieren",
  nativeCut: "Ausschneiden",
  nativePaste: "Einfügen",
  keys: {
    Ctrl: "Strg",
    Shift: "Umschalt",
    Space: "Leertaste",
    Enter: "Eingabe",
    Escape: "Esc",
    Backspace: "Rücktaste",
    Delete: "Entf",
    Home: "Pos1",
    End: "Ende",
    PageUp: "Bild↑",
    PageDown: "Bild↓",
  },
  actions: {
    moveUp: "Nach oben",
    moveDown: "Nach unten",
    moveLeft: "Nach links",
    moveRight: "Nach rechts",
    moveUpKeepSelection: "Nach oben (Auswahl beibehalten)",
    moveDownKeepSelection: "Nach unten (Auswahl beibehalten)",
    moveLeftKeepSelection: "Nach links (Auswahl beibehalten)",
    moveRightKeepSelection: "Nach rechts (Auswahl beibehalten)",
    scrollActiveIntoView: "Zur aktiven Zelle scrollen",
    moveRowStart: "Zum Zeilenanfang",
    moveRowEnd: "Zum Zeilenende",
    jumpUp: "Zum Rand springen (oben)",
    jumpDown: "Zum Rand springen (unten)",
    jumpLeft: "Zum Rand springen (links)",
    jumpRight: "Zum Rand springen (rechts)",
    moveFirstCell: "Zur ersten Zelle",
    moveLastCell: "Zur letzten Zelle",
    pageUp: "Seite nach oben",
    pageDown: "Seite nach unten",
    extendUp: "Auswahl nach oben erweitern",
    extendDown: "Auswahl nach unten erweitern",
    extendLeft: "Auswahl nach links erweitern",
    extendRight: "Auswahl nach rechts erweitern",
    extendJumpUp: "Auswahl bis zum Rand erweitern (oben)",
    extendJumpDown: "Auswahl bis zum Rand erweitern (unten)",
    extendJumpLeft: "Auswahl bis zum Rand erweitern (links)",
    extendJumpRight: "Auswahl bis zum Rand erweitern (rechts)",
    extendFirstCell: "Auswahl bis zur ersten Zelle erweitern",
    extendLastCell: "Auswahl bis zur letzten Zelle erweitern",
    extendRowsToStart: "Zeilen bis zur ersten Zeile markieren",
    extendRowsToEnd: "Zeilen bis zur letzten Zeile markieren",
    extendRowsPageUp: "Zeilen eine Seite nach oben markieren",
    extendRowsPageDown: "Zeilen eine Seite nach unten markieren",
    selectRow: "Zeile auswählen",
    selectColumn: "Spalte auswählen",
    selectAll: "Alles auswählen",
    toggleRow: "Zeile markieren oder Markierung aufheben",
    toggleAllRows: "Alle Zeilen markieren oder Markierung aufheben",
    openColumnMenu: "Spaltenmenü öffnen",
    openColumnFilter: "Spaltenfilter öffnen",
    addSort: "Spalte zur Sortierung hinzufügen",
    openFind: "Suchen",
    focusSearch: "Schnellsuche",
    openFindReplace: "Suchen und ersetzen",
    openKeybindings: "Tastenkombinationen anzeigen",
    openComments: "Kommentare öffnen",
    edit: "Zelle bearbeiten",
    typeToReplace: "Tippen zum Ersetzen",
    cancel: "Auswahl aufheben",
    clearContents: "Inhalte löschen",
    insertRowBelow: "Zeile unterhalb einfügen",
    insertRowAbove: "Zeile oberhalb einfügen",
    duplicateRow: "Zeile duplizieren",
    deleteRows: "Zeile(n) löschen",
    moveRowsUp: "Zeilen nach oben verschieben",
    moveRowsDown: "Zeilen nach unten verschieben",
    moveColumnTowardStart: "Spalte nach vorne verschieben",
    moveColumnTowardEnd: "Spalte nach hinten verschieben",
    widenColumn: "Spalte verbreitern",
    narrowColumn: "Spalte verschmälern",
    fillDown: "Nach unten ausfüllen",
    fillRight: "Nach rechts ausfüllen",
    fillSeriesDown: "Datenreihe nach unten ausfüllen",
    fillSeriesRight: "Datenreihe nach rechts ausfüllen",
    undo: "Rückgängig",
    redo: "Wiederholen",
    openLink: "Link öffnen",
    openCellMenu: "Zellenmenü öffnen",
    toggleGroupRow: "Gruppe oder übergeordnete Zeile öffnen oder schließen",
    toggleDetail: "Detailzeile öffnen oder schließen",
    expandGroupRow: "Gruppe oder übergeordnete Zeile öffnen",
    collapseGroupRow: "Gruppe oder übergeordnete Zeile schließen",
  },
};

function groupingLabels(fmt: Format): DataGridLabels["grouping"] {
  return {
    groupBy: (column) => `Nach ${column} gruppieren`,
    ungroup: (column) => `Gruppierung nach ${column} aufheben`,
    expand: (label) => `${label} aufklappen`,
    collapse: (label) => `${label} zuklappen`,
    expandAll: "Alle Gruppen aufklappen",
    collapseAll: "Alle Gruppen zuklappen",
    expandAllRows: "Alle Zeilen aufklappen",
    collapseAllRows: "Alle Zeilen zuklappen",
    empty: "(leer)",
    groupName: (column, label) => `${column}: ${label}`,
    rowLabel: (column, label, count) => `${column}: ${label} (${fmt(count)})`,
    expanded: (label, count) => `${label} aufgeklappt, ${fmt(count)} ${rows(count)}`,
    expandedUncounted: (label) => `${label} aufgeklappt`,
    collapsed: (label) => `${label} zugeklappt`,
    loadFailed: (label) => `${label} konnte nicht geladen werden`,
    loadFailedMore: (names, count) => `${names} und ${fmt(count)} weitere`,
    retryLoad: (label) => `${label} erneut laden`,
    heldOpen: "Ein Filter oder eine Suche hält diese Zeile offen. Zum Schließen den Filter oder die Suche entfernen.",
    tooManyOpen: "Zu viele Zeilen zum Öffnen.",
  };
}

const detailLabels: DataGridLabels["detail"] = {
  expand: (label) => `Details von ${label} aufklappen`,
  collapse: (label) => `Details von ${label} zuklappen`,
  panel: (label) => `Details von ${label}`,
  error: "Diese Details können nicht angezeigt werden.",
  opened: (label) => `Details von ${label} geöffnet`,
  closed: (label) => `Details von ${label} geschlossen`,
};

function pivotLabels(fmt: Format): DataGridLabels["pivot"] {
  return {
    empty: "(leer)",
    value: (reducer, column) => `${{ sum: "Summe", avg: "Mittelwert", min: "Minimum", max: "Maximum", count: "Anzahl" }[reducer]} von ${column}`,
    columnName: (key, value) => `${key}, ${value}`,
    moreColumns: (count) => `+${fmt(count)} weitere ${count === 1 ? "Spalte" : "Spalten"}`,
    pivotBy: (column) => `Pivot nach ${column}`,
    turnOff: "Pivot ausschalten",
    sortColumn: (column) => `${column} (Pivot)`,
  };
}

function markersLabels(fmt: Format): DataGridLabels["markers"] {
  return {
    columnHeader: "Zeilenmarker",
    selectAll: "Alle Zeilen auswählen",
    selectRow: (rowNumber) => `Zeile ${fmt(rowNumber)} auswählen`,
    reorderRow: (rowNumber) => `Zeile ${fmt(rowNumber)} verschieben`,
    reorderAnnouncement: (rowNumber, position, total) => `Zeile ${fmt(rowNumber)} auf Position ${fmt(position)} von ${fmt(total)} verschoben`,
    reorderRowsAnnouncement: (count, position, total) => `${fmt(count)} ${rows(count)} auf Position ${fmt(position)} von ${fmt(total)} verschoben`,
    moveBlockedViewOrdered: "Zeilen lassen sich nicht verschieben, solange eine Sortierung, ein Filter oder eine Gruppierung die Reihenfolge festlegt",
    moveBlockedServerGroups: "Zeilen lassen sich nicht verschieben, solange der Server sie gruppiert",
    moveBlockedUnloadedRows: "Zeilen lassen sich nicht verschieben, solange noch Zeilen geladen werden",
    moveBlockedReadOnly: "Zeilen lassen sich in einer schreibgeschützten Tabelle nicht verschieben",
  };
}

function gridLabels(fmt: Format, digits: Format): DataGridLabels["grid"] {
  return {
    gridName: "Datentabelle",
    emptyState: "Keine Zeilen",
    noResults: "Keine Ergebnisse",
    errorState: "Zeilen konnten nicht geladen werden.",
    errorRetry: "Erneut versuchen",
    aggregateFailed: "Die Summen konnten nicht geladen werden.",
    pasteResolveFailed: "Die eingefügten Werte konnten nicht nachgeschlagen werden.",
    cellRenderError: "Dieser Wert kann nicht angezeigt werden.",
    editorTextRejected: "Dieser Wert kann nicht gelesen werden.",
    longTextTooLong: (max) => `Zu lang: höchstens ${fmt(max)} Zeichen`,
    validationIssues: (issues) => issues.map(({ path, message }) => (path ? `${path}: ${message}` : message)).join("; "),
    rowIdTaken: "Eine andere Zeile hat bereits diese ID.",
    notUnique: "Muss eindeutig sein",
    number: digits,
    loading: "Wird geladen…",
    datePlaceholder: "JJJJ-MM-TT",
    dateCalendarAriaLabel: "Kalender",
    calendarPreviousMonth: "Zum vorherigen Monat",
    calendarNextMonth: "Zum nächsten Monat",
    calendarDay: (day, { today, selected }) => `${today ? "Heute, " : ""}${day}${selected ? ", ausgewählt" : ""}`,
    rowsChecked: (count) => `${fmt(count)} ${rows(count)} markiert`,
    allMatchingChecked: "Alle passenden Zeilen markiert",
    resultsCount: (count) => `${fmt(count)} ${rows(count)}`,
    resultsCountLoaded: (count) => `${fmt(count)} geladene ${rows(count)}`,
    viewStale: "Einige Zeilen haben sich geändert und passen eventuell nicht mehr zur Sortierung oder zum Filter.",
    saveRejected: (count) => `${fmt(count)} ${rows(count)} nicht gespeichert`,
    historyRowsNotLoaded: "Rückgängig oder Wiederholen braucht Zeilen, die noch nicht geladen sind",
    historyRowsGone: "Rückgängig oder Wiederholen übersprungen: Die Zeilen existieren nicht mehr",
    historyIdTaken: "Rückgängig oder Wiederholen übersprungen: Eine andere Zeile hat diese ID",
    tooManyCells: "Zu viele Zellen. Nichts wurde geändert. Weniger Zellen auswählen.",
    writeHeld: "Zeilen werden geladen. Nichts wurde geändert. Gleich noch einmal versuchen.",
    columnMoved: (label, position) => `${label} auf Position ${fmt(position)} verschoben`,
    columnResized: (label, width) => `${label} Breite ${fmt(width)} Pixel`,
    clipboardTruncated: "Zu viele Zellen. Nur die ersten Zeilen wurden kopiert oder eingefügt.",
    checkedRowsUnloaded: "Einige markierte Zeilen sind nicht geladen. Kopieren und Exportieren nehmen nur die geladenen Zeilen. Ausschneiden und Leeren ändern nichts.",
  };
}

function ioLabels(fmt: Format, locale: string): DataGridLabels["io"] {
  return {
    exportButtonAriaLabel: "Exportieren",
    exportXlsx: "Als Excel exportieren (.xlsx)",
    exportCsv: "Als CSV exportieren",
    exportAllXlsx: "Alle Zeilen als Excel exportieren (.xlsx)",
    exportAllCsv: "Alle Zeilen als CSV exportieren",
    exportCancel: "Export abbrechen",
    exportCancelled: "Export abgebrochen",
    exportFailed: "Export fehlgeschlagen",
    exportDone: (rowCount, truncated) => `${fmt(rowCount)} ${rows(rowCount)} exportiert${truncated ? ", Datei ist unvollständig: Ein Limit hat den Export gestoppt" : ""}`,
    importButton: "Importieren",
    importDialogTitle: "Datei importieren",
    importDialogDescription: "Eine CSV- oder Excel-Datei wählen und ihre Spalten der Tabelle zuordnen.",
    chooseFile: "Datei wählen",
    maxFileSize: (bytes) => `bis ${formatFileSize(bytes, locale)}`,
    emptyDropzoneCaption: (maxSize) => `Keine Datei gewählt — ${maxSize}`,
    dropzoneDescription: (types, maxSize) => (types.length === 0 ? `Alle Dateitypen erlaubt — ${maxSize}` : `Erlaubte Typen: ${types.join(", ")} — ${maxSize}`),
    replaceFile: "Zum Ersetzen ablegen oder klicken",
    columnFallback: (index) => `Spalte ${fmt(index)}`,
    delimiter: "Trennzeichen",
    delimiterComma: "Komma (,)",
    delimiterSemicolon: "Semikolon (;)",
    delimiterTab: "Tabulator",
    delimiterPipe: "Senkrechter Strich (|)",
    hasHeaderRow: "Erste Zeile ist Kopfzeile",
    mapColumns: "Spalten zuordnen",
    mapColumnsHint: "Jeder Tabellenspalte lässt sich nur eine Quellspalte zuordnen.",
    mapColumnAriaLabel: (importColumn) => `„${importColumn}“ einer Tabellenspalte zuordnen`,
    skipColumn: "— Überspringen —",
    skipColumnQuick: "Spalte überspringen",
    preview: "Vorschau",
    previewTruncated: (shown, total) => `${fmt(shown)} von ${fmt(total)} Zeilen angezeigt`,
    sheet: "Tabellenblatt",
    import: "Importieren",
    cancel: "Abbrechen",
    close: "Schließen",
    errorParseFailed: "Diese Datei kann nicht gelesen werden.",
    errorNoRows: "Keine Zeilen in dieser Datei gefunden.",
    errorUnsupportedFile: "Dateityp nicht unterstützt — eine .csv-, .tsv-, .xlsx- oder .xls-Datei wählen.",
    errorUnsupportedExcelFormat: "Dieses Excel-Format lässt sich nicht importieren — die Datei als .xlsx speichern und erneut versuchen.",
    errorFileTooLarge: "Diese Datei ist zu groß für den Import.",
    errorPartTooLarge: "Ein Teil dieser Datei ist zu groß, um ihn sicher zu lesen. Eine kleinere Datei speichern oder den Betreiber der App bitten, das Importlimit zu erhöhen.",
    errorTooManyCells: "Diese Datei hat zu viele Zeilen oder Spalten für den Import.",
    // any other text warns as a deprecated translation, and the dialog never shows it
    importRejectedCells: DEFAULT_LABELS.io.importRejectedCells,
    importNeedsOnImport: "Import nicht verfügbar: Diese Tabelle lädt ihre Zeilen von einem Server.",
    importReadOnly: "Import nicht verfügbar: Diese Tabelle ist schreibgeschützt.",
    importMergeFailed: "Der Import konnte nicht abgeschlossen werden. Erneut versuchen.",
    importFailedWithMessage: (message) => `Der Import ist fehlgeschlagen: ${message}`,
    importBuildFailed: "Die Zeilen konnten nicht für den Import vorbereitet werden. Die Datei prüfen und erneut versuchen.",
    printButtonAriaLabel: "Drucken",
    printFailed: "Drucken fehlgeschlagen",
    printTruncated: (printed, total) => `${fmt(printed)} von ${fmt(total)} Zeilen gedruckt`,
    printTruncatedSource: (printed) => `Die ersten ${fmt(printed)} Zeilen gedruckt`,
    checkStepTitle: "Vor dem Import prüfen",
    checkSummary: ({ refused, created, updated, skipped }) =>
      [`${fmt(refused)} ${rows(refused)} abgelehnt`, created !== undefined && `${fmt(created)} neu`, updated !== undefined && `${fmt(updated)} aktualisiert`, skipped !== undefined && `${fmt(skipped)} übersprungen`].filter(Boolean).join(", ") + ".",
    checkAndMore: (count) => `und ${fmt(count)} weitere`,
    checkFailed: "Die Zeilen konnten nicht geprüft werden. Erneut versuchen.",
    checkRowHeading: "Zeile",
    checkColumnHeading: "Spalte",
    checkMessageHeading: "Meldung",
    importAnyway: "Trotzdem importieren",
    back: "Zurück",
    addAsNewColumn: "Als neue Spalte hinzufügen",
    skippedColumnBadge: "Übersprungen",
    newColumnBadge: "Neue Spalte",
    invalidValuesBadge: (count) => `${fmt(count)} ungültig`,
    notAnOption: (column) => `Keine Option von ${column}`,
    invalidValuesSummary: (column, count, reasons) =>
      `${column}: ${fmt(count)} ${count === 1 ? "Wert ist ungültig und bleibt" : "Werte sind ungültig und bleiben"} leer${reasons.length > 0 ? ` (${reasons.map((reason) => reason.replace(/\.$/, "")).join("; ")})` : ""}.`,
    invalidReasonsTitle: (reasons) => reasons.join("; "),
    invalidCellTitle: (text, reason) => `${text} — ${reason}`,
    importedRows: (count) => `${fmt(count)} ${rows(count)} importiert.`,
    valuesLeftEmpty: (column, count) => `${column}: ${fmt(count)} ${count === 1 ? "Wert blieb" : "Werte blieben"} leer.`,
    columnsNotAdded: (columns) => `Die Tabelle hat ${columns.length === 1 ? "die Spalte" : "die Spalten"} ${columns.join(", ")} nicht hinzugefügt, daher wurde nichts importiert.`,
    chooseMapping: "Wählen…",
    notMappedBadge: "Nicht zugeordnet",
    columnsNotMapped: (count) => `${fmt(count)} ${count === 1 ? "Spalte ist" : "Spalten sind"} noch nicht zugeordnet.`,
    skipUnmapped: "Nicht zugeordnete überspringen",
  };
}

function paginationLabels(fmt: Format, digits: Format): DataGridLabels["pagination"] {
  return {
    firstPage: "Erste Seite",
    previousPage: "Vorherige Seite",
    nextPage: "Nächste Seite",
    lastPage: "Letzte Seite",
    pageAriaLabel: (page) => `Zu Seite ${fmt(page)}`,
    pageNumber: (page) => digits(page),
    pageSizeAriaLabel: "Zeilen pro Seite",
    pageSizeOption: (size) => `${fmt(size)} / Seite`,
    range: (from, to, totalRowCount) => `${fmt(from)}–${fmt(to)} von ${fmt(totalRowCount)}`,
    rangeEmpty: "0 von 0",
    rangeGroups: (from, to, totalGroups) => `${fmt(from)}–${fmt(to)} von ${fmt(totalGroups)} ${totalGroups === 1 ? "Gruppe" : "Gruppen"}`,
    pageSizeGroupsAriaLabel: "Gruppen pro Seite",
    rangeRoots: (from, to, totalRoots) => `${fmt(from)}–${fmt(to)} von ${fmt(totalRoots)} ${rows(totalRoots)} der obersten Ebene`,
    pageSizeRootsAriaLabel: "Zeilen der obersten Ebene pro Seite",
    rangeUnknown: (page) => `Seite ${fmt(page)}`,
  };
}

function statusBarLabels(fmt: Format): DataGridLabels["statusBar"] {
  return {
    count: "Anzahl",
    sum: "Summe",
    avg: "Mittelwert",
    min: "Min",
    max: "Max",
    approximate: (count) => `Aus den ersten ${fmt(count)} Zellen`,
    approximateUnloaded: "Nur aus den geladenen Zeilen",
    hiddenChecked: (count) => `(plus ${fmt(count)} ausgeblendete markierte ${rows(count)})`,
    hiddenCheckedOnly: (count) => `${fmt(count)} ausgeblendete markierte ${rows(count)}`,
    pageSelected: (count) => `Alle ${fmt(count)} Zeilen dieser Seite sind ausgewählt.`,
    selectAllMatching: (total) => (total === null ? "Alle passenden auswählen" : `Alle ${fmt(total)} passenden auswählen`),
    allSelected: (count) => (count === null ? "Alle passenden Zeilen sind ausgewählt." : `Alle ${fmt(count)} ausgewählt.`),
    clearSelection: "Auswahl aufheben",
  };
}

function viewsLabels(fmt: Format): DataGridLabels["views"] {
  return {
    views: "Ansichten",
    modified: "Geändert",
    loading: "Ansichten werden geladen…",
    empty: "Noch keine gespeicherten Ansichten.",
    loadFailed: "Gespeicherte Ansichten konnten nicht geladen werden.",
    saveFailed: "Die letzte Änderung konnte nicht gespeichert werden.",
    limit: (max) => `Das Limit von ${fmt(max)} Ansichten ist erreicht.`,
    overLimit: (part, limits) =>
      ({
        sorts: `Die Sortierungen überschreiten das Ansichtslimit von ${fmt(limits.sorts)}. Zum Speichern der Ansicht eine entfernen.`,
        filters: `Die Filter überschreiten ein Ansichtslimit: ${fmt(limits.filters)} Filter, ${fmt(limits.filterGroups)} Gruppen, ${fmt(limits.valueLength)} Zeichen in einem Wert oder ${fmt(limits.listEntries)} Einträge in einer Werteliste. Ein Filterwert, der nicht zu seinem Operator passt, zählt ebenfalls. Zum Speichern der Ansicht Filter entfernen oder kürzen.`,
        search: `Der Suchtext überschreitet das Ansichtslimit von ${fmt(limits.searchLength)} Zeichen. Zum Speichern der Ansicht den Text kürzen.`,
        layout: `Das Spaltenlayout überschreitet ein Ansichtslimit: eine Spalte breiter als ${fmt(limits.columnWidth)} px oder eine Layoutliste mit mehr als ${fmt(limits.layoutEntries)} Einträgen. Zum Speichern der Ansicht das Layout zurücksetzen.`,
      })[part],
    importedName: "Importierte Ansicht",
    retry: "Erneut versuchen",
    setDefault: (name) => `${name} als Standardansicht verwenden`,
    unsetDefault: (name) => `${name} nicht mehr als Standardansicht verwenden`,
    rename: (name) => `${name} umbenennen`,
    delete: (name) => `${name} löschen`,
    confirmDelete: (name) => `Löschen von ${name} bestätigen`,
    newViewName: "Name der Ansicht",
    saveNew: "Als neue Ansicht speichern",
    updateActive: (name) => `${name} aktualisieren`,
    confirmRename: "Namen speichern",
    cancel: "Abbrechen",
    fileLabel: "Ansicht als JSON",
    exportView: "Aktive Ansicht exportieren",
    importView: "Ansicht importieren",
    saved: (name) => `Ansicht ${name} gespeichert`,
    updated: (name) => `Ansicht ${name} aktualisiert`,
    renamed: (name) => `Umbenannt in ${name}`,
    deleted: (name) => `Ansicht ${name} gelöscht`,
    applied: (name) => `Ansicht ${name} angewendet`,
    imported: (name, dropped) => (dropped > 0 ? `Ansicht ${name} importiert. Ausgelassen, weil sie nicht zu dieser Tabelle passen: ${fmt(dropped)}.` : `Ansicht ${name} importiert`),
    exported: "Die aktive Ansicht steht unten als JSON",
    exportTooLarge: "Diese Ansicht ist zu groß für den Export als Text.",
    importFailed: (reason) =>
      reason === "too-large" ? "Der Text ist zu lang für eine Ansicht." : reason === "limit" ? "Das Limit für Ansichten ist erreicht." : reason === "loading" ? "Ansichten werden noch geladen." : "Der Text ist keine gültige Ansicht.",
  };
}

function findReplaceLabels(fmt: Format): DataGridLabels["findReplace"] {
  return {
    dialogLabel: "Suchen und ersetzen",
    findLabel: "Suchen",
    replaceLabel: "Ersetzen durch",
    matchCase: "Groß-/Kleinschreibung beachten",
    wholeCell: "Gesamter Zellinhalt",
    previous: "Vorheriger Treffer",
    next: "Nächster Treffer",
    previousTitle: "Vorheriger Treffer (Umschalt+Eingabe)",
    nextTitle: "Nächster Treffer (Eingabe)",
    replace: "Ersetzen",
    replaceAll: "Alle ersetzen",
    toggleReplace: "Ersetzen ein- oder ausblenden",
    close: "Schließen",
    noMatches: "Keine Ergebnisse",
    typeToSearch: "Zum Suchen tippen",
    position: (index, total, capped) => `${fmt(index)} von ${fmt(total)}${capped ? "+" : ""} ${total === 1 && !capped ? "Zelle" : "Zellen"}`,
    replaced: (replaced, skipped) => (skipped > 0 ? `${fmt(replaced)} ersetzt, ${fmt(skipped)} übersprungen` : `${fmt(replaced)} ersetzt`),
    moreRemain: "Es gibt weitere Treffer. „Alle ersetzen“ erneut ausführen.",
    closedParentMatches: "Treffer unter geschlossenen übergeordneten Zeilen bleiben unverändert.",
    replacedAndMore: (replacedText, moreRemainText) => `${replacedText}. ${moreRemainText}`,
    validating: "Wird geprüft…",
    scopeLoadedRows: "Durchsucht nur geladene Zeilen",
    scopeResult: "Durchsucht jede Zeile des Ergebnisses",
    resultRows: (total) => `${fmt(total)} ${total === 1 ? "Zeile passt" : "Zeilen passen"}`,
    replaceLoadedRows: "„Alle ersetzen“ ändert nur geladene Zeilen",
    replaceCancelled: "Ersetzen abgebrochen",
  };
}

function commentsLabels(fmt: Format, locale: string): DataGridCommentsLabels {
  const by = (name: string): string => (name ? ` von ${name}` : "");
  const openHint = (chord: string): string => (chord ? ` Zum Öffnen ${chord} drücken.` : "");
  const comments = (count: number): string => (count === 1 ? "Kommentar" : "Kommentare");
  return {
    popover: (columnTitle, cellText) => (cellText ? `Kommentare zu ${columnTitle}: ${cellText}` : `Kommentare zu ${columnTitle}`),
    locale,
    commentList: "Kommentare",
    composer: "Kommentar schreiben",
    editComposer: "Kommentar bearbeiten",
    composerPlaceholder: "Kommentar schreiben…",
    submit: "Kommentieren",
    cancel: "Abbrechen",
    save: "Speichern",
    editAction: "Bearbeiten",
    deleteAction: "Löschen",
    confirmDeleteAction: "Löschen?",
    resolveAction: "Als erledigt markieren",
    reopenAction: "Wieder öffnen",
    edit: (name, time) => `Kommentar${by(name)} bearbeiten, ${time}`,
    remove: (name, time) => `Kommentar${by(name)} löschen, ${time}`,
    confirmRemove: (name, time) => `Löschen des Kommentars${by(name)} bestätigen, ${time}`,
    resolve: (name, time) => `Kommentar${by(name)} als erledigt markieren, ${time}`,
    reopen: (name, time) => `Kommentar${by(name)} wieder öffnen, ${time}`,
    resolved: "Erledigt",
    saving: "Wird gespeichert",
    loading: "Kommentare werden geladen…",
    loadFailed: "Kommentare konnten nicht geladen werden.",
    retry: "Erneut versuchen",
    discard: "Verwerfen",
    saveMine: "Meine Version speichern",
    changedByOther: "Von jemand anderem geändert",
    readOnlyHint: "Kommentare sind schreibgeschützt.",
    rowBusyHint: "Diese Zeile wird noch gespeichert. Gleich noch einmal versuchen.",
    refused: "Diese Aktion ist nicht erlaubt.",
    saveFailed: "Der Kommentar konnte nicht gespeichert werden.",
    counter: (used, max) => `${fmt(used)} / ${fmt(max)}`,
    menuItem: "Kommentare…",
    noComments: "Noch keine Kommentare.",
    announce: (count, unresolved, chord) => `${fmt(count)} ${comments(count)}, ${fmt(unresolved)} offen.${openHint(chord)}`,
    announceCount: (count, chord) => `${fmt(count)} ${comments(count)}.${openHint(chord)}`,
    announceAdded: (name) => (name ? `Kommentar von ${name} hinzugefügt` : "Kommentar hinzugefügt"),
    unknownAuthor: "Unbekannt",
  };
}

function lookupLabels(fmt: Format): DataGridLookupLabels {
  return {
    searching: "Wird gesucht…",
    noResults: "Keine Ergebnisse",
    loadFailed: "Optionen konnten nicht geladen werden.",
    retry: "Erneut versuchen",
    typeMore: (missing) => `Noch ${fmt(missing)} Zeichen eingeben`,
  };
}

function multiSelectLabels(fmt: Format): DataGridMultiSelectLabels {
  return {
    search: "Suchen",
    noResults: "Keine Ergebnisse",
    selectedCount: (count) => `${fmt(count)} ausgewählt`,
    moreCount: (count) => `+${fmt(count)}`,
    create: (text) => `„${text}“ erstellen`,
    removed: (label) => `${label} entfernt`,
  };
}

const dateTimeLabels: DataGridDateTimeLabels = {
  placeholder: "JJJJ-MM-TT hh:mm",
  invalid: "Kein gültiges Datum mit Uhrzeit",
};

function buildGermanLabels(locale: string): DataGridLabels {
  const numberFormat = new Intl.NumberFormat(locale);
  const fmt = (value: number): string => numberFormat.format(value);
  const digitFormat = new Intl.NumberFormat(locale, { useGrouping: false });
  const digits = (value: number): string => digitFormat.format(value);
  return {
    toolbar: toolbarLabels(fmt),
    sort: sortLabels(fmt),
    filterOperators: filterOperatorsLabels,
    contextMenu: contextMenuLabels,
    keybindings: keybindingsLabels,
    grouping: groupingLabels(fmt),
    detail: detailLabels,
    pivot: pivotLabels(fmt),
    markers: markersLabels(fmt),
    grid: gridLabels(fmt, digits),
    io: ioLabels(fmt, locale),
    pagination: paginationLabels(fmt, digits),
    statusBar: statusBarLabels(fmt),
    views: viewsLabels(fmt),
    findReplace: findReplaceLabels(fmt),
    spareRow: { placeholder: "Neue Zeile: tippen oder einfügen", rowName: "Neue Zeile" },
    headerEnd: { addColumn: "Spalte hinzufügen" },
    columnActions: {
      insertBefore: "Spalte davor einfügen",
      insertAfter: "Spalte danach einfügen",
      rename: "Spalte umbenennen",
      renameInput: (title) => `Spalte ${title} umbenennen`,
      delete: (count) => (count === 1 ? "Spalte löschen" : `${fmt(count)} Spalten löschen`),
      select: "Spalte auswählen",
      failed: "Die Spaltenänderung wurde nicht übernommen.",
    },
    comments: commentsLabels(fmt, locale),
    lookup: lookupLabels(fmt),
    multiSelect: multiSelectLabels(fmt),
    dateTime: dateTimeLabels,
  };
}

const MAX_CACHED_LOCALES = 16;
const labelsByLocale = new Map<string, DataGridLabels>();

function germanLocale(locale: string): string {
  try {
    return Intl.getCanonicalLocales(locale)[0] ?? "de-DE";
  } catch {
    return "de-DE";
  }
}

/** Every grid and add-on label in German, numbers and comment times formatted in `locale`, or in `de-DE` when `locale` is not a valid tag. Returns the same object per locale, so it is safe to call during render. */
export function deDataGridLabels(locale = "de-DE"): DataGridLabels {
  const key = germanLocale(locale);
  let labels = labelsByLocale.get(key);
  if (!labels) {
    labels = buildGermanLabels(key);
    const oldest = labelsByLocale.keys().next();
    if (labelsByLocale.size >= MAX_CACHED_LOCALES && !oldest.done) labelsByLocale.delete(oldest.value);
    labelsByLocale.set(key, labels);
  }
  return labels;
}
