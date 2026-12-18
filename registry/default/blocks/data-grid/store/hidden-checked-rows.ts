import type { CompactSelectionLike } from "../types";
import { CompactSelection } from "../selection/compact-selection";
import type { DataGridStoreState } from "./types";
import { dataIndexOf, forEachDataIndex } from "./view-rows";
import type { RowIdOf } from "./row-index";
import { at } from "../lib/typed";

/** Whether cell and column selections leave the checked rows alone. */
export function keepsCheckedRows(s: Pick<DataGridStoreState, "checkedRowsLifetime">): boolean {
  return s.checkedRowsLifetime !== "until-click";
}

export const MAX_HIDDEN_CHECKED_ROWS = 100_000;

export const NO_HIDDEN_CHECKED_ROWS: ReadonlySet<string> = new Set<string>();

/** The store patch that forgets every remembered id, leaves "all matching", and empties the check rule of a tree. */
export const NO_REMEMBERED_ROWS = { hiddenCheckedRowIds: NO_HIDDEN_CHECKED_ROWS, allMatching: false, treeChecks: null } as const;

/** Whether `data` is declared a window of a larger result (`totalRowCount`, `null` for an unknown size). */
export function windowModeActive(s: Pick<DataGridStoreState, "totalRowCount">): boolean {
  return s.totalRowCount !== undefined;
}

/**
 * Whether checked rows that leave the view are remembered: `checkedRowsLifetime="across-filters"`, with `totalRowCount`
 * (any mode) or on a client-sorted, client-filtered grid.
 */
export function hiddenCheckedRowsActive(
  s: Pick<DataGridStoreState, "checkedRowsLifetime" | "sortMode" | "filterMode" | "totalRowCount">,
): boolean {
  return s.checkedRowsLifetime === "across-filters" && (windowModeActive(s) || (s.sortMode !== "server" && s.filterMode !== "server"));
}

function sameIds(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  if (a.size !== b.size) return false;
  for (const id of a) if (!b.has(id)) return false;
  return true;
}

/**
 * Whether a row action finds no checked row to act on, so the action does nothing: every checked row is hidden,
 * or "all matching" is on (the grid does not hold those rows).
 */
export function onlyHiddenRowsChecked(s: Pick<DataGridStoreState, "checkedRowsLifetime" | "selection" | "hiddenCheckedRowIds" | "allMatching">): boolean {
  return keepsCheckedRows(s) && (s.allMatching || (s.selection.rows.length === 0 && s.hiddenCheckedRowIds.size > 0));
}

export type CarriedCheckedRows = {
  rows: CompactSelectionLike;
  /** Remembered ids: checked rows that left the view, or in `allMatching` mode the excluded (unchecked) rows. */
  hidden: ReadonlySet<string>;
  /** `false` when the exclusions outgrew {@link MAX_HIDDEN_CHECKED_ROWS} and "all matching" was dropped. */
  allMatching: boolean;
  /** The data holds unloaded rows: nothing was carried and the option does not apply. */
  lazy: boolean;
  /** Rows beyond {@link MAX_HIDDEN_CHECKED_ROWS} were dropped instead of remembered. */
  capped: boolean;
};

type CarryCheckedRowsInput = {
  rows: CompactSelectionLike;
  hidden: ReadonlySet<string>;
  prevData: readonly unknown[];
  prevViewIndex: readonly number[];
  prevGetRowId: RowIdOf;
  nextData: readonly unknown[];
  nextGetRowId: RowIdOf;
  nextViewIndex: readonly number[];
  /** `rowId -> data index` of `nextData`; called only after `nextData` is known to hold no unloaded row. */
  resolveNextRowIds: () => ReadonlyMap<string, number>;
  /** The records are the same objects at the same indexes (a value-only write). */
  sameRecords: boolean;
  /** `data` is a window of a larger result: ids that are absent from the data stay remembered, and unloaded rows are tolerated. */
  windowMode: boolean;
  /** "All matching" is on: `rows` are the checked rows and `hidden` holds the excluded ids. */
  allMatching: boolean;
  /** Whether a loaded row of `nextData` accepts a check; "all matching" leaves a refused row unchecked. */
  isSelectable?: ((dataIndex: number) => boolean) | undefined;
};

type NextRows = { dataRowById: ReadonlyMap<string, number>; viewRowOfDataRow: Int32Array };

/**
 * Carries the checked rows into a rebuilt view by row id. A checked row that left the view moves
 * into `hidden`; a hidden row that is back in the view returns to the row channel; a row that is
 * gone from the data drops out. Returns `rows` and `hidden` themselves when nothing moved.
 */
export function carryCheckedRows(input: CarryCheckedRowsInput): CarriedCheckedRows {
  const { rows, hidden, prevData, prevViewIndex, nextData, nextViewIndex, resolveNextRowIds, sameRecords, windowMode, allMatching } = input;
  const unchanged: CarriedCheckedRows = { rows, hidden, allMatching, lazy: false, capped: false };
  if (!allMatching && rows.length === 0 && hidden.size === 0) return unchanged;
  if ((prevData === nextData || sameRecords) && prevViewIndex === nextViewIndex) return unchanged;
  if (!windowMode && nextData.includes(undefined)) return { rows, hidden: NO_HIDDEN_CHECKED_ROWS, allMatching: false, lazy: true, capped: false };
  const dataRowById = resolveNextRowIds();
  const viewRowOfDataRow = new Int32Array(nextData.length).fill(-1);
  forEachDataIndex(nextViewIndex, (dataIndex, viewRow) => {
    viewRowOfDataRow[dataIndex] = viewRow;
  });
  return allMatching ? carryAllMatching(input) : carryChecked(input, { dataRowById, viewRowOfDataRow });
}

function carryAllMatching({ rows, hidden, prevData, prevViewIndex, prevGetRowId, nextData, nextGetRowId, nextViewIndex, isSelectable }: CarryCheckedRowsInput): CarriedCheckedRows {
  const excluded = new Set(hidden);
  const runs = rows.runs();
  let run = 0;
  for (let viewRow = 0; viewRow < prevViewIndex.length; viewRow++) {
    while (run < runs.length && at(runs, run)[1] <= viewRow) run++;
    const wasChecked = run < runs.length && at(runs, run)[0] <= viewRow;
    const prevDataRow = dataIndexOf(prevViewIndex, viewRow);
    const record = prevDataRow === undefined ? undefined : prevData[prevDataRow];
    if (prevDataRow === undefined || record === undefined) continue;
    const id = prevGetRowId(record, prevDataRow);
    if (wasChecked) excluded.delete(id);
    else excluded.add(id);
    if (excluded.size > MAX_HIDDEN_CHECKED_ROWS) {
      return { rows: CompactSelection.empty(), hidden: NO_HIDDEN_CHECKED_ROWS, allMatching: false, lazy: false, capped: true };
    }
  }
  const checked: number[] = [];
  for (let viewRow = 0; viewRow < nextViewIndex.length; viewRow++) {
    const nextDataRow = dataIndexOf(nextViewIndex, viewRow);
    if (nextDataRow === undefined) continue;
    const record = nextData[nextDataRow];
    if (record === undefined || (!excluded.has(nextGetRowId(record, nextDataRow)) && (!isSelectable || isSelectable(nextDataRow)))) checked.push(viewRow);
  }
  const nextRows = CompactSelection.fromArray(checked);
  return {
    rows: rows.equals(nextRows) ? rows : nextRows,
    hidden: sameIds(hidden, excluded) ? hidden : excluded,
    allMatching: true,
    lazy: false,
    capped: false,
  };
}

function carryChecked({ rows, hidden, prevData, prevViewIndex, prevGetRowId, nextData, windowMode }: CarryCheckedRowsInput, { dataRowById, viewRowOfDataRow }: NextRows): CarriedCheckedRows {
  const found: number[] = [];
  const nextHidden = new Set<string>();
  let capped = false;
  const remember = (id: string): void => {
    if (nextHidden.size < MAX_HIDDEN_CHECKED_ROWS || nextHidden.has(id)) nextHidden.add(id);
    else capped = true;
  };
  const carryId = (id: string): void => {
    const nextDataRow = dataRowById.get(id);
    if (nextDataRow === undefined) {
      if (windowMode) remember(id);
      return;
    }
    const nextViewRow = viewRowOfDataRow[nextDataRow] ?? -1;
    if (nextViewRow >= 0) found.push(nextViewRow);
    else remember(id);
  };
  for (const id of hidden) carryId(id);
  for (const [runStart, runEnd] of rows.runs()) {
    for (let viewRow = runStart; viewRow < runEnd; viewRow++) {
      const prevDataRow = dataIndexOf(prevViewIndex, viewRow);
      if (prevDataRow === undefined) continue;
      const record = prevData[prevDataRow];
      if (record !== undefined) {
        carryId(prevGetRowId(record, prevDataRow));
        continue;
      }
      // A checked unloaded row stays checked at its index; a page load fills the same index.
      const nextViewRow = windowMode && prevDataRow < nextData.length ? (viewRowOfDataRow[prevDataRow] ?? -1) : -1;
      if (nextViewRow >= 0) found.push(nextViewRow);
    }
  }
  const nextRows = CompactSelection.fromArray(found);
  return {
    rows: rows.equals(nextRows) ? rows : nextRows,
    hidden: sameIds(hidden, nextHidden) ? hidden : nextHidden,
    allMatching: false,
    lazy: false,
    capped,
  };
}

/** `hidden` without the ids in `rowIds`; `hidden` itself when none of them is in it. */
export function withoutHiddenCheckedRows(hidden: ReadonlySet<string>, rowIds: Iterable<string>): ReadonlySet<string> {
  if (hidden.size === 0) return hidden;
  let next: Set<string> | null = null;
  for (const id of rowIds) {
    if (!(next ?? hidden).has(id)) continue;
    next ??= new Set(hidden);
    next.delete(id);
  }
  return next ?? hidden;
}
