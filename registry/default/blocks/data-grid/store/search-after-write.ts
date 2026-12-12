import { createWordMatchers, matchedColumns, type SearchMatch } from "../sort-filter/find-search-matches";
import { searchTextReader } from "../sort-filter/build-view-index";
import type { DataOp } from "../types";
import { buildSearchMatchRows, computeSearchMatches, fullViewOf, MAX_SEARCH_MATCHES, searchMatchKey, textAccessorFor } from "./compute";
import { createFrameTimer, type FrameTimer } from "./frame-timer";
import { treeLeavesOf } from "./feature-slots";
import type { DataGridStoreState } from "./types";
import { groupLayoutOfView } from "./view-rows";
import { searchedColumnIds } from "./view-filters";
import { at } from "../lib/typed";

/** Above this many written rows a write scans the whole view again. */
export const INCREMENTAL_SEARCH_ROW_LIMIT = 1000;
/** Up to this many written rows, each finds its view row with `indexOf`; more take one pass over the view. */
const INDEX_OF_ROWS = 8;

type SearchSlice = Pick<DataGridStoreState, "searchMatches" | "searchMatchSet" | "searchMatchRows" | "searchMatchesCapped">;

const fullScan = (s: DataGridStoreState, data: readonly unknown[]): SearchSlice =>
  computeSearchMatches(s, { data });

/** The search hits after a value write that keeps `s.viewIndex`; see {@link incrementalSearch}. */
export function searchAfterWrite(s: DataGridStoreState, nextData: readonly unknown[], touchedRows: readonly number[] | null): Partial<SearchSlice> {
  return incrementalSearch(s, nextData, touchedRows) ?? fullScan(s, nextData);
}

const scanFrames = new WeakMap<object, FrameTimer>();

/**
 * {@link searchAfterWrite} for an `updateCells` batch. A full scan takes about 25 ms at 100k rows and
 * 8 columns, over one frame, so a batch that needs one rescans once at the next frame instead.
 */
export function searchAfterBatch(s: DataGridStoreState, nextData: readonly unknown[], touchedRows: readonly number[], get: () => DataGridStoreState, set: (slice: SearchSlice) => void): Partial<SearchSlice> {
  const slice = incrementalSearch(s, nextData, touchedRows);
  if (slice) return slice;
  const ctx = s.dataWrite;
  let frame = scanFrames.get(ctx);
  if (!frame) scanFrames.set(ctx, (frame = createFrameTimer()));
  frame.schedule(() => {
    const now = get();
    if (!ctx.disposed && now.searchText.trim() !== "") set(fullScan(now, now.data));
  });
  return {};
}

export function cancelSearchScan(ctx: object): void {
  scanFrames.get(ctx)?.cancel();
}

/**
 * Rescans only the view rows of `touchedRows` (data indexes of `nextData`) of a write that keeps
 * `s.viewIndex`. `null` asks for the full scan: a capped result, a grouped, pivot, tree, or paged view,
 * an unknown row set, or more than {@link INCREMENTAL_SEARCH_ROW_LIMIT} rows. Unchanged hits return
 * `{}`, so the slice keeps its identity.
 */
function incrementalSearch(s: DataGridStoreState, nextData: readonly unknown[], touchedRows: readonly number[] | null): Partial<SearchSlice> | null {
  const matchers = createWordMatchers(s.searchText, s.searchOptions);
  if (!matchers) return {};
  const view = s.viewIndex;
  if (touchedRows === null || touchedRows.length > INCREMENTAL_SEARCH_ROW_LIMIT || s.searchMatchesCapped || fullViewOf(view) !== view || s.groupLayout || groupLayoutOfView(view) !== null || treeLeavesOf(view) !== null) return null;
  const rescanned = viewRowsOf(view, touchedRows);
  if (rescanned.length === 0) return {};
  const read = searchTextReader(textAccessorFor(s.columns, nextData, s.cellTypes, s.dataWrite));
  const columnIds = searchedColumnIds(s.visibleColumns);
  const fresh: SearchMatch[] = [];
  for (const row of rescanned) {
    const dataIndex = at(view, row);
    const rowId = s.getRowId(nextData[dataIndex], dataIndex);
    for (const columnId of matchedColumns(matchers, columnIds, (id) => read(dataIndex, id)) ?? []) fresh.push({ row, columnId, rowId });
  }
  const rescannedSet = new Set(rescanned);
  const kept: SearchMatch[] = [];
  const before: SearchMatch[] = [];
  for (const match of s.searchMatches) (rescannedSet.has(match.row) ? before : kept).push(match);
  if (sameHits(before, fresh)) return {};
  const merged = mergeByRow(kept, fresh);
  const searchMatchesCapped = merged.length > MAX_SEARCH_MATCHES;
  const searchMatches = searchMatchesCapped ? merged.slice(0, MAX_SEARCH_MATCHES) : merged;
  return {
    searchMatches,
    searchMatchSet: new Set(searchMatches.map((m) => searchMatchKey(m.row, m.columnId))),
    searchMatchRows: buildSearchMatchRows(searchMatches, s.visibleColumns),
    searchMatchesCapped,
  };
}

/** The data indexes that `ops` write cells of, or `null` when an operation writes more than cells. */
export function writtenRowsOf(s: DataGridStoreState, nextData: readonly unknown[], ops: readonly DataOp<unknown>[]): number[] | null {
  if (s.searchText.trim() === "" || !ops.every((op) => op.type === "update" && op.cells)) return null;
  const index = s.dataWrite.rowIndexCache.resolve(nextData, s.getRowId);
  const rows: number[] = [];
  for (const op of ops) {
    const dataIndex = index.get(op.rowId);
    if (dataIndex === undefined) return null;
    rows.push(dataIndex);
  }
  return rows;
}

/** The view rows that show `dataRows`, ascending; a row the view leaves out has none. */
function viewRowsOf(view: readonly number[], dataRows: readonly number[]): number[] {
  const rows: number[] = [];
  if (dataRows.length <= INDEX_OF_ROWS) {
    for (const dataIndex of new Set(dataRows)) {
      const row = view.indexOf(dataIndex);
      if (row !== -1) rows.push(row);
    }
    return rows.sort((a, b) => a - b);
  }
  const wanted = new Set(dataRows);
  for (let row = 0; row < view.length; row++) if (wanted.has(at(view, row))) rows.push(row);
  return rows;
}

function sameHits(a: readonly SearchMatch[], b: readonly SearchMatch[]): boolean {
  return a.length === b.length && a.every((m, i) => m.row === at(b, i).row && m.columnId === at(b, i).columnId && m.rowId === at(b, i).rowId);
}

/** Merges two hit lists in view order; their rows never overlap. */
function mergeByRow(a: readonly SearchMatch[], b: readonly SearchMatch[]): SearchMatch[] {
  const out: SearchMatch[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) out.push(j >= b.length || (i < a.length && at(a, i).row < at(b, j).row) ? at(a, i++) : at(b, j++));
  return out;
}
