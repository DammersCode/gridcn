import type { AnyColumnDef, CellPatch, DataGridStoreState, UpdateCellsOptions } from "./types";
import { forEachFilterSpec } from "../sort-filter/filter-tree";
import type { CellRef, FilterNode, SortSpec, ViewCoord } from "../types";

/**
 * Lazily-built, incrementally-maintained `rowId -> dataIndex` map for {@link DataGridActions.updateCells}.
 *
 * Building it costs O(n) (measured 10.1 ms at 100k rows), so a per-call rebuild would reintroduce
 * exactly the per-tick O(n) cost the direct-update API exists to remove. Instead every store path
 * that changes which row sits at which data index calls {@link RowIndexCache.invalidate}, and the
 * next `updateCells` rebuilds once. A pure value patch never moves a row, so the common streaming
 * tick keeps the cache warm forever.
 *
 * The cache is deliberately keyed on the `data` array identity it was built from: any path that
 * replaces `data` without invalidating (a bug, or a future action) is caught on the next lookup
 * instead of silently writing to the wrong row.
 */
export type RowIndexCache = {
  /** `rowId -> dataIndex` for `data`, rebuilding when stale. */
  resolve(data: readonly unknown[], getRowId: (row: unknown, index: number) => string): ReadonlyMap<string, number>;
  /** Data index of one `rowId`, or `undefined` when the row is not in `data`; a cold cache scans for the id instead of building the full map. */
  resolveOne(data: readonly unknown[], getRowId: (row: unknown, index: number) => string, rowId: string): number | undefined;
  /** Data indexes of `rowIds` (first match of each); a cold cache scans once for them instead of building the full map. */
  resolveMany(data: readonly unknown[], getRowId: (row: unknown, index: number) => string, rowIds: readonly string[]): ReadonlyMap<string, number>;
  /** Drops the cached map. Call from every path that inserts, deletes, reorders, or replaces rows. */
  invalidate(): void;
  /**
   * Carries the cached map across a value-only edit that rebuilt the `data` array without moving any
   * row (every cell-write path: `commitCellEdit`, `commitCellValue`, `deleteSelection`,
   * `applyCellUpdates`, `updateCells`). Without this a single user edit between two streaming ticks
   * would force a full O(n) rebuild on the next patch. No-op when the cache is already cold.
   */
  rebase(nextData: readonly unknown[]): void;
};

/** `onDuplicate` runs for each row whose id an earlier row of the same build already took. */
export function createRowIndexCache(onDuplicate?: (rowId: string) => void): RowIndexCache {
  let cachedData: readonly unknown[] | null = null;
  let cachedMap: ReadonlyMap<string, number> | null = null;
  return {
    resolve(data, getRowId) {
      if (cachedMap && cachedData === data) return cachedMap;
      const map = new Map<string, number>();
      for (let i = 0; i < data.length; i++) {
        const rowId = getRowId(data[i], i);
        if (!map.has(rowId)) map.set(rowId, i);
        else onDuplicate?.(rowId);
      }
      cachedData = data;
      cachedMap = map;
      return map;
    },
    resolveOne(data, getRowId, rowId) {
      if (cachedMap && cachedData === data) return cachedMap.get(rowId);
      for (let i = 0; i < data.length; i++) if (getRowId(data[i], i) === rowId) return i;
      return undefined;
    },
    resolveMany(data, getRowId, rowIds) {
      if (cachedMap && cachedData === data) return cachedMap;
      const wanted = new Set(rowIds);
      const found = new Map<string, number>();
      for (let i = 0; i < data.length && found.size < wanted.size; i++) {
        const rowId = getRowId(data[i], i);
        if (wanted.has(rowId) && !found.has(rowId)) found.set(rowId, i);
      }
      return found;
    },
    invalidate() {
      cachedData = null;
      cachedMap = null;
    },
    rebase(nextData) {
      if (cachedMap) cachedData = nextData;
    },
  };
}

// `dataIndex -> viewRow` inverse, keyed on the viewIndex array: every rebuild returns a fresh array, so the identity key never goes stale.
const viewInverseCache = new WeakMap<readonly number[], Int32Array>();

/** The view row of `dataRowIndex` under `viewIndex`, or -1 when the row is not in the view. */
export function viewRowOfDataIndex(viewIndex: readonly number[], dataRowIndex: number): number {
  let inverse = viewInverseCache.get(viewIndex);
  if (!inverse) {
    let size = 0;
    for (const dataIndex of viewIndex) if (dataIndex >= size) size = dataIndex + 1;
    // A typed array, not a Map: at 1M rows the Map build cost about 100 ms per row operation.
    const built = new Int32Array(size).fill(-1);
    for (let viewRow = 0; viewRow < viewIndex.length; viewRow++) {
      const dataIndex = viewIndex[viewRow] ?? -1;
      if (dataIndex >= 0) built[dataIndex] = viewRow;
    }
    inverse = built;
    viewInverseCache.set(viewIndex, inverse);
  }
  return inverse[dataRowIndex] ?? -1;
}

/**
 * Resolves a stable {@link CellRef} against the CURRENT view: `rowId` to a data index through the
 * cache's single-id scan, that index to a view row through the {@link viewRowOfDataIndex} inverse,
 * and `columnId` to a visible-column index. `null` when the row is no longer in `data`, the
 * filter hides it, or the column is hidden — the caller dev-warns.
 */
export function resolveCellRef(s: DataGridStoreState, cache: RowIndexCache, ref: CellRef): ViewCoord | null {
  const dataRowIndex = cache.resolveOne(s.data, s.getRowId, ref.rowId);
  const viewRow = dataRowIndex === undefined ? -1 : viewRowOfDataIndex(s.viewIndex, dataRowIndex);
  const col = s.visibleColumns.findIndex((column) => column.id === ref.columnId);
  if (viewRow < 0 || col < 0) return null;
  return { row: viewRow, col };
}

/**
 * Rebuilds the map from scratch and compares it against `cached`, returning the mismatching row ids.
 * Dev-only assertion surface for the invalidation invariant: a missed invalidation lands patches
 * on the wrong rows, a silent data-corruption class of bug.
 */
export function diffRowIndex(
  cached: ReadonlyMap<string, number>,
  data: readonly unknown[],
  getRowId: (row: unknown, index: number) => string,
): string[] {
  const mismatches: string[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < data.length; i++) {
    const rowId = getRowId(data[i], i);
    seen.add(rowId);
    if (cached.get(rowId) !== i) mismatches.push(rowId);
  }
  for (const rowId of cached.keys()) {
    if (!seen.has(rowId)) mismatches.push(rowId);
  }
  return mismatches;
}

/**
 * Resolves `reorder` to what the store must actually do this tick. `"defer"` downgrades to `"never"`
 * when no touched column feeds the active sort or filter, so a ticker streaming into a
 * non-sort column never flips `viewStale` and never needs a reconcile.
 */
export function resolveReorder(
  requested: UpdateCellsOptions["reorder"],
  patches: readonly CellPatch[],
  sortState: readonly SortSpec[],
  filterState: readonly FilterNode[],
): "defer" | "immediate" | "frame" | "never" {
  const mode = requested ?? "defer";
  if (mode !== "defer" && mode !== "frame") return mode;
  return touchesViewInputs(patches, sortState, filterState) ? mode : "never";
}

/** True when any patch writes a column that the active sort or filter reads. */
export function touchesViewInputs(
  patches: readonly CellPatch[],
  sortState: readonly SortSpec[],
  filterState: readonly FilterNode[],
): boolean {
  if (sortState.length === 0 && filterState.length === 0) return false;
  const viewColumns = new Set<string>();
  for (const sort of sortState) viewColumns.add(sort.columnId);
  forEachFilterSpec(filterState, (filter) => viewColumns.add(filter.columnId));
  for (const patch of patches) {
    if (viewColumns.has(patch.columnId)) return true;
  }
  return false;
}

/**
 * True when no patch can change the position or filter verdict of any row: every sort and filter
 * column reads one plain `accessorKey` field with no `sortCompare`, and no patch writes that column
 * or that field through a plain write (a `setValue` can write any field). A derived (`accessorFn`) or row-comparing column can read any field, so it never qualifies.
 */
export function patchesLeaveViewAlone(
  columns: readonly AnyColumnDef[],
  patches: readonly CellPatch[],
  sortState: readonly SortSpec[],
  filterState: readonly FilterNode[],
): boolean {
  const viewColumnIds = new Set<string>();
  for (const sort of sortState) viewColumnIds.add(sort.columnId);
  forEachFilterSpec(filterState, (filter) => viewColumnIds.add(filter.columnId));
  const viewFields = new Set<unknown>();
  for (const column of columns) {
    if (!viewColumnIds.has(column.id)) continue;
    if (column.accessorFn || column.sortCompare || column.accessorKey === undefined) return false;
    viewFields.add(column.accessorKey);
  }
  if (viewFields.size < viewColumnIds.size) return false;
  for (const patch of patches) {
    if (viewColumnIds.has(patch.columnId)) return false;
    const patched = columns.find((column) => column.id === patch.columnId);
    if (!patched || patched.setValue || patched.accessorKey === undefined || viewFields.has(patched.accessorKey)) return false;
  }
  return true;
}
