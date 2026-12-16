import type { CellType } from "../types";
import type { SortKeyCache, SortKeys } from "../sort-filter/keyed-sort";
import { sortCollator } from "../sort-filter/sort-collator";
import type { AnyColumnDef } from "./types";

/** Most columns whose sort keys one grid keeps; a column holds 4 or 8 bytes per row. */
export const MAX_SORT_KEY_COLUMNS = 4;

type Entry = { keys: SortKeys; collator: Intl.Collator };
type Slot = { cellTypes: Record<string, CellType> | undefined; byColumn: Map<AnyColumnDef, Entry> };

// keyed weakly on the data array, so the keys of replaced rows go with them
const slots = new WeakMap<object, WeakMap<readonly unknown[], Slot>>();

/** The sort keys `scope` keeps per column while `data`, `cellTypes`, the column and the sort locale in scope stay the same. */
export function sortKeyCacheOf(
  scope: object,
  data: readonly unknown[],
  cellTypes: Record<string, CellType> | undefined,
  columnOf: (columnId: string) => AnyColumnDef | undefined,
): SortKeyCache {
  const slotNow = (): Slot | undefined => {
    const slot = slots.get(scope)?.get(data);
    return slot && slot.cellTypes === cellTypes ? slot : undefined;
  };
  return {
    get(columnId) {
      const column = columnOf(columnId);
      const entry = column && slotNow()?.byColumn.get(column);
      return entry && entry.collator === sortCollator() ? entry.keys : undefined;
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
}

/** Drops the sort keys of `scope`, when its grid unmounts. */
export function releaseSortKeys(scope: object): void {
  slots.delete(scope);
}

/** How many columns of `scope` hold sort keys for `data` now; for tests. */
export function sortKeyColumnCount(scope: object, data: readonly unknown[]): number {
  return slots.get(scope)?.get(data)?.byColumn.size ?? 0;
}
