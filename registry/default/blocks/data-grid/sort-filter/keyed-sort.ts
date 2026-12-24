import type { SortSpec } from "../types";
import type { CellAccessor } from "./build-view-index";
import { presortForCollator } from "./collator-presort";
import { sortCollator } from "./sort-collator";
import { at } from "../lib/typed";
import { createWarnOnce } from "../is-dev";

declare const process: { env: { NODE_ENV?: string | undefined } };
const warnStaleOnce = createWarnOnce();

/** Below this many rows the comparator-chain sort wins on setup cost, so the keyed sort stays out. */
export const KEYED_SORT_MIN_ROWS = 256;

/** Below this many distinct texts the plain collator sort costs less than building the presort's rank table on a first sort. */
export const PRESORT_MIN_TEXTS = 1024;

/** What a {@link SortKeyReader} returns for an empty cell. */
export const EMPTY_SORT_VALUE: unique symbol = Symbol("empty-sort-value");

/**
 * Reads one column's raw sort values for the keyed sort. `kind: "number"` promises that the column
 * orders finite numbers by `a - b`; `kind: "text"` promises that it orders strings by `localeCompare`;
 * `kind: "ranked"` promises that it orders strings by its own consistent `compare`, and strings that compare
 * as equal share a rank. `kind: "untyped"` orders finite numbers by `a - b` before any other value, which orders by its text.
 * `read` returns {@link EMPTY_SORT_VALUE} for a cell that sorts last in both directions.
 */
export type SortKeyReader =
  | { kind: "number" | "text" | "untyped"; read(rowIndex: number): unknown }
  | { kind: "ranked"; compare: (a: string, b: string) => number; read(rowIndex: number): unknown };

/** A value the untyped sort orders by number: a finite `number`. */
export const isSortNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

const LITTLE_ENDIAN = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;

/** One column's sort keys by position. `emptyKey` is the key of an empty cell in a column without `hi`. */
export type SortKeys = { lo: Uint32Array; hi: Uint32Array | null; bytes: number; emptyKey: number };
type Keys = SortKeys;

/** Keeps a column's ascending keys of every data row between sorts; the owner drops them when the rows, the column or the sort locale change. */
export type SortKeyCache = { get(columnId: string): SortKeys | undefined; set(columnId: string, keys: SortKeys): void };

const ALL_ONES = 0xffffffff;

/**
 * Number keys: the IEEE-754 bits, flipped so unsigned integer order equals numeric order. Descending
 * inverts every bit. An empty cell takes the all-ones key, which no finite number maps to, so it sorts
 * last in both directions. Returns `null` for a value the plain comparator would not order by `a - b`.
 * With `nanOrdersByText`, a NaN keys as the text "NaN" orders against numbers: after every number, first when descending.
 */
function numberKeys(indices: readonly number[], read: (row: number) => unknown, descending: boolean, nanOrdersByText: boolean): Keys | null {
  const count = indices.length;
  const lo = new Uint32Array(count);
  const hi = new Uint32Array(count);
  const float = new Float64Array(1);
  const bits = new Uint32Array(float.buffer);
  for (let position = 0; position < count; position++) {
    const value = read(indices[position] ?? 0);
    if (value === EMPTY_SORT_VALUE) {
      lo[position] = 0xffffffff;
      hi[position] = 0xffffffff;
      continue;
    }
    if (typeof value === "number" && value !== value && nanOrdersByText) {
      lo[position] = descending ? 0 : 0xfffffffe;
      hi[position] = descending ? 0 : 0xffffffff;
      continue;
    }
    if (typeof value !== "number" || value !== value) return null;
    float[0] = value === 0 ? 0 : value;
    let high = bits[1] ?? 0;
    let low = bits[0] ?? 0;
    if (high & 0x80000000) {
      high = ~high;
      low = ~low;
    } else {
      high |= 0x80000000;
    }
    if (descending) {
      high = ~high;
      low = ~low;
    }
    lo[position] = low;
    hi[position] = high;
  }
  return { lo, hi, bytes: 8, emptyKey: ALL_ONES };
}

/**
 * Text keys: the dense rank of each row's string under `compare`, so equal strings (and strings the
 * comparator calls equal) share a key. Only the distinct strings are sorted. `readText` returns `null`
 * for an empty cell, which takes the largest key in both directions; it returns `undefined` for a value
 * the keyed sort cannot rank. `sortOrder` is a compare, or a collator, whose order is presorted and then checked.
 */
function textKeys(
  count: number,
  readText: (position: number) => string | null | undefined,
  sortOrder: Intl.Collator | ((a: string, b: string) => number),
  descending: boolean,
): Keys | null {
  const compare = typeof sortOrder === "function" ? sortOrder : sortOrder.compare;
  const ids = new Uint32Array(count);
  const idOf = new Map<string, number>();
  const distinct: string[] = [];
  const EMPTY_ID = 0xffffffff;
  for (let position = 0; position < count; position++) {
    const text = readText(position);
    if (text === undefined) return null;
    if (text === null) {
      ids[position] = EMPTY_ID;
      continue;
    }
    let id = idOf.get(text);
    if (id === undefined) {
      id = distinct.length;
      idOf.set(text, id);
      distinct.push(text);
    }
    ids[position] = id;
  }
  const byText = (a: number, b: number): number => compare(distinct[a] ?? "", distinct[b] ?? "");
  const rankOfId = new Uint32Array(distinct.length);
  /** Dense ranks along `order` (distinct ids), or -1 at the first pair out of order. */
  const assignRanks = (order: ArrayLike<number>): number => {
    let rank = 0;
    for (let i = 0; i < order.length; i++) {
      const id = order[i] ?? 0;
      if (i > 0) {
        const step = byText(order[i - 1] ?? 0, id);
        if (step > 0) return -1;
        if (step !== 0) rank++;
      }
      rankOfId[id] = rank;
    }
    return rank;
  };
  // Sorted input passes the first check; the presort spares most collator calls, and the check keeps it exact.
  let order: Uint32Array = Uint32Array.from(distinct, (_, id) => id);
  let rank = assignRanks(order);
  if (rank < 0) {
    // descending input: the reversed order passes the check before the presort runs
    const reversed = order.slice().reverse();
    const reversedRank = assignRanks(reversed);
    if (reversedRank >= 0) {
      order = reversed;
      rank = reversedRank;
    }
  }
  const presorted = rank < 0 && typeof sortOrder !== "function" && distinct.length >= PRESORT_MIN_TEXTS ? presortForCollator(distinct, sortOrder) : null;
  if (presorted) {
    order = presorted;
    rank = assignRanks(order);
  }
  // a plain array: its sort finds the runs of sorted and reversed input, a typed array sort does not
  if (rank < 0) rank = assignRanks(Array.from(order).sort(byText));
  const emptyKey = distinct.length === 0 ? 0 : rank + 1;
  const lo = ids;
  for (let position = 0; position < count; position++) {
    const id = ids[position] ?? 0;
    lo[position] = id === EMPTY_ID ? emptyKey : descending ? rank - (rankOfId[id] ?? 0) : (rankOfId[id] ?? 0);
  }
  return { lo, hi: null, bytes: rankBytes(emptyKey), emptyKey };
}

const rankBytes = (emptyKey: number): number => (emptyKey > 0xffffff ? 4 : emptyKey > 0xffff ? 3 : emptyKey > 0xff ? 2 : 1);

type Buffers = { order: Uint32Array; spareOrder: Uint32Array; lo: Uint32Array; spareLo: Uint32Array; hi: Uint32Array; spareHi: Uint32Array };

/**
 * One stable least-significant-digit radix sort of `buffers.order` by `keys`. A byte that is the same in
 * every key is skipped. Returns the buffers with `order` holding the new order.
 */
function radixStage(buffers: Buffers, keys: Keys, count: number): Buffers {
  let { order, spareOrder, lo, spareLo, hi, spareHi } = buffers;
  const highKeys = keys.hi;
  const hasHigh = highKeys !== null;
  for (let i = 0; i < count; i++) {
    const row = order[i] ?? 0;
    lo[i] = keys.lo[row] ?? 0;
    if (highKeys) hi[i] = highKeys[row] ?? 0;
  }
  // Typed-array reads below stay in range by construction; `?? 0` only answers noUncheckedIndexedAccess and never fires.
  // The increments stay inline: a first sort runs in tiers that do not inline a helper call.
  const counts = new Uint32Array(8 * 256);
  for (let i = 0; i < count; i++) {
    const low = lo[i] ?? 0;
    let at = low & 0xff;
    counts[at] = (counts[at] ?? 0) + 1;
    at = 256 + ((low >>> 8) & 0xff);
    counts[at] = (counts[at] ?? 0) + 1;
    at = 512 + ((low >>> 16) & 0xff);
    counts[at] = (counts[at] ?? 0) + 1;
    at = 768 + (low >>> 24);
    counts[at] = (counts[at] ?? 0) + 1;
    if (hasHigh) {
      const high = hi[i] ?? 0;
      at = 1024 + (high & 0xff);
      counts[at] = (counts[at] ?? 0) + 1;
      at = 1280 + ((high >>> 8) & 0xff);
      counts[at] = (counts[at] ?? 0) + 1;
      at = 1536 + ((high >>> 16) & 0xff);
      counts[at] = (counts[at] ?? 0) + 1;
      at = 1792 + (high >>> 24);
      counts[at] = (counts[at] ?? 0) + 1;
    }
  }
  const offsets = new Uint32Array(256);
  for (let pass = 0; pass < keys.bytes; pass++) {
    const base = pass * 256;
    let single = false;
    let sum = 0;
    for (let bucket = 0; bucket < 256; bucket++) {
      const size = counts[base + bucket] ?? 0;
      if (size === count) single = true;
      offsets[bucket] = sum;
      sum += size;
    }
    if (single) continue;
    const useHigh = pass >= 4;
    const shift = (pass & 3) * 8;
    if (useHigh) {
      for (let i = 0; i < count; i++) {
        const high = hi[i] ?? 0;
        const bucket = (high >>> shift) & 0xff;
        const target = offsets[bucket] ?? 0;
        offsets[bucket] = target + 1;
        spareOrder[target] = order[i] ?? 0;
        spareLo[target] = lo[i] ?? 0;
        spareHi[target] = high;
      }
      [hi, spareHi] = [spareHi, hi];
    } else if (hasHigh) {
      for (let i = 0; i < count; i++) {
        const low = lo[i] ?? 0;
        const bucket = (low >>> shift) & 0xff;
        const target = offsets[bucket] ?? 0;
        offsets[bucket] = target + 1;
        spareOrder[target] = order[i] ?? 0;
        spareLo[target] = low;
        spareHi[target] = hi[i] ?? 0;
      }
      [hi, spareHi] = [spareHi, hi];
    } else {
      for (let i = 0; i < count; i++) {
        const low = lo[i] ?? 0;
        const bucket = (low >>> shift) & 0xff;
        const target = offsets[bucket] ?? 0;
        offsets[bucket] = target + 1;
        spareOrder[target] = order[i] ?? 0;
        spareLo[target] = low;
      }
    }
    [order, spareOrder] = [spareOrder, order];
    [lo, spareLo] = [spareLo, lo];
  }
  return { order, spareOrder, lo, spareLo, hi, spareHi };
}

/** The keys of `rows` in one direction, from a column's ascending keys by data index. An empty cell keeps its key; a NaN key flips with the numbers. */
function keysOfRows(ascending: Keys, rows: readonly number[], descending: boolean): Keys {
  const count = rows.length;
  const lo = new Uint32Array(count);
  const highKeys = ascending.hi;
  const hi = highKeys ? new Uint32Array(count) : null;
  const { emptyKey } = ascending;
  for (let position = 0; position < count; position++) {
    const row = rows[position] ?? 0;
    const low = ascending.lo[row] ?? 0;
    if (highKeys && hi) {
      const high = highKeys[row] ?? 0;
      const flip = descending && !(low === ALL_ONES && high === ALL_ONES);
      lo[position] = flip ? ~low : low;
      hi[position] = flip ? ~high : high;
    } else {
      lo[position] = descending && low !== emptyKey ? emptyKey - 1 - low : low;
    }
  }
  return { lo, hi, bytes: ascending.bytes, emptyKey };
}

/** A column's keys for `indices`: from the accessor's kept ascending keys, which a sort of every row builds, else built for these rows. */
function keysFor(indices: readonly number[], accessor: CellAccessor, sort: SortSpec, rowCount: number): Keys | null {
  const descending = sort.direction === "desc";
  const cache = accessor.sortKeyCache;
  if (!cache) return buildKeys(indices, accessor, sort.columnId, descending);
  // indices ascend without repeats, so a full count is every row
  const everyRow = indices.length === rowCount;
  let ascending = cache.get(sort.columnId);
  const kept = ascending !== undefined;
  if (!ascending && everyRow) {
    ascending = buildKeys(indices, accessor, sort.columnId, false) ?? undefined;
    if (ascending) cache.set(sort.columnId, ascending);
  }
  if (!ascending || ascending.lo.length !== rowCount) return buildKeys(indices, accessor, sort.columnId, descending);
  if (kept && process.env.NODE_ENV !== "production") warnIfStale(ascending, accessor, sort.columnId, rowCount);
  return everyRow && !descending ? ascending : keysOfRows(ascending, indices, descending);
}

/** Dev only: rebuilds kept keys and warns once per column when a row changed in place; the order stays as in production. */
function warnIfStale(kept: Keys, accessor: CellAccessor, columnId: string, rowCount: number): void {
  const fresh = buildKeys(Array.from({ length: rowCount }, (_, row) => row), accessor, columnId, false);
  if (fresh && sameKeys(fresh, kept)) return;
  warnStaleOnce(columnId, `[data-grid] Rows of column "${columnId}" changed without a new \`data\` array, so the sort uses their old values. Change rows with updateCells, updateRows or commitChange, or pass a new data array (https://gridcn.vercel.app/docs/events-state/data-change-events#read-only-rows).`);
}

function sameKeys(a: Keys, b: Keys): boolean {
  if (a.lo.length !== b.lo.length || a.emptyKey !== b.emptyKey || (a.hi === null) !== (b.hi === null)) return false;
  for (let i = 0; i < a.lo.length; i++) {
    if (a.lo[i] !== b.lo[i] || a.hi?.[i] !== b.hi?.[i]) return false;
  }
  return true;
}

/** How a column's text keys read a row (`null` for an empty cell, `undefined` for a value they cannot rank) and order two texts. */
type TextSource = { read: (row: number) => string | null | undefined; order: Intl.Collator | ((a: string, b: string) => number) };

function textSourceOf(accessor: CellAccessor, columnId: string, reader: SortKeyReader | undefined): TextSource {
  if (!reader || reader.kind === "untyped") {
    return { read: (row) => accessor.getText(row, columnId) || null, order: sortCollator() };
  }
  return {
    read: (row) => {
      const value = reader.read(row);
      if (value === EMPTY_SORT_VALUE) return null;
      return typeof value === "string" ? value : undefined;
    },
    order: reader.kind === "ranked" ? reader.compare : sortCollator(),
  };
}

function buildKeys(indices: readonly number[], accessor: CellAccessor, columnId: string, descending: boolean): Keys | null {
  const reader = accessor.sortKeys?.(columnId);
  if (reader?.kind === "number") return numberKeys(indices, reader.read, descending, true);
  if (reader?.kind === "untyped") {
    const numbers = numberKeys(indices, reader.read, descending, false);
    if (numbers) return numbers;
    // Numbers mixed with text need the two-tier comparator; text alone keys exactly by its collation.
    if (indices.some((row) => isSortNumber(reader.read(row)))) return null;
  }
  if (!reader && accessor.compare?.(columnId)) return null;
  const { read, order } = textSourceOf(accessor, columnId, reader);
  return textKeys(indices.length, (position) => read(indices[position] ?? 0), order, descending);
}

/** Where the rows of one data array sit in the next one: the new index of each row (-1 for a removed row), and the new indices of the rows it did not hold. */
export type RowAlignment = { nextIndexOf: Int32Array; added: readonly number[] };

/**
 * The ascending keys {@link buildKeys} gives for every row after a few rows changed, from the `kept` keys of the rows before:
 * only the added rows are read and ranked. `null` when the column needs a fresh build.
 */
export function deriveSortKeys(kept: SortKeys, accessor: CellAccessor, columnId: string, alignment: RowAlignment, rowCount: number): SortKeys | null {
  return kept.hi ? deriveNumberKeys(kept.lo, kept.hi, accessor, columnId, alignment, rowCount) : deriveTextKeys(kept, accessor, columnId, alignment, rowCount);
}

function deriveNumberKeys(keptLo: Uint32Array, keptHi: Uint32Array, accessor: CellAccessor, columnId: string, { nextIndexOf, added }: RowAlignment, rowCount: number): SortKeys | null {
  const own = buildKeys(added, accessor, columnId, false);
  if (!own?.hi) return null;
  const lo = new Uint32Array(rowCount);
  const hi = new Uint32Array(rowCount);
  for (let row = 0; row < nextIndexOf.length; row++) {
    const index = nextIndexOf[row] ?? -1;
    if (index < 0) continue;
    lo[index] = keptLo[row] ?? 0;
    hi[index] = keptHi[row] ?? 0;
  }
  for (let i = 0; i < added.length; i++) {
    lo[at(added, i)] = own.lo[i] ?? 0;
    hi[at(added, i)] = own.hi[i] ?? 0;
  }
  return { lo, hi, bytes: 8, emptyKey: ALL_ONES };
}

function deriveTextKeys(kept: SortKeys, accessor: CellAccessor, columnId: string, { nextIndexOf, added }: RowAlignment, rowCount: number): SortKeys | null {
  const reader = accessor.sortKeys?.(columnId);
  if (reader?.kind === "number" || (reader?.kind === "untyped" && added.some((row) => isSortNumber(reader.read(row))))) return null;
  const { read, order } = textSourceOf(accessor, columnId, reader);
  const compare = typeof order === "function" ? order : order.compare;
  // One row per kept rank stands for its text; a rank whose rows all left closes up.
  const rowOfRank = new Int32Array(kept.emptyKey).fill(-1);
  for (let row = 0; row < nextIndexOf.length; row++) {
    const index = nextIndexOf[row] ?? -1;
    const key = kept.lo[row] ?? 0;
    if (index >= 0 && key !== kept.emptyKey) rowOfRank[key] = index;
  }
  const ranks: number[] = [];
  for (let rank = 0; rank < rowOfRank.length; rank++) if ((rowOfRank[rank] ?? -1) >= 0) ranks.push(rank);
  const placed: { row: number; text: string; slot: number; held: boolean }[] = [];
  const emptyRows: number[] = [];
  for (const row of added) {
    const text = read(row);
    if (text === undefined) return null;
    if (text === null) {
      emptyRows.push(row);
      continue;
    }
    let low = 0;
    let high = ranks.length;
    let held = false;
    while (low < high && !held) {
      const middle = (low + high) >>> 1;
      const step = compare(read(rowOfRank[at(ranks, middle)] ?? 0) ?? "", text);
      if (step === 0) [low, held] = [middle, true];
      else if (step < 0) low = middle + 1;
      else high = middle;
    }
    placed.push({ row, text, slot: low, held });
  }
  // A new text goes before the kept rank at its slot, so a held text comes after the new ones there.
  placed.sort((a, b) => a.slot - b.slot || Number(a.held) - Number(b.held) || compare(a.text, b.text));
  const lo = new Uint32Array(rowCount);
  const nextRank = new Uint32Array(kept.emptyKey + 1);
  let rank = 0;
  let k = 0;
  for (let slot = 0; slot <= ranks.length; slot++) {
    let last: string | null = null;
    for (let entry = placed[k]; entry?.slot === slot && !entry.held; entry = placed[++k]) {
      if (last !== null && compare(last, entry.text) !== 0) rank++;
      last = entry.text;
      lo[entry.row] = rank;
    }
    if (last !== null) rank++;
    for (let entry = placed[k]; entry?.slot === slot; entry = placed[++k]) lo[entry.row] = rank;
    if (slot < ranks.length) nextRank[at(ranks, slot)] = rank++;
  }
  // An untyped column of only empty cells keys as numbers.
  if (rank === 0 && reader?.kind === "untyped") return null;
  nextRank[kept.emptyKey] = rank;
  for (const row of emptyRows) lo[row] = rank;
  for (let row = 0; row < nextIndexOf.length; row++) {
    const index = nextIndexOf[row] ?? -1;
    if (index >= 0) lo[index] = nextRank[kept.lo[row] ?? 0] ?? 0;
  }
  return { lo, hi: null, bytes: rankBytes(rank), emptyKey: rank };
}

/**
 * Sorts `indices` (ascending data indices) by `sorts` without a per-comparison callback: each sort
 * column becomes an unsigned integer key per row, and one stable radix pass per key byte orders the
 * rows from the last sort column to the first. A tie on every key keeps data order. Returns `null`
 * when any column cannot be keyed exactly, and the caller then runs the comparator-chain sort.
 */
export function sortByKeys(indices: readonly number[], accessor: CellAccessor, sorts: readonly SortSpec[], rowCount: number): number[] | null {
  if (!LITTLE_ENDIAN) return null;
  const count = indices.length;
  if (sorts.some((sort) => !accessor.sortKeys?.(sort.columnId) && accessor.compare?.(sort.columnId))) return null;
  const keys: Keys[] = [];
  for (const sort of sorts) {
    const column = keysFor(indices, accessor, sort, rowCount);
    if (!column) return null;
    keys.push(column);
  }
  const order = new Uint32Array(count);
  for (let i = 0; i < count; i++) order[i] = i;
  let buffers: Buffers = {
    order,
    spareOrder: new Uint32Array(count),
    lo: new Uint32Array(count),
    spareLo: new Uint32Array(count),
    hi: new Uint32Array(keys.some((column) => column.hi) ? count : 0),
    spareHi: new Uint32Array(keys.some((column) => column.hi) ? count : 0),
  };
  for (let i = keys.length - 1; i >= 0; i--) buffers = radixStage(buffers, at(keys, i), count);
  const result = new Array<number>(count);
  for (let i = 0; i < count; i++) result[i] = indices[buffers.order[i] ?? 0] ?? 0;
  return result;
}
