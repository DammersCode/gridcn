/** True only on CI. The vitest `define` writes the string "false" into `process.env.CI` locally, so a truthiness check on it is wrong. */
export const IS_CI = String(import.meta.env.CI) === "true";

/** `factor` on CI, 1 elsewhere. Scales an absolute budget; never scale a same-run reference. */
export function ciFactor(factor = 2, ci = IS_CI): number {
  return ci ? factor : 1;
}

/** Fastest of `runs` runs in milliseconds: load only slows single runs. */
export function bestMs(fn: () => unknown, runs = 5): number {
  let best = Infinity;
  for (let i = 0; i < runs; i++) {
    const start = performance.now();
    fn();
    best = Math.min(best, performance.now() - start);
  }
  return best;
}

/** Fastest runs of `subject` and `reference` in turn, until their ratio is under `bound` or `maxRounds` ran; load only slows runs, so a regression still fails. */
export function fastestRatio(subject: () => unknown, reference: () => unknown, bound: number, { warmup = 1, minRounds = 3, maxRounds = 40 } = {}): { ratio: number; subjectMs: number; referenceMs: number } {
  let subjectMs = Infinity;
  let referenceMs = Infinity;
  for (let round = 0; round < warmup + maxRounds; round++) {
    let start = performance.now();
    subject();
    const subjectRun = performance.now() - start;
    start = performance.now();
    reference();
    const referenceRun = performance.now() - start;
    if (round < warmup) continue;
    subjectMs = Math.min(subjectMs, subjectRun);
    referenceMs = Math.min(referenceMs, referenceRun);
    if (round + 1 - warmup >= minRounds && subjectMs / referenceMs < bound) break;
  }
  return { ratio: subjectMs / referenceMs, subjectMs, referenceMs };
}

/** Median of `measure(aMs, bMs)` over rounds that time `a` then `b`; a hybrid CPU moves a busy process to a slower core mid-test. */
export function pairedMedian(a: () => unknown, b: () => unknown, measure: (aMs: number, bMs: number) => number, rounds = 5): number {
  const results: number[] = [];
  for (let round = 0; round < rounds; round++) {
    const aStart = performance.now();
    a();
    const bStart = performance.now();
    b();
    results.push(measure(bStart - aStart, performance.now() - bStart));
  }
  return results.sort((x, y) => x - y)[Math.floor(rounds / 2)]!;
}

/** Same-run reference for a prefix build: one call, one finite check, one clamp, and one add per row. Coverage instruments this file like the source it is compared with. */
export function plainPrefix(count: number, valueOf: (index: number) => number | undefined): Float64Array {
  const prefix = new Float64Array(count + 1);
  for (let i = 0; i < count; i++) {
    const raw = valueOf(i);
    prefix[i + 1] = prefix[i]! + (typeof raw === "number" && Number.isFinite(raw) && raw >= 1 ? Math.min(10_000, Math.max(1, Math.round(raw))) : 1);
  }
  return prefix;
}

/** Same-run reference for one pass over a view index: one read and one mark check per entry. Coverage instruments this file like the source it is compared with. */
export function plainMarkScan(view: readonly number[], mark: Uint8Array): number {
  let hits = 0;
  for (let i = 0; i < view.length; i++) {
    const row = view[i] ?? 0;
    if (row < mark.length && mark[row] === 1) hits++;
  }
  return hits;
}

/** Same-run reference for a uniform row lookup: one clamped division. Coverage instruments this file like the source it is compared with. */
export function plainUniformIndex(y: number, rowCount: number, rowHeight: number): number {
  return Math.max(0, Math.min(rowCount - 1, Math.floor(y / rowHeight)));
}

/** Same-run CPU speed probe for wall-clock tests that have no work mix to mirror, such as browser long-task totals. */
export function plainLoopMs(): number {
  return bestMs(() => {
    let sum = 0;
    for (let i = 0; i < 2_000_000; i++) sum += Math.sqrt(i);
    return sum;
  });
}

export type BudgetOptions = {
  /** Milliseconds that pass on an idle machine with no reference slowdown. */
  floor: number;
  /** Highest budget, so a regression still fails when the reference is slow. */
  cap: number;
  /** Multiple of the same-run reference that raises the budget above the floor. */
  k?: number;
  /** Same-run milliseconds of a plain loop with the work's mix. Omit for a fixed floor. */
  reference?: number;
  /** CI widening of floor and cap only; the reference term stays as measured. */
  ciFactor?: number;
  ci?: boolean;
};

/** `min(CI x cap, max(CI x floor, k x reference))`: load raises the budget from the floor toward the cap. */
export function budget({ floor, cap, k = 1, reference = 0, ciFactor: factor = 2, ci = IS_CI }: BudgetOptions): number {
  const scale = ciFactor(factor, ci);
  return Math.min(scale * cap, Math.max(scale * floor, k * reference));
}

/** Same-run reference for a TSV parse: one read per character, one slice per field. */
export function plainTsvSplit(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let start = 0;
  for (let i = 0; i <= text.length; i++) {
    const ch = i < text.length ? text[i] : "\n";
    if (ch !== "\t" && ch !== "\n") continue;
    row.push(text.slice(start, i));
    start = i + 1;
    if (ch === "\n") {
      rows.push(row);
      row = [];
    }
  }
  return rows;
}

/** Same-run reference for a lookup by row id: one map entry per row, the first of a duplicate id kept. */
export function plainIdMap<T>(rows: readonly T[], getRowId: (row: T) => string): Map<string, number> {
  const ids = new Map<string, number>();
  for (let i = 0; i < rows.length; i++) {
    const id = getRowId(rows[i]!);
    if (!ids.has(id)) ids.set(id, i);
  }
  return ids;
}

/** Same-run reference for a batch of cell writes: one new row object per write. */
export function plainRowWrites<T extends object>(rows: readonly T[], writes: readonly { index: number; key: string; value: unknown }[]): T[] {
  const next = rows.slice();
  for (const { index, key, value } of writes) next[index] = { ...next[index]!, [key]: value };
  return next;
}
