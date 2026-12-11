import type { GridSelection, CellType } from "../types";
import { CompactSelection } from "../selection/compact-selection";
import { cellTypes as defaultCellTypes } from "../cell-types/cell-types";
import { NO_REMEMBERED_ROWS } from "./hidden-checked-rows";
import type { AnyCellType, DataGridStoreState } from "./types";
import { checkSortLocale, DEFAULT_SORT_LOCALE } from "../sort-filter/sort-collator";
import { findLastIndex } from "../lib/typed";
import { hasBlankOperand, pruneFilterSpecs } from "../sort-filter/filter-tree";
import type { FilterNode } from "../types";

declare const process: { env: { NODE_ENV?: string | undefined } };

/**
 * Resolves the `cellTypes` prop against the built-ins: entries merge OVER the built-ins, and a
 * `null` entry removes a built-in (or a previously provided type). Built-ins stay available when
 * the consumer provides only custom types.
 */
export function resolveCellTypes(provided: Record<string, CellType | null> | undefined): Record<string, CellType> {
  const defaults: Record<string, AnyCellType> = defaultCellTypes;
  if (provided === undefined) return defaults;
  const out: Record<string, CellType> = { ...defaults };
  for (const [key, value] of Object.entries(provided)) {
    if (value === null) delete out[key];
    else out[key] = value;
  }
  return out;
}

const checkboxBases = new WeakMap<CellType, { base: CellType; yes: string; no: string }>();

/** `cellTypes` with the built-in `checkbox` showing `labels.toolbar.filterValueTrue` and `filterValueFalse` in grouping, tree labels, filter values, and display export; its `toText` stays `true` and `false` for the clipboard. The same object when the texts did not change. */
export function withCheckboxLabels(cellTypes: Record<string, CellType>, labels: DataGridStoreState["labels"]): Record<string, CellType> {
  const current = cellTypes["checkbox"];
  if (!current) return cellTypes;
  const known = checkboxBases.get(current);
  const base = known?.base ?? current;
  if (base !== defaultCellTypes.checkbox) return cellTypes;
  const { filterValueTrue: yes, filterValueFalse: no } = labels.toolbar;
  if (known?.yes === yes && known.no === no) return cellTypes;
  const checkbox: CellType = { ...base, toDisplayText: (value) => (value ? yes : no) };
  checkboxBases.set(checkbox, { base, yes, no });
  return { ...cellTypes, checkbox };
}

/** A filter tree compared by content: the generated `filterId`s change with every controlled re-creation of the same filters, and the grid sets `matchCase` from the column. */
export function filterSpecKey(filters: readonly unknown[]): string {
  return JSON.stringify(filters, (key, value: unknown) => (key === "filterId" || key === "matchCase" || (key === "not" && value === false) ? undefined : value));
}

/** {@link filterSpecKey} of the filters that narrow the rows: a filter with a blank operand changes no row. */
export const activeFilterSpecKey = (filters: readonly FilterNode[]): string => filterSpecKey(pruneFilterSpecs(filters, (spec) => !hasBlankOperand(spec)));

/** A sort list compared by content: a controlled prop re-creates an equal array on every render. */
export function sortSpecKey(sorts: readonly unknown[]): string {
  return JSON.stringify(sorts);
}


export type ProvidedCellTypes = Record<string, CellType | null> | undefined;

const ROW_ID_SAMPLES = 32;
const DEV_ROW_ID_SCAN_LIMIT = 10_000;

/** Whether two `getRowId` functions disagree on a sample of loaded rows: 32 evenly spaced ones, every row up to 10,000 in development (lazy holes are skipped). */
export function sampledRowIdsDiffer(
  data: readonly unknown[],
  before: (row: unknown, index: number) => unknown,
  after: (row: unknown, index: number) => unknown,
): boolean {
  const differs = (index: number) => data[index] !== undefined && before(data[index], index) !== after(data[index], index);
  if (process.env.NODE_ENV !== "production" && data.length <= DEV_ROW_ID_SCAN_LIMIT) {
    for (let i = 0; i < data.length; i++) if (differs(i)) return true;
    return false;
  }
  const first = data.findIndex((row) => row !== undefined);
  if (first === -1) return false;
  if (differs(first) || differs(findLastIndex(data, (row) => row !== undefined))) return true;
  for (let k = 1; k < ROW_ID_SAMPLES - 1; k++) if (differs(Math.round((k * (data.length - 1)) / (ROW_ID_SAMPLES - 1)))) return true;
  return false;
}

/** True when both `cellTypes` props hold the same keys with `===` entries (an inline literal re-created per render). */
export function sameCellTypeEntries(a: ProvidedCellTypes, b: ProvidedCellTypes): boolean {
  if (a === b) return true;
  if (a === undefined || b === undefined) return false;
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every((key) => key in b && a[key] === b[key]);
}

export function resolveSortLocale(props: { sortLocale?: string | undefined; locale?: string | undefined }): string {
  const sortLocale = props.sortLocale ?? props.locale ?? DEFAULT_SORT_LOCALE;
  if (sortLocale !== DEFAULT_SORT_LOCALE) checkSortLocale(sortLocale, props.sortLocale === undefined ? "locale" : "sortLocale");
  return sortLocale;
}


/** The add-on command names and the key each add-on binds: a `commands` entry for one of them has no key unless the add-on or the keymap binds it. */
export const ADDON_COMMAND_KEYS = { undo: "mod+z", redo: "mod+shift+z", fillDown: "mod+d", fillRight: "mod+r", fillSeriesDown: "mod+alt+Enter", fillSeriesRight: "mod+shift+alt+Enter", openFind: "mod+f", openFindReplace: "shift+alt+Enter", openKeybindings: "?", openComments: "shift+F2" } as const;


/** The patch that ends "all matching" with the old result: the rows are unchecked and the exclusions forgotten. */
export function endAllMatching(selection: GridSelection): Pick<DataGridStoreState, "selection" | "hiddenCheckedRowIds" | "allMatching"> {
  return { selection: { ...selection, rows: CompactSelection.empty() }, ...NO_REMEMBERED_ROWS };
}
