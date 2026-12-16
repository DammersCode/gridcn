import type { CompactSelectionSlice } from "./compact-selection";

/** The members of the sorted, merged runs `a` that the sorted, merged runs `b` do not hold. */
export function subtractRuns(a: readonly CompactSelectionSlice[], b: readonly CompactSelectionSlice[]): CompactSelectionSlice[] {
  const out: CompactSelectionSlice[] = [];
  let j = 0;
  for (const [start, end] of a) {
    let from = start;
    while (j < b.length && (b[j]?.[1] ?? Infinity) <= from) j++;
    for (let k = j; k < b.length && from < end; k++) {
      const [bStart, bEnd] = b[k] ?? [end, end];
      if (bStart >= end) break;
      if (bStart > from) out.push([from, bStart]);
      from = Math.max(from, bEnd);
    }
    if (from < end) out.push([from, end]);
  }
  return out;
}
