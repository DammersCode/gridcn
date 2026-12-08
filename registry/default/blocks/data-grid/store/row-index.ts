import type { AnyColumnDef, CellPatch, DataGridStoreState, UpdateCellsOptions } from "./types";
import { forEachFilterSpec } from "../sort-filter/filter-tree";
import type { CellRef, FilterNode, SortSpec, ViewCoord } from "../types";
import { viewRowsByDataIndex } from "./view-rows";

/**
 * Lazily-built, incrementally-maintained `rowId -> dataIndex` map for {@link DataGridActions.updateCells}.
 *
 * Building it costs O(n) (measured 10.1 ms at 100k rows), so a per-call rebuild would reintroduce
 * exactly the per-tick O(n) cost the direct-update API exists to remove. Instead every store path
 * that changes which row sits at which data index calls {@link RowIndexCache.invalidate}, and the
 * next `updateCells` rebuilds once. A value write never moves a row, so it keeps the cache through
 * {@link RowIndexCache.rebaseUpdated}, which drops it when the write changed a row's id.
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
  /**
   * Data indexes of `rowIds` (first match of each). A cold cache builds the map {@link ROW_INDEX_CHUNK} rows per
   * call and scans the rows it has not built yet, so the first stream tick of a large grid never builds the whole map.
   */
  resolveIncremental(data: readonly unknown[], getRowId: (row: unknown, index: number) => string, rowIds: readonly string[]): ReadonlyMap<string, number>;
  /** The complete map when it was built for `data`, else `null`; reads no row id. */
  peek(data: readonly unknown[]): ReadonlyMap<string, number> | null;
  /** Drops the cached map and a map in progress. Call from every path that inserts, deletes, reorders, or replaces rows. */
  invalidate(): void;
  /**
   * Carries the cached map from `prevData` to `nextData` unchecked: only for a `nextData` that holds the
   * same rows with the same ids at the same indexes. A write uses {@link RowIndexCache.rebaseUpdated}.
   * No-op when the cache is cold or built from another array than `prevData`.
   */
  rebase(prevData: readonly unknown[], nextData: readonly unknown[]): void;
  /**
   * Carries the map across an update that wrote the rows at `written` (`[oldId, dataIndex]`, the id the
   * map holds for that index) and changed nothing else of `prevData`; every cell-write path calls it, so
   * a user edit between two stream ticks costs no O(n) rebuild. Invalidates instead when a pair is not in
   * the map or a written row no longer returns its old id (an edit of the field `getRowId` reads). Reads
   * the new id of each written row, and pulls `written` only while the cache is warm.
   */
  rebaseUpdated(prevData: readonly unknown[], nextData: readonly unknown[], getRowId: RowIdOf, written: Iterable<readonly [string, number]>): void;
};

/** Rows that one {@link RowIndexCache.resolveIncremental} call adds to a map in progress. */
export const ROW_INDEX_CHUNK = 131_072;

type RowIdOf = (row: unknown, index: number) => string;

/** `onDuplicate` runs for each row whose id an earlier row of the same build already took; `chunk` is the rows one incremental call builds. */
export function createRowIndexCache(onDuplicate?: (rowId: string) => void, chunk = ROW_INDEX_CHUNK): RowIndexCache {
  let cachedData: readonly unknown[] | null = null;
  let cachedMap: ReadonlyMap<string, number> | null = null;
  let partial: { data: readonly unknown[]; map: Map<string, number>; built: number } | null = null;
  const extend = (data: readonly unknown[], getRowId: RowIdOf, map: Map<string, number>, from: number, to: number) => {
    for (let i = from; i < to; i++) {
      const rowId = getRowId(data[i], i);
      if (!map.has(rowId)) map.set(rowId, i);
      else onDuplicate?.(rowId);
    }
  };
  const finish = (data: readonly unknown[], map: ReadonlyMap<string, number>) => {
    cachedData = data;
    cachedMap = map;
    partial = null;
    return map;
  };
  const invalidate = () => {
    cachedData = null;
    cachedMap = null;
    partial = null;
  };
  const rebase = (prevData: readonly unknown[], nextData: readonly unknown[]) => {
    if (cachedMap && cachedData === prevData) cachedData = nextData;
    if (partial?.data === prevData) partial.data = nextData;
  };
  return {
    resolve(data, getRowId) {
      if (cachedMap && cachedData === data) return cachedMap;
      const resumed = partial?.data === data ? partial : null;
      const map = resumed?.map ?? new Map<string, number>();
      extend(data, getRowId, map, resumed?.built ?? 0, data.length);
      return finish(data, map);
    },
    resolveIncremental(data, getRowId, rowIds) {
      if (cachedMap && cachedData === data) return cachedMap;
      if (partial?.data !== data) {
        cachedData = null;
        cachedMap = null;
        partial = { data, map: new Map(), built: 0 };
      }
      const { map, built } = partial;
      const to = Math.min(data.length, built + chunk);
      extend(data, getRowId, map, built, to);
      partial.built = to;
      if (to === data.length) return finish(data, map);
      const found = new Map<string, number>();
      const missing = new Set<string>();
      for (const rowId of rowIds) {
        const index = map.get(rowId);
        if (index === undefined) missing.add(rowId);
        else found.set(rowId, index);
      }
      for (let i = to; i < data.length && missing.size > 0; i++) {
        const rowId = getRowId(data[i], i);
        if (missing.delete(rowId)) found.set(rowId, i);
      }
      return found;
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
    peek: (data) => (cachedData === data ? cachedMap : null),
    invalidate,
    rebase,
    rebaseUpdated(prevData, nextData, getRowId, written) {
      const complete = cachedData === prevData;
      const map = complete ? cachedMap : partial?.data === prevData ? partial.map : null;
      if (!map) return;
      const built = complete ? Infinity : (partial?.built ?? 0);
      for (const [rowId, index] of written) {
        // the map must hold each old id at its index; a duplicate or a wrong pair drops it
        if ((index < built && map.get(rowId) !== index) || getRowId(nextData[index], index) !== rowId) return invalidate();
      }
      rebase(prevData, nextData);
    },
  };
}

/** `[oldId, dataIndex]` of each written row of `prevData`, read lazily, so a cold cache reads no id. */
export function* writtenRowsAt(prevData: readonly unknown[], getRowId: RowIdOf, indexes: Iterable<number>): Generator<[string, number]> {
  for (const index of indexes) yield [getRowId(prevData[index], index), index];
}

/** A `rowIdentityVersion` bump when a write changed the id of a loaded row at `indexes`, so the caches by row id rebuild; two id reads per row. */
export function identityAfterWrite(s: Pick<DataGridStoreState, "data" | "getRowId" | "rowIdentityVersion">, nextData: readonly unknown[], indexes: Iterable<number>): Partial<Pick<DataGridStoreState, "rowIdentityVersion">> {
  for (const index of indexes) {
    const prev = s.data[index];
    if (prev !== undefined && s.getRowId(prev, index) !== s.getRowId(nextData[index], index)) return { rowIdentityVersion: s.rowIdentityVersion + 1 };
  }
  return {};
}

// `dataIndex -> viewRow` inverse, keyed on the viewIndex array: every rebuild returns a fresh array, so the identity key never goes stale.
const viewInverseCache = new WeakMap<readonly number[], Int32Array>();

/** The view row of `dataRowIndex` under `viewIndex`, or -1 when the row is not in the view. */
export function viewRowOfDataIndex(viewIndex: readonly number[], dataRowIndex: number): number {
  let inverse = viewInverseCache.get(viewIndex);
  if (!inverse) {
    inverse = viewRowsByDataIndex(viewIndex);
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
  columns: readonly AnyColumnDef[],
  patches: readonly CellPatch[],
  sortState: readonly SortSpec[],
  filterState: readonly FilterNode[],
): "defer" | "immediate" | "frame" | "never" {
  const mode = requested ?? "defer";
  if (mode !== "defer" && mode !== "frame") return mode;
  return touchesViewInputs(columns, patches, sortState, filterState) ? mode : "never";
}

/** True when a patch can move a row in the active sort or filter, also through a field a derived or `setValue` column reads or writes. */
export function touchesViewInputs(
  columns: readonly AnyColumnDef[],
  patches: readonly CellPatch[],
  sortState: readonly SortSpec[],
  filterState: readonly FilterNode[],
): boolean {
  if (sortState.length === 0 && filterState.length === 0) return false;
  return !patchesLeaveViewAlone(columns, patches, sortState, filterState);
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
  // one lookup per patch: a live tick or a paste can carry thousands of patches
  const byId = new Map(columns.map((column) => [column.id, column]));
  for (const patch of patches) {
    if (viewColumnIds.has(patch.columnId)) return false;
    const patched = byId.get(patch.columnId);
    if (!patched || patched.setValue || patched.accessorKey === undefined || viewFields.has(patched.accessorKey)) return false;
  }
  return true;
}
