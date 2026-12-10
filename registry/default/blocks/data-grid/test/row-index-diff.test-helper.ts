import type { RowIdOf } from "../store/row-index";

/** Rebuilds the row id map from scratch and returns the row ids where `cached` differs: a missed invalidation lands patches on the wrong rows. */
export function diffRowIndex(cached: ReadonlyMap<string, number>, data: readonly unknown[], getRowId: RowIdOf): string[] {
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
