import type { CellType } from "../types";
import type { RowAlignment, SortKeyCache, SortKeys } from "../sort-filter/keyed-sort";
import { sortCollator } from "../sort-filter/sort-collator";
import type { AnyColumnDef } from "./types";

/** Most columns whose sort keys one grid keeps; a column holds 4 or 8 bytes per row. */
export const MAX_SORT_KEY_COLUMNS = 4;

type Entry = { keys: SortKeys; collator: Intl.Collator };
type Slot = { cellTypes: Record<string, CellType> | undefined; byColumn: Map<AnyColumnDef, Entry> };

// keyed weakly on the data array, so the keys of replaced rows go with them
const slots = new WeakMap<object, WeakMap<readonly unknown[], Slot>>();

/** Most rows that own writes change before a grid lets go of the older array whose keys it still derives from. */
const MAX_DERIVED_ROWS = 256;
/** How far {@link alignRows} looks for the next row that both arrays hold. */
const ALIGN_WINDOW = 1024;

/** The newest array of a grid's own writes, and the older array that last had keys. One link per grid, so no chain of old arrays stays alive. */
type Link = { data: readonly unknown[]; from: readonly unknown[]; changed: number };
const links = new WeakMap<object, Link>();

/** Records that an own write of `scope` turned `previous` into `next` by changing `changed` rows, so the next sort derives its keys. Costs nothing on a grid without kept keys. */
export function followSortKeys(scope: object, previous: readonly unknown[], next: readonly unknown[], changed: number): void {
  const kept = slots.get(scope);
  if (!kept || previous === next || kept.has(next)) return;
  const link = links.get(scope);
  const known = link?.data === next || link?.data === previous ? link : null;
  const from = known?.data === next || !kept.has(previous) ? known?.from : previous;
  const total = (from === previous ? 0 : (known?.changed ?? 0)) + changed;
  if (from && total <= MAX_DERIVED_ROWS) links.set(scope, { data: next, from, changed: total });
  else links.delete(scope);
}

/**
 * Matches the rows of `next` to those of `previous` by object identity, in order: own writes keep the object of every row
 * they leave alone. `null` when more than {@link MAX_DERIVED_ROWS} rows are new or the arrays do not line up cheaply.
 */
function alignRows(previous: readonly unknown[], next: readonly unknown[]): RowAlignment | null {
  const nextIndexOf = new Int32Array(previous.length).fill(-1);
  const added: number[] = [];
  let budget = previous.length + next.length + ALIGN_WINDOW;
  let i = 0;
  let j = 0;
  while (i < previous.length && j < next.length) {
    if (previous[i] === next[j]) {
      nextIndexOf[i++] = j++;
      continue;
    }
    let skip: readonly [removed: number, inserted: number] | null = null;
    for (let k = 1; k <= ALIGN_WINDOW && !skip; k++, budget--) {
      const previousEnds = i + k >= previous.length;
      const nextEnds = j + k >= next.length;
      if (previousEnds && nextEnds) skip = [previous.length - i, next.length - j];
      else if (!previousEnds && !nextEnds && previous[i + k] === next[j + k]) skip = [k, k];
      else if (!previousEnds && previous[i + k] === next[j]) skip = [k, 0];
      else if (!nextEnds && previous[i] === next[j + k]) skip = [0, k];
    }
    if (!skip || budget < 0 || added.length + skip[1] > MAX_DERIVED_ROWS) return null;
    i += skip[0];
    for (const end = j + skip[1]; j < end; j++) added.push(j);
  }
  if (added.length + next.length - j > MAX_DERIVED_ROWS) return null;
  for (; j < next.length; j++) added.push(j);
  return { nextIndexOf, added };
}

/** The sort keys `scope` keeps per column while `data`, `cellTypes`, the column and the sort locale in scope stay the same. After an own write, `derive` makes them from the keys of the older array. */
export function sortKeyCacheOf(
  scope: object,
  data: readonly unknown[],
  cellTypes: Record<string, CellType> | undefined,
  columnOf: (columnId: string) => AnyColumnDef | undefined,
  derive: (kept: SortKeys, columnId: string, alignment: RowAlignment) => SortKeys | null,
): SortKeyCache {
  const slotOf = (rows: readonly unknown[]): Slot | undefined => {
    const slot = slots.get(scope)?.get(rows);
    return slot && slot.cellTypes === cellTypes ? slot : undefined;
  };
  const slotNow = () => slotOf(data);
  const keysIn = (slot: Slot | undefined, column: AnyColumnDef): SortKeys | undefined => {
    const entry = slot?.byColumn.get(column);
    return entry && entry.collator === sortCollator() ? entry.keys : undefined;
  };
  let alignment: RowAlignment | null = null;
  const derived = (columnId: string, column: AnyColumnDef): SortKeys | undefined => {
    const link = links.get(scope);
    const kept = link?.data === data ? keysIn(slotOf(link.from), column) : undefined;
    if (!link || !kept) return undefined;
    alignment ??= alignRows(link.from, data);
    if (alignment) return derive(kept, columnId, alignment) ?? undefined;
    links.delete(scope);
    return undefined;
  };
  const cache: SortKeyCache = {
    get(columnId) {
      const column = columnOf(columnId);
      if (!column) return undefined;
      const keys = keysIn(slotNow(), column);
      if (keys) return keys;
      const made = derived(columnId, column);
      if (made) cache.set(columnId, made);
      return made;
    },
    set(columnId, keys) {
      const column = columnOf(columnId);
      if (!column) return;
      let slot = slotNow();
      if (!slot) {
        let byData = slots.get(scope);
        if (!byData) slots.set(scope, (byData = new WeakMap()));
        byData.set(data, (slot = { cellTypes, byColumn: new Map() }));
      }
      slot.byColumn.delete(column);
      const oldest = slot.byColumn.size >= MAX_SORT_KEY_COLUMNS ? slot.byColumn.keys().next() : undefined;
      if (oldest && !oldest.done) slot.byColumn.delete(oldest.value);
      slot.byColumn.set(column, { keys, collator: sortCollator() });
    },
  };
  return cache;
}

/** Drops the sort keys of `scope`, when its grid unmounts. */
export function releaseSortKeys(scope: object): void {
  slots.delete(scope);
  links.delete(scope);
}

/** How many columns of `scope` hold sort keys for `data` now; for tests. */
export function sortKeyColumnCount(scope: object, data: readonly unknown[]): number {
  return slots.get(scope)?.get(data)?.byColumn.size ?? 0;
}
