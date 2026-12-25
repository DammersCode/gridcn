import type { DataChange, DataOp } from "../types";
import { defaultGetRowId } from "../store/types";
import { at as itemAt } from "../lib/typed";
import { warnDev } from "../is-dev";

/** Inverts a single operation: update swaps row/prev, insert becomes delete, delete becomes insert. */
function invertOp<TData>(op: DataOp<TData>): DataOp<TData> {
  switch (op.type) {
    case "update":
      return {
        type: "update",
        rowId: op.rowId,
        row: op.prev,
        prev: op.row,
        cells: op.cells?.map((cell) => ({
          columnId: cell.columnId,
          value: cell.prev,
          prev: cell.value,
        })),
      };
    case "insert":
      return { type: "delete", rowId: op.rowId, row: op.row, index: op.index };
    case "delete":
      return { type: "insert", rowId: op.rowId, row: op.row, index: op.index };
    // the row sits at `op.to` after the move, so undoing swaps the two snapshot positions
    case "move":
      return { type: "move", rowId: op.rowId, row: op.row, from: op.to, to: op.from };
  }
}

/**
 * Produces the change that undoes `change`: each operation is inverted and the operation
 * order is reversed (so a batch unwinds in the correct dependency order). `source` tags the result;
 * pass `"rollback"` to revert a failed optimistic save so an `onDataChange` handler can tell it from an undo.
 */
export function invertChange<TData>(change: DataChange<TData>, source: "history" | "rollback" = "history"): DataChange<TData> {
  return {
    ops: [...change.ops].reverse().map(invertOp),
    source,
    label: change.label,
  };
}

/**
 * Applies a change to `data` immutably in O(n + k log(n + k)), returning a new array.
 * Rows are located by id (never by the operation's stored index, which is only a
 * hint for where an insert lands). If an id referenced by an
 * update/delete operation is no longer present (row was deleted by a later change),
 * that operation is skipped silently rather than throwing.
 *
 * `index` convention: update/delete operation indices are informational only (those operations are
 * row-id-based). An insert's `index` is the row's slot in the resulting array, after all of the
 * batch's inserts are in place (the natural output of an insert-rows or duplicate-rows emitter).
 * `getRowId` defaults to the row's `id` field, as in the grid; a row type without an `id`, or with an optional one, needs it.
 * Inserts are applied in ascending-index order regardless of their order in `ops`, so a multi-row
 * batch (including one produced by inverting a delete batch) round-trips through invertChange.
 */
export function applyChange<TData extends { id: string | number }>(data: readonly TData[], change: DataChange<TData>, getRowId?: (row: TData, index: number) => string): TData[];
export function applyChange<TData>(data: readonly TData[], change: DataChange<TData>, getRowId: (row: TData, index: number) => string): TData[];
export function applyChange<TData>(data: readonly TData[], change: DataChange<TData>, getRowId: (row: TData, index: number) => string = defaultGetRowId): TData[] {
  return applyChangeWith(data, change, getRowId);
}

/** The options of `applyChange`. */
export type ApplyChangeOptions<TData> = {
  /** Picks the row an `update` operation writes, given the row currently in `data`. Default: the operation's own `row`. */
  rowOfUpdate?: ((op: Extract<DataOp<TData>, { type: "update" }>, current: TData) => TData) | undefined;
  /** The first data index of each id an update names, such as the grid's row index (`dataIndexesOf`). An update-only change then reads no row id. */
  indexById?: ReadonlyMap<string, number> | undefined;
};

/** {@link applyChange} with options; internal to the add-ons, not on the consumer barrel. */
export function applyChangeWith<TData>(
  data: readonly TData[],
  change: DataChange<TData>,
  getRowId: (row: TData, index: number) => string,
  { rowOfUpdate, indexById: knownIndexes }: ApplyChangeOptions<TData> = {},
): TData[] {
  if (change.ops.every((op) => op.type === "update")) return applyUpdates(data, change.ops, knownIndexes ?? firstIndexOfIds(data, new Set(change.ops.map((op) => op.rowId)), getRowId), rowOfUpdate);
  // an insert names no row of the data, so an append to a long log reads no row id
  if (change.ops.every((op) => op.type === "insert")) return insertRows(data, change.ops);
  const indexById = new Map<string, number>();
  const idByIndex = new Array<string>(data.length);
  let hasDuplicateId = false;
  for (let i = 0; i < data.length; i++) {
    const id = getRowId(itemAt(data, i), i);
    idByIndex[i] = id;
    if (indexById.has(id)) hasDuplicateId = true;
    else indexById.set(id, i);
  }

  const deleteIndices = new Set<number>();
  const inserts: InsertOp<TData>[] = [];
  let postDelete: TData[];

  if (!hasDuplicateId) {
    const updateById = new Map<string, TData>();
    for (const op of change.ops) {
      if (op.type === "insert") {
        inserts.push(op);
        continue;
      }
      const idx = indexById.get(op.rowId);
      if (idx === undefined) continue;
      if (op.type === "update") updateById.set(op.rowId, rowOfUpdate ? rowOfUpdate(op, itemAt(data, idx)) : op.row);
      else if (op.type === "delete") deleteIndices.add(idx);
      // a move is a delete + insert of the same row: the insert lands at the row's post-move slot
      else {
        deleteIndices.add(idx);
        inserts.push({ type: "insert", rowId: op.rowId, row: op.row, index: op.to });
      }
    }

    postDelete = [];
    for (let i = 0; i < data.length; i++) {
      if (deleteIndices.has(i)) continue;
      const id = itemAt(idByIndex, i);
      const updated = updateById.get(id);
      postDelete.push(updated !== undefined ? updated : itemAt(data, i));
    }
  } else {
    // Duplicate row ids are invalid; when they occur, each operation targets the first occurrence not yet deleted.
    const indicesById = new Map<string, number[]>();
    for (let i = 0; i < data.length; i++) {
      const id = itemAt(idByIndex, i);
      const indices = indicesById.get(id);
      if (indices) indices.push(i);
      else indicesById.set(id, [i]);
    }

    const opsById = new Map<string, DataOp<TData>[]>();
    for (const op of change.ops) {
      if (op.type === "insert") {
        inserts.push(op);
        continue;
      }
      const ops = opsById.get(op.rowId);
      if (ops) ops.push(op);
      else opsById.set(op.rowId, [op]);
    }

    const updateByIndex = new Map<number, TData>();
    for (const idOps of opsById.values()) {
      const indices = indicesById.get(itemAt(idOps, 0).rowId);
      if (!indices) continue;
      let next = 0;
      for (const op of idOps) {
        if (next >= indices.length) break;
        const target = itemAt(indices, next);
        if (op.type === "update") {
          updateByIndex.set(target, rowOfUpdate ? rowOfUpdate(op, itemAt(data, target)) : op.row);
        } else {
          deleteIndices.add(target);
          if (op.type === "move") inserts.push({ type: "insert", rowId: op.rowId, row: op.row, index: op.to });
          next++;
        }
      }
    }

    postDelete = [];
    for (let i = 0; i < data.length; i++) {
      if (deleteIndices.has(i)) continue;
      postDelete.push(updateByIndex.get(i) ?? itemAt(data, i));
    }
  }

  return inserts.length === 0 ? postDelete : insertRows(postDelete, inserts);
}

type InsertOp<TData> = Extract<DataOp<TData>, { type: "insert" }>;

function insertRows<TData>(rows: readonly TData[], inserts: readonly InsertOp<TData>[]): TData[] {
  // a negative or NaN index inserts at the start, so no two rows compete for one slot
  const sorted = inserts.map((op) => ({ row: op.row, index: Math.max(0, op.index) || 0 })).sort((a, b) => a.index - b.index);
  const total = rows.length + sorted.length;

  // Fenwick slot placement keeps the clamped insert order.
  const bit = new Int32Array(total + 1);
  for (let i = 1; i <= total; i++) bit[i] = i & -i;
  const insertAt = new Int32Array(total).fill(-1);
  const addFree = (pos: number) => {
    for (let i = pos + 1; i <= total; i += i & -i) bit[i] = (bit[i] ?? 0) - 1;
  };
  const findFreeSlot = (rank: number): number => {
    let idx = 0;
    let target = rank;
    let mask = 1 << Math.floor(Math.log2(total));
    while (mask !== 0) {
      const next = idx + mask;
      if (next <= total && itemAt(bit, next) < target) {
        idx = next;
        target -= itemAt(bit, next);
      }
      mask >>= 1;
    }
    return idx;
  };

  for (let q = sorted.length - 1; q >= 0; q--) {
    const at = Math.min(itemAt(sorted, q).index, rows.length + q);
    const pos = findFreeSlot(at + 1);
    insertAt[pos] = q;
    addFree(pos);
  }

  const out = new Array<TData>(total);
  let original = 0;
  for (let pos = 0; pos < total; pos++) {
    const q = itemAt(insertAt, pos);
    out[pos] = q === -1 ? itemAt(rows, original++) : itemAt(sorted, q).row;
  }
  return out;
}

/** The first data index of each id in `rowIds`, skipping holes; reading ids stops once every one is found. */
export function firstIndexOfIds<TData>(data: readonly (TData | undefined)[], rowIds: ReadonlySet<string>, getRowId: (row: TData, index: number) => string): Map<string, number> {
  const found = new Map<string, number>();
  for (let i = 0; i < data.length && found.size < rowIds.size; i++) {
    const row = data[i];
    if (row === undefined) continue;
    const id = getRowId(row, i);
    if (rowIds.has(id) && !found.has(id)) found.set(id, i);
  }
  return found;
}

/** An update-only change: each update writes the first row with its id, the last update of an id wins. */
function applyUpdates<TData>(data: readonly TData[], ops: readonly DataOp<TData>[], indexById: ReadonlyMap<string, number>, rowOfUpdate: ApplyChangeOptions<TData>["rowOfUpdate"]): TData[] {
  const out = data.slice();
  for (const op of ops) {
    const index = indexById.get(op.rowId);
    // the grid's index also names unloaded holes, which an update never writes
    if (op.type !== "update" || index === undefined || data[index] === undefined) continue;
    out[index] = rowOfUpdate ? rowOfUpdate(op, itemAt(data, index)) : op.row;
  }
  return out;
}

/** Options for {@link createHistory}. */
export type HistoryOptions = {
  /** Maximum number of entries kept on the undo stack; oldest entries are dropped past this. */
  capacity?: number | undefined;
};

/**
 * Operation-based undo/redo stack, UI-free. Consumers call `push` after each
 * applied gesture, and `undo`/`redo` to get the change to apply back to data.
 */
export type History<TData> = {
  /** Records a change; discards any redo branch. Changes with source "history", "rollback", "merge" or "id-swap" are ignored. */
  push(change: DataChange<TData>): void;
  /** Removes a recorded change (matched by identity) from both stacks; true when it was found. Pass the change `undo()` or `redo()` returned to remove its entry. */
  discard(change: DataChange<TData>): boolean;
  /**
   * The part of `change` a rollback reverts. A cell that a newer undo entry also writes stays, and that entry takes
   * over the change's `prev` where it replaced the change's value, so an undo of it skips the rolled-back value.
   * A change that is not on the undo stack comes back as is.
   */
  rollbackPart(change: DataChange<TData>): DataChange<TData>;
  /** Returns the inverted top-of-undo-stack change to apply, or null if nothing to undo. `rebase` maps the change before it is returned and tracked. */
  undo(rebase?: (change: DataChange<TData>) => DataChange<TData>): DataChange<TData> | null;
  /** Returns the original change, re-tagged source "history", to re-apply; or null if nothing to redo. `rebase` maps the change before it is returned and tracked. */
  redo(rebase?: (change: DataChange<TData>) => DataChange<TData>): DataChange<TData> | null;
  /**
   * Puts the entry behind a change that `undo()` or `redo()` returned back where it was, because the
   * change was not applied or was refused. False when the entry cannot return (a newer change moved on).
   */
  restore(change: DataChange<TData>): boolean;
  /**
   * Gives a row a new id in every entry: `ops` on `oldId` get `newId`, and each snapshot of the row takes
   * the fields that differ between `oldRow` and `newRow`. An entry with a snapshot that is not a plain
   * object goes. True when any entry changed.
   */
  replaceRowId(oldId: string, newId: string, oldRow: TData, newRow: TData): boolean;
  /** {@link History.replaceRowId} for many rows in one pass over the entries. */
  replaceRowIds(swaps: readonly { oldId: string; newId: string; oldRow: TData; newRow: TData }[]): boolean;
  /** Removes the `ops` on `rowIds` from every entry; an entry left without `ops` goes. True when any entry changed. */
  dropRows(rowIds: Iterable<string>): boolean;
  /** The entry that the next undo or redo takes. */
  top(direction: "undo" | "redo"): DataChange<TData> | undefined;
  /** The entry that `push` recorded behind a change that `undo()` or `redo()` returned; `undefined` for any other change. */
  entryOf(change: DataChange<TData>): DataChange<TData> | undefined;
  /** Whether `undo()` would return a change. */
  readonly canUndo: boolean;
  /** Whether `redo()` would return a change. */
  readonly canRedo: boolean;
  /** Clears both stacks. */
  clear(): void;
  /** Changes the capacity; a smaller one drops the oldest undo entries now. */
  setCapacity(capacity: number): void;
  /** Number of entries on the undo stack. */
  readonly size: number;
};

type Applied<TData> = { entry: DataChange<TData>; direction: "undo" | "redo" };

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null) return false;
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/** The fields to copy from `oldRow` to `newRow`: changed or added keys, and removed keys. */
function rowPatch(oldRow: unknown, newRow: unknown): { set: [string, unknown][]; unset: string[] } | null {
  if (!isPlainObject(oldRow) || !isPlainObject(newRow)) return null;
  const set: [string, unknown][] = [];
  const unset: string[] = [];
  for (const key of Object.keys(newRow)) {
    if (!(key in oldRow) || !Object.is(oldRow[key], newRow[key])) set.push([key, newRow[key]]);
  }
  for (const key of Object.keys(oldRow)) if (!(key in newRow)) unset.push(key);
  return { set, unset };
}

/** Creates a row-id-based undo/redo history. */
export function createHistory<TData>(opts: HistoryOptions = {}): History<TData> {
  let warnedCapacity = false;
  // every length compare with NaN is false, so a NaN capacity would keep every entry
  const toCapacity = (value: number): number => {
    if (!Number.isNaN(value)) return value;
    if (!warnedCapacity) warnDev("the history capacity is NaN, so the history keeps 100 entries. Pass a whole number from 0, or Infinity.");
    warnedCapacity = true;
    return 100;
  };
  let capacity = toCapacity(opts.capacity ?? 100);
  let undoStack: DataChange<TData>[] = [];
  let redoStack: DataChange<TData>[] = [];
  const applied = new WeakMap<DataChange<TData>, Applied<TData>>();
  // a rewritten entry stays findable by the change object the consumer holds
  const origin = new WeakMap<DataChange<TData>, DataChange<TData>>();
  const rootOf = (entry: DataChange<TData>) => origin.get(entry) ?? entry;

  const rewrite = (map: (entry: DataChange<TData>) => DataChange<TData> | null): boolean => {
    let changed = false;
    const mapStack = (stack: DataChange<TData>[]) => {
      const next: DataChange<TData>[] = [];
      for (const entry of stack) {
        const mapped = map(entry);
        if (mapped !== entry) {
          changed = true;
          if (mapped) origin.set(mapped, rootOf(entry));
        }
        if (mapped) next.push(mapped);
      }
      return next;
    };
    undoStack = mapStack(undoStack);
    redoStack = mapStack(redoStack);
    return changed;
  };

  return {
    push(change) {
      if (change.source === "history" || change.source === "rollback" || change.source === "merge" || change.source === "id-swap") return;
      undoStack.push(change);
      if (undoStack.length > capacity) undoStack.shift();
      redoStack = [];
    },
    discard(change) {
      const target = rootOf(applied.get(change)?.entry ?? change);
      const before = undoStack.length + redoStack.length;
      undoStack = undoStack.filter((entry) => rootOf(entry) !== target);
      redoStack = redoStack.filter((entry) => rootOf(entry) !== target);
      return undoStack.length + redoStack.length !== before;
    },
    rollbackPart(change) {
      const root = rootOf(applied.get(change)?.entry ?? change);
      const at = undoStack.findIndex((entry) => rootOf(entry) === root);
      const own = undoStack[at];
      if (own === undefined) return change;
      // the length keeps ids that hold the separator apart
      const keyOf = (rowId: string, columnId: string) => `${columnId.length}:${columnId}${rowId}`;
      type CellWrite = NonNullable<Extract<DataOp<TData>, { type: "update" }>["cells"]>[number];
      // the oldest newer entry that writes each cell, and the cells it takes over from the change in write order
      const owners = new Map<string, { entry: DataChange<TData>; taken: CellWrite[] | null }>();
      for (const entry of undoStack.slice(at + 1)) {
        for (const o of entry.ops) {
          if (o.type !== "update" || !o.cells) continue;
          for (const c of o.cells) {
            const key = keyOf(o.rowId, c.columnId);
            if (!owners.has(key)) owners.set(key, { entry, taken: null });
          }
        }
      }
      if (owners.size === 0) return own;
      const ownerOf = (rowId: string, columnId: string) => owners.get(keyOf(rowId, columnId));
      const kept: DataOp<TData>[] = [];
      const handed = new Map<DataChange<TData>, DataChange<TData>>();
      for (const op of own.ops) {
        if (op.type !== "update" || !op.cells) {
          kept.push(op);
          continue;
        }
        const cells: CellWrite[] = [];
        for (const cell of op.cells) {
          const owner = ownerOf(op.rowId, cell.columnId);
          if (!owner) {
            cells.push(cell);
            continue;
          }
          if (owner.taken) owner.taken.push(cell);
          else owner.taken = [cell];
          handed.set(owner.entry, owner.entry);
        }
        if (cells.length > 0) kept.push({ ...op, cells });
      }
      for (const entry of handed.keys()) {
        const handOver = (rowId: string, c: CellWrite): CellWrite => {
          const owner = ownerOf(rowId, c.columnId);
          let prev = c.prev;
          if (owner?.entry === entry) for (const cell of owner.taken ?? []) if (Object.is(prev, cell.value)) prev = cell.prev;
          return Object.is(prev, c.prev) ? c : { ...c, prev };
        };
        handed.set(entry, { ...entry, ops: entry.ops.map((o) => (o.type === "update" && o.cells ? { ...o, cells: o.cells.map((c) => handOver(o.rowId, c)) } : o)) });
      }
      if (handed.size > 0) rewrite((entry) => handed.get(entry) ?? entry);
      return { ...own, ops: kept };
    },
    undo(rebase) {
      const entry = undoStack.pop();
      if (!entry) return null;
      redoStack.push(entry);
      const inverted = rebase ? rebase(invertChange(entry)) : invertChange(entry);
      applied.set(inverted, { entry, direction: "undo" });
      return inverted;
    },
    redo(rebase) {
      const entry = redoStack.pop();
      if (!entry) return null;
      undoStack.push(entry);
      const replayed: DataChange<TData> = { ...entry, source: "history" };
      const replay = rebase ? rebase(replayed) : replayed;
      applied.set(replay, { entry, direction: "redo" });
      return replay;
    },
    restore(change) {
      const record = applied.get(change);
      if (!record) return false;
      applied.delete(change);
      const from = record.direction === "undo" ? redoStack : undoStack;
      const at = from.findIndex((entry) => rootOf(entry) === rootOf(record.entry));
      if (at < 0) return false;
      const [entry] = from.splice(at, 1);
      if (entry === undefined) return false;
      // a redo branch cannot sit under a newer undo entry
      if (record.direction === "redo" && at < from.length) return false;
      if (record.direction === "undo") {
        undoStack.push(entry);
        if (undoStack.length > capacity) undoStack.shift();
      } else redoStack.push(entry);
      return true;
    },
    replaceRowId(oldId, newId, oldRow, newRow) {
      return this.replaceRowIds([{ oldId, newId, oldRow, newRow }]);
    },
    replaceRowIds(swaps) {
      const bySource = new Map(swaps.map((swap) => [swap.oldId, { newId: swap.newId, patch: rowPatch(swap.oldRow, swap.newRow) }] as const));
      const patchRow = (row: TData, patch: ReturnType<typeof rowPatch>): TData | null => {
        if (!patch || !isPlainObject(row)) return null;
        const next: Record<string, unknown> = { ...row };
        for (const key of patch.unset) delete next[key];
        for (const [key, value] of patch.set) next[key] = value;
        return next as TData; // next is the patched copy of row, still a TData
      };
      const rewriteOp = (op: DataOp<TData>): DataOp<TData> | null => {
        const swap = bySource.get(op.rowId);
        if (!swap) return op;
        const row = patchRow(op.row, swap.patch);
        if (!row) return null;
        if (op.type !== "update") return { ...op, rowId: swap.newId, row };
        const prev = patchRow(op.prev, swap.patch);
        return prev ? { ...op, rowId: swap.newId, row, prev } : null;
      };
      return rewrite((entry) => {
        if (!entry.ops.some((op) => bySource.has(op.rowId))) return entry;
        const ops: DataOp<TData>[] = [];
        for (const op of entry.ops) {
          const mapped = rewriteOp(op);
          if (!mapped) return null;
          ops.push(mapped);
        }
        return { ...entry, ops };
      });
    },
    dropRows(rowIds) {
      const ids = new Set(rowIds);
      return rewrite((entry) => {
        const ops = entry.ops.filter((op) => !ids.has(op.rowId));
        if (ops.length === entry.ops.length) return entry;
        return ops.length === 0 ? null : { ...entry, ops };
      });
    },
    top(direction) {
      const entry = (direction === "undo" ? undoStack : redoStack).at(-1);
      return entry && rootOf(entry);
    },
    entryOf(change) {
      const record = applied.get(change);
      return record ? rootOf(record.entry) : undefined;
    },
    get canUndo() {
      return undoStack.length > 0;
    },
    get canRedo() {
      return redoStack.length > 0;
    },
    clear() {
      undoStack = [];
      redoStack = [];
    },
    setCapacity(next) {
      capacity = toCapacity(next);
      if (undoStack.length > capacity) undoStack = undoStack.slice(undoStack.length - capacity);
    },
    get size() {
      return undoStack.length;
    },
  };
}
