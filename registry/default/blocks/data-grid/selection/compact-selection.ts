import { at } from "../lib/typed";

/** Half-open integer slice [start, end). */
export type CompactSelectionSlice = readonly [start: number, end: number];

let sharedEmpty: CompactSelection | undefined;
let fromMergedSlices: (slices: readonly CompactSelectionSlice[]) => CompactSelection;

/**
 * Immutable run-length-encoded integer set: sorted, merged, half-open `[start, end)` slices.
 * Used for whole-row/whole-column selection channels; every mutation returns a new instance.
 */
export class CompactSelection {
  private readonly slices: readonly CompactSelectionSlice[];

  private constructor(slices: readonly CompactSelectionSlice[]) {
    this.slices = slices;
  }

  static {
    fromMergedSlices = (slices) => new CompactSelection(slices);
  }

  /** Shared empty singleton. */
  static empty(): CompactSelection {
    if (!sharedEmpty) sharedEmpty = new CompactSelection([]);
    return sharedEmpty;
  }

  /** A selection containing a single index or a single [start, end) range. */
  static fromSingleSelection(input: number | [number, number]): CompactSelection {
    return CompactSelection.empty().add(input);
  }

  /** A selection built from an arbitrary (unsorted, duplicate-tolerant) list of indices. */
  static fromArray(indices: readonly number[]): CompactSelection {
    if (indices.length === 0) return CompactSelection.empty();
    const sorted = [...indices].sort((a, b) => a - b);
    const slices: CompactSelectionSlice[] = [];
    // sorted.length > 0 per the guard above, so index 0 is always present
    let start = at(sorted, 0);
    let end = start + 1;
    for (let i = 1; i < sorted.length; i++) {
      const v = at(sorted, i);
      if (v <= end) {
        if (v + 1 > end) end = v + 1;
      } else {
        slices.push([start, end]);
        start = v;
        end = v + 1;
      }
    }
    slices.push([start, end]);
    return new CompactSelection(slices);
  }

  /** The selection itself when it is a `CompactSelection`; otherwise a copy rebuilt from its indices. */
  static adopt(selection: Pick<CompactSelection, "toArray">): CompactSelection {
    return selection instanceof CompactSelection ? selection : CompactSelection.fromArray(selection.toArray());
  }

  /** Merges a normalized (sorted, non-overlapping) slice into the sorted slice list. */
  private static mergeSlice(slices: readonly CompactSelectionSlice[], toAdd: CompactSelectionSlice): CompactSelectionSlice[] {
    const [addStart, addEnd] = toAdd;
    if (addStart >= addEnd) return [...slices];
    const result: CompactSelectionSlice[] = [];
    let start = addStart;
    let end = addEnd;
    let inserted = false;
    for (const [s, e] of slices) {
      if (e < start) {
        result.push([s, e]);
      } else if (s > end) {
        if (!inserted) {
          result.push([start, end]);
          inserted = true;
        }
        result.push([s, e]);
      } else {
        start = Math.min(start, s);
        end = Math.max(end, e);
      }
    }
    if (!inserted) result.push([start, end]);
    return result;
  }

  /** Returns a new selection with the given index or [start, end) range added. */
  add(input: number | [number, number]): CompactSelection {
    const toAdd: CompactSelectionSlice = typeof input === "number" ? [input, input + 1] : [input[0], input[1]];
    if (toAdd[0] >= toAdd[1]) return this;
    const merged = CompactSelection.mergeSlice(this.slices, toAdd);
    return new CompactSelection(merged);
  }

  /** Returns a new selection with the given index or [start, end) range removed, splitting slices as needed. */
  remove(input: number | [number, number]): CompactSelection {
    const [remStart, remEnd] = typeof input === "number" ? [input, input + 1] : input;
    if (remStart >= remEnd) return this;
    const result: CompactSelectionSlice[] = [];
    for (const [s, e] of this.slices) {
      if (e <= remStart || s >= remEnd) {
        result.push([s, e]);
        continue;
      }
      if (s < remStart) result.push([s, remStart]);
      if (e > remEnd) result.push([remEnd, e]);
    }
    return new CompactSelection(result);
  }

  /** Whether a single index is a member. */
  hasIndex(index: number): boolean {
    for (const [s, e] of this.slices) {
      if (index >= s && index < e) return true;
      if (index < s) break;
    }
    return false;
  }

  /** Whether every index in [start, end) is a member. */
  hasAll(range: [number, number]): boolean {
    const [start, end] = range;
    if (start >= end) return true;
    for (const [s, e] of this.slices) {
      if (start >= s && end <= e) return true;
    }
    return false;
  }

  /** Members inside the sorted, non-overlapping `[start, end)` spans, in one walk over slices and spans. */
  countWithin(spans: readonly CompactSelectionSlice[]): number {
    let count = 0;
    let sliceIndex = 0;
    for (const [start, end] of spans) {
      while (sliceIndex < this.slices.length && at(this.slices, sliceIndex)[1] <= start) sliceIndex++;
      for (let i = sliceIndex; i < this.slices.length; i++) {
        const [s, e] = at(this.slices, i);
        if (s >= end) break;
        count += Math.min(e, end) - Math.max(s, start);
      }
    }
    return count;
  }

  /** Lowest member index, or undefined when empty. */
  first(): number | undefined {
    return this.slices[0]?.[0];
  }

  /** Highest member index, or undefined when empty. */
  last(): number | undefined {
    const lastSlice = this.slices[this.slices.length - 1];
    return lastSlice ? lastSlice[1] - 1 : undefined;
  }

  /** Total member count (not slice count). */
  get length(): number {
    let total = 0;
    for (const [s, e] of this.slices) total += e - s;
    return total;
  }

  /** Shifts every member by `delta` (used to keep row/col selection in sync with insert/delete). Negative results are dropped. */
  offset(delta: number): CompactSelection {
    if (delta === 0) return this;
    const shifted: CompactSelectionSlice[] = [];
    for (const [s, e] of this.slices) {
      const ns = s + delta;
      const ne = e + delta;
      if (ne <= 0) continue;
      shifted.push([Math.max(0, ns), ne]);
    }
    return new CompactSelection(shifted);
  }

  /** The member indices as sorted, merged, half-open `[start, end)` runs. Cheaper than {@link toArray} for a large selection. */
  runs(): readonly (readonly [start: number, end: number])[] {
    return this.slices;
  }

  /** All member indices in ascending order. */
  toArray(): number[] {
    const out: number[] = [];
    for (const [s, e] of this.slices) {
      for (let i = s; i < e; i++) out.push(i);
    }
    return out;
  }

  /** Iterates all member indices in ascending order. */
  [Symbol.iterator](): Iterator<number> {
    const slices = this.slices;
    let sliceIndex = 0;
    let current = slices[0]?.[0] ?? 0;
    return {
      next(): IteratorResult<number> {
        let slice = slices[sliceIndex];
        while (slice !== undefined && current >= slice[1]) {
          sliceIndex++;
          slice = slices[sliceIndex];
          current = slice ? slice[0] : current;
        }
        if (slice === undefined) return { done: true, value: undefined };
        return { done: false, value: current++ };
      },
    };
  }

  /** Structural equality (same merged slices). */
  equals(other: CompactSelection): boolean {
    if (this === other) return true;
    if (this.slices.length !== other.slices.length) return false;
    for (let i = 0; i < this.slices.length; i++) {
      const a = at(this.slices, i);
      const b = at(other.slices, i);
      if (a[0] !== b[0] || a[1] !== b[1]) {
        return false;
      }
    }
    return true;
  }
}

/** A selection of the members of `runs`: half-open `[start, end)` runs in any order, overlapping or empty ones included. */
export function compactSelectionFromRuns(runs: readonly CompactSelectionSlice[]): CompactSelection {
  const sorted = runs.filter(([start, end]) => start < end).sort((a, b) => a[0] - b[0]);
  const first = sorted[0];
  if (!first) return CompactSelection.empty();
  const merged: CompactSelectionSlice[] = [];
  let [start, end] = first;
  for (let i = 1; i < sorted.length; i++) {
    const [s, e] = at(sorted, i);
    if (s <= end) {
      if (e > end) end = e;
    } else {
      merged.push([start, end]);
      start = s;
      end = e;
    }
  }
  merged.push([start, end]);
  return fromMergedSlices(merged);
}

/** Calls `visit` with each member of `runs` in ascending order, stopping after `limit` members. */
export function forEachMember(runs: readonly CompactSelectionSlice[], visit: (index: number) => void, limit = Infinity): void {
  let left = limit;
  for (const [start, end] of runs) {
    for (let index = start; index < end; index++) {
      if (left-- <= 0) return;
      visit(index);
    }
  }
}

/** Member count of `runs`. */
export function runsLength(runs: readonly CompactSelectionSlice[]): number {
  let total = 0;
  for (const [start, end] of runs) total += Math.max(0, end - start);
  return total;
}
