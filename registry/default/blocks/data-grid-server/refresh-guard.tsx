"use client";

import { useCallback, useEffect, useState } from "react";
import type { BivariantMethod, DataChange, DataGridPlugin, DataGridReadState, DataGridStoreWrapper, FilterNode } from "@/registry/default/blocks/data-grid/data-grid";
import { reportCallbackErrorOnce, rowIdAtViewRow, setCellValue, setServerReshapeHandler, useDataGridSelector, useDataGridStoreApi } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { fieldOf } from "@/registry/default/blocks/data-grid/data-grid-sdk-shared";

/**
 * The rule: a block that lands (refresh, retry or window load) replaces every row it carries, except a row that has a pending
 * cell edit or a save that was in flight at any moment since the request was sent: that row keeps its local value. A row with
 * a pending delete is gone: the answer's copy is dropped and its slot stays empty. A protected row that the answer lacks, such as a
 * pending insert, returns to its own slot when no answer row sits there; otherwise it is hidden, and a counted source refreshes
 * when no pending insert or delete is left. A pages refresh appends such a row at the page end (the page can exceed `pageSize`
 * by pending inserts); a sequential refresh that ends before a pending insert can drop it until its save settles.
 * Everything else is replaced, except the cells that a push wrote after the request was sent: those keep the pushed value. A block shows each id once (the first row of a repeated id in an answer wins) and leaves no hole in its
 * loaded range; rows that moved on the server can mix with older rows until the next refresh settles.
 */

/** The rows an answer must not overwrite: a save is pending, or an edit session is open. */
export type ProtectedRows = ReadonlySet<string> | null;

type Holder = {
  store: DataGridStoreWrapper | null;
  generation: number;
  /** Saves are tracked only while a request is open. */
  recording: boolean;
  /** Row id -> generation of its latest save start; holds one entry per saved row, dropped when no request is open. */
  savedAt: Map<string, number>;
  /** Rows of a local insert or delete whose save is pending. */
  structural: Set<string>;
  /** Called when the last pending insert or delete save settled. */
  onStructuralSettled: (() => void) | null;
  /** Called when a row's save starts. */
  onSaveStarted: (() => void) | null;
  /** Called when the last saving row leaves `"saving"`. */
  onSavesSettled: (() => void) | null;
  /** Called when the grid asks for a reshape: `reconcileView()`, an immediate push, or a deferred push that marked a row. */
  onReshape: ((trigger: "urgent" | "stale") => void) | null;
  /** Cells that a push wrote while a request was open: row id -> column id -> value and the generation of the push. Dropped when no request is open. */
  pushed: Map<string, Map<string, { value: unknown; at: number }>>;
  trackUnacknowledged: boolean;
  /** Rows with a local edit or insert that no save and no landed block has acknowledged; eviction keeps them. */
  unacknowledged: Set<string>;
};

function setListenerOn(holder: Holder, listener: (() => void) | null) {
  holder.onStructuralSettled = listener;
}

function setSaveListenerOn(holder: Holder, listener: (() => void) | null) {
  holder.onSaveStarted = listener;
}

function setSettledListenerOn(holder: Holder, listener: (() => void) | null) {
  holder.onSavesSettled = listener;
}

function setReshapeOn(holder: Holder, listener: ((trigger: "urgent" | "stale") => void) | null) {
  holder.onReshape = listener;
}

function hasSaving(status: ReadonlyMap<string, string>): boolean {
  for (const value of status.values()) if (value === "saving") return true;
  return false;
}

function trackStructural(holder: Holder, change: { source: string; ops: readonly { type: string; rowId: string }[] }) {
  if (change.source === "stream" || change.source === "rollback") return;
  const status = holder.store?.getState().saveStatus;
  for (const op of change.ops) if ((op.type === "insert" || op.type === "delete") && status?.get(op.rowId) === "saving") holder.structural.add(op.rowId);
}

function trackUnacknowledgedRows(holder: Holder, change: { source: string; ops: readonly { type: string; rowId: string }[] }) {
  if (!holder.trackUnacknowledged || change.source === "stream" || change.source === "rollback") return;
  for (const op of change.ops) {
    if (op.type === "update" || op.type === "insert") holder.unacknowledged.add(op.rowId);
    else if (op.type === "delete") holder.unacknowledged.delete(op.rowId);
  }
}

function trackPushedCells(holder: Holder, change: { source: string; ops: readonly { type: string; rowId: string; cells?: readonly { columnId: string; value: unknown }[] | undefined }[] }) {
  if (!holder.recording || change.source !== "stream") return;
  for (const op of change.ops) {
    if (op.type !== "update" || !op.cells) continue;
    const at = ++holder.generation;
    let cells = holder.pushed.get(op.rowId);
    if (!cells) holder.pushed.set(op.rowId, (cells = new Map<string, { value: unknown; at: number }>()));
    for (const cell of op.cells) cells.set(cell.columnId, { value: cell.value, at });
  }
}

function pushedSinceOn(holder: Holder, generation: number): ReadonlyMap<string, ReadonlyMap<string, unknown>> | null {
  let rows: Map<string, Map<string, unknown>> | null = null;
  for (const [rowId, cells] of holder.pushed) {
    let fresh: Map<string, unknown> | null = null;
    for (const [columnId, cell] of cells) if (cell.at > generation) (fresh ??= new Map()).set(columnId, cell.value);
    if (fresh) (rows ??= new Map()).set(rowId, fresh);
  }
  return rows;
}

function trackSaves(holder: Holder, state: DataGridReadState, prev: DataGridReadState) {
  if (state.saveStatus === prev.saveStatus) return;
  if (holder.unacknowledged.size > 0) {
    for (const [id, status] of prev.saveStatus) if (status === "saving" && state.saveStatus.get(id) !== "saving") holder.unacknowledged.delete(id);
  }
  if (holder.structural.size > 0) {
    for (const [id, status] of prev.saveStatus) {
      if (status === "saving" && state.saveStatus.get(id) !== "saving" && holder.structural.delete(id) && holder.structural.size === 0) holder.onStructuralSettled?.();
    }
  }
  let started = false;
  for (const [id, status] of state.saveStatus) {
    if (status !== "saving" || prev.saveStatus.get(id) === "saving") continue;
    started = true;
    if (holder.recording) holder.savedAt.set(id, ++holder.generation);
  }
  if (started) {
    holder.onSaveStarted?.();
  }
  if (holder.onSavesSettled && hasSaving(prev.saveStatus) && !hasSaving(state.saveStatus)) holder.onSavesSettled();
}

function savedSinceOn(holder: Holder, generation: number): ProtectedRows {
  let ids: Set<string> | null = null;
  for (const [id, at] of holder.savedAt) if (at > generation) (ids ??= new Set()).add(id);
  return ids;
}

function markSavesOn(holder: Holder): number {
  holder.recording = true;
  return holder.generation;
}

function pruneSavesOn(holder: Holder, oldestGeneration: number | null) {
  holder.recording = oldestGeneration !== null;
  if (oldestGeneration === null) {
    holder.savedAt.clear();
    holder.pushed.clear();
    return;
  }
  for (const [id, at] of holder.savedAt) if (at <= oldestGeneration) holder.savedAt.delete(id);
  for (const [id, cells] of holder.pushed) {
    for (const [columnId, cell] of cells) if (cell.at <= oldestGeneration) cells.delete(columnId);
    if (cells.size === 0) holder.pushed.delete(id);
  }
}

function createGuardPlugin(holder: Holder, { gridStores, onSearchByWordChange, onGridFilters }: RefreshGuardOptions): DataGridPlugin<unknown> {
  function RefreshGuardMount() {
    const store = useDataGridStoreApi();
    const filterState = useDataGridSelector((s) => s.filterState);
    useEffect(() => onGridFilters?.(filterState), [filterState]);
    useEffect(() => {
      holder.store = store;
      gridStores?.add(store);
      const unsubscribe = store.subscribe((state, prev) => {
        trackSaves(holder, state, prev);
        if (state.searchOptions !== prev.searchOptions) onSearchByWordChange?.(state.searchOptions.byWord !== false);
      });
      setServerReshapeHandler(store, (trigger) => holder.onReshape?.(trigger));
      return () => {
        setServerReshapeHandler(store, null);
        unsubscribe();
        holder.store = null;
        gridStores?.delete(store);
      };
    }, [store]);
    return null;
  }
  return {
    name: "server-rows-refresh-guard",
    Mount: RefreshGuardMount,
    onDataChange: (_next, change) => {
      trackStructural(holder, change);
      trackUnacknowledgedRows(holder, change);
      trackPushedCells(holder, change);
    },
  };
}

export type RefreshGuardOptions = {
  /** Remember rows with a local change that no save acknowledged, for `evictionProtected`. Scroll mode only. */
  trackUnacknowledged?: boolean | undefined;
  /** The set the guard adds its grid store to while it is mounted. */
  gridStores?: Set<DataGridStoreWrapper> | undefined;
  /** Called when the grid switches between a search by word and a search of one phrase. */
  onSearchByWordChange?: ((byWord: boolean) => void) | undefined;
  /** Called with the grid's filters after each change, marks such as `requiresValue` included. */
  onGridFilters?: ((filters: readonly FilterNode[]) => void) | undefined;
};

/** A plugin that gives the hook, which sits outside the provider, read access to the grid's save status and edit session. */
export function useRefreshGuard({ trackUnacknowledged = false, gridStores, onSearchByWordChange, onGridFilters }: RefreshGuardOptions = {}) {
  const [holder] = useState<Holder>(() => ({ store: null, generation: 0, recording: false, savedAt: new Map(), structural: new Set(), onStructuralSettled: null, onSaveStarted: null, onSavesSettled: null, onReshape: null, pushed: new Map(), trackUnacknowledged, unacknowledged: new Set() }));
  const [plugins] = useState(() => [createGuardPlugin(holder, { gridStores, onSearchByWordChange, onGridFilters })]);
  const savingRows = useCallback((): ProtectedRows => {
    const state = holder.store?.getState();
    if (!state) return null;
    const ids = new Set<string>();
    for (const [rowId, status] of state.saveStatus) if (status === "saving") ids.add(rowId);
    return ids.size > 0 ? ids : null;
  }, [holder]);
  const protectedRows = useCallback((): ProtectedRows => {
    const editing = holder.store?.getState().editing;
    return editing ? unionIds(savingRows(), new Set([editing.rowId])) : savingRows();
  }, [holder, savingRows]);
  const saveMark = useCallback(() => markSavesOn(holder), [holder]);
  const savedSince = useCallback((mark: number) => savedSinceOn(holder, mark), [holder]);
  const setSettleListener = useCallback((listener: (() => void) | null) => setListenerOn(holder, listener), [holder]);
  const setSaveStartListener = useCallback((listener: (() => void) | null) => setSaveListenerOn(holder, listener), [holder]);
  const setSavesSettledListener = useCallback((listener: (() => void) | null) => setSettledListenerOn(holder, listener), [holder]);
  const setReshapeListener = useCallback((listener: ((trigger: "urgent" | "stale") => void) | null) => setReshapeOn(holder, listener), [holder]);
  const forgetStructural = useCallback(() => {
    holder.structural.clear();
    holder.unacknowledged.clear();
  }, [holder]);
  const evictionProtected = useCallback((): ProtectedRows => {
    const ids = holder.unacknowledged.size > 0 ? unionIds(protectedRows(), holder.unacknowledged) : protectedRows();
    const state = holder.store?.getState();
    const active = state?.activeCell ? rowIdAtViewRow(state, state.activeCell.row) : undefined;
    return active === undefined ? ids : unionIds(ids, new Set([active]));
  }, [holder, protectedRows]);
  const acknowledge = useCallback((rowId: string) => holder.unacknowledged.delete(rowId), [holder]);
  const unacknowledgedRows = useCallback((): ReadonlySet<string> | null => (holder.unacknowledged.size > 0 ? holder.unacknowledged : null), [holder]);
  const pruneSaves = useCallback((oldestMark: number | null) => pruneSavesOn(holder, oldestMark), [holder]);
  const updateRowOf = useCallback(
    <TData,>(change: DataChange<TData>) => {
      const columns = holder.store?.getState().columns;
      return columns ? rowOfUpdate(change, columns, holder) : undefined;
    },
    [holder],
  );
  const overlayPushed = useCallback(
    <TRow,>(rows: readonly TRow[], mark: number, start: number, idOf: (row: Exclude<TRow, undefined>, index: number) => string): readonly TRow[] => {
      const pushed = pushedSinceOn(holder, mark);
      const columns = holder.store?.getState().columns;
      if (pushed === null || !columns) return rows;
      const byId = new Map(columns.map((column) => [column.id, column] as const));
      return rows.map((row, index) => {
        if (!isLoaded(row)) return row;
        const cells = pushed.get(idOf(row, start + index));
        if (!cells) return row;
        let next = row;
        for (const [columnId, value] of cells) {
          const column = byId.get(columnId);
          if (column) next = writeStoreCell(next, column, value);
        }
        return next;
      });
    },
    [holder],
  );
  return { plugins, protectedRows, savingRows, saveMark, savedSince, pruneSaves, overlayPushed, updateRowOf, setSettleListener, setSaveStartListener, setSavesSettledListener, setReshapeListener, forgetStructural, evictionProtected, acknowledge, unacknowledgedRows };
}

type WritableColumn = { id: string; accessorKey?: string | undefined; setValue?: BivariantMethod<(row: unknown, value: never) => unknown> | undefined };

/** `setCellValue` with a store column: the store erases the row type of its columns. */
function writeStoreCell<TRow>(row: TRow, column: WritableColumn, value: unknown): TRow {
  return setCellValue<unknown, WritableColumn>(row, column, value) as TRow; // a store column writes rows of the data it reads
}
type UpdateOp<TData> = Extract<DataChange<TData>["ops"][number], { type: "update" }>;

// an array row is a row too, so this checks objects, not records
const shallowEqualRows = (a: unknown, b: unknown) => Object.is(a, b) || (typeof a === "object" && a !== null && typeof b === "object" && b !== null && Object.keys(a).length === Object.keys(b).length && Object.keys(a).every((key) => Object.is(fieldOf(a, key), fieldOf(b, key))));

/** A loaded slot of a block array, whose holes are `undefined`. */
const isLoaded = <T,>(row: T): row is Exclude<T, undefined> => row !== undefined;

/** `op.cells` written onto `row` through the column setters; `null` when a cell names no writable column or a setter throws. */
function writeCells<TData>(row: TData, cells: NonNullable<UpdateOp<TData>["cells"]>, byId: ReadonlyMap<string, WritableColumn>, grid: object | undefined): TData | null {
  for (const cell of cells) {
    const column = byId.get(cell.columnId);
    if (!column || (!column.setValue && !column.accessorKey)) return null;
    try {
      row = writeStoreCell(row, column, cell.value);
    } catch (error) {
      reportCallbackErrorOnce(grid ?? column, `setValue ${column.id}`, "a column setValue threw, so the whole changed row is written:", error, "[data-grid-server]");
      return null;
    }
  }
  return row;
}

/**
 * The row an update writes onto the row that `data` holds now. A change made on a row that a page or a block has replaced since
 * carries the whole row it was made on; writing only its cells keeps the newer values of the other cells.
 * A user change whose cells do not rebuild its row from `prev` (a row transform, a column without a setter) keeps its whole row.
 * `applyChange` calls it with the current row, so it needs no pass of its own over the rows.
 */
export function rowOfUpdate<TData>(change: DataChange<TData>, columns: readonly WritableColumn[], grid?: object) {
  const byId = new Map(columns.map((column) => [column.id, column] as const));
  const stream = change.source === "stream";
  return (op: UpdateOp<TData>, current: TData): TData => {
    const { cells } = op;
    if (!cells || cells.length === 0 || current === op.prev) return op.row;
    if (stream) {
      let row = current;
      for (const cell of cells) {
        const column = byId.get(cell.columnId);
        if (column) row = writeStoreCell(row, column, cell.value);
      }
      return row;
    }
    if (!shallowEqualRows(writeCells(op.prev, cells, byId, grid), op.row)) return op.row;
    return writeCells(current, cells, byId, grid) ?? op.row;
  };
}

/** `next` itself when the replayed rows hold the same row objects: the grid then knows its own array and keeps a late copy of it out. */
export function emittedWhenSame<T>(replayed: readonly T[], next: readonly T[]): readonly T[] {
  return replayed.length === next.length && replayed.every((row, index) => row === next[index]) ? next : replayed;
}

/** Applies the rule to an incoming page: a deleted row is dropped, a protected row keeps its local value by id, and a protected row the page lacks stays at the end. */
export function keepProtectedRows<TData>(
  incoming: readonly TData[],
  current: readonly TData[],
  guarded: ProtectedRows,
  deleted: ReadonlySet<string>,
  keepMissing: boolean,
  idOf: (row: TData, index: number) => string,
): readonly TData[] {
  if (guarded === null && deleted.size === 0) return incoming;
  const local = new Map<string, TData>();
  current.forEach((row, index) => {
    const id = idOf(row, index);
    if (guarded?.has(id)) local.set(id, row);
  });
  const placed = new Set<string>();
  const page: TData[] = [];
  incoming.forEach((row, index) => {
    const id = idOf(row, index);
    if (deleted.has(id)) return;
    placed.add(id);
    page.push(local.get(id) ?? row);
  });
  if (keepMissing) for (const [id, row] of local) if (!placed.has(id) && !deleted.has(id)) page.push(row);
  return page;
}

/** Notes the rows a change deleted, and forgets a row that a change inserted again. */
export function trackDeletes(deleted: Set<string>, change: { ops?: readonly { type: string; rowId: string }[] | undefined }) {
  for (const op of change.ops ?? []) {
    if (op.type === "delete") deleted.add(op.rowId);
    else if (op.type === "insert") deleted.delete(op.rowId);
  }
}

/** Drops the rows whose delete is no longer pending. */
export function pruneIds(ids: Set<string>, stillSaving: ProtectedRows) {
  for (const id of ids) if (!stillSaving?.has(id)) ids.delete(id);
}

/** The union of two protected sets; either can be `null`. */
export function unionIds(a: ProtectedRows, b: ProtectedRows): ProtectedRows {
  if (a === null) return b;
  if (b === null || a === b) return a;
  return new Set([...a, ...b]);
}

export type GuardedBlock<TData> = { start: number; rows: readonly (TData | undefined)[]; guard: ProtectedRows };

/** Moves the guarded rows in the given index ranges into `into`, for the block that brings their ids back. */
export function stashGuardedRows<TData>(
  rows: readonly (TData | undefined)[],
  ranges: readonly { start: number; end: number }[],
  guarded: ReadonlySet<string>,
  into: Map<string, TData>,
  idOf: (row: TData, index: number) => string,
  orphans: Map<string, { row: TData; slot: number }>,
) {
  for (const { start, end } of ranges) {
    for (let index = start; index < Math.min(end, rows.length); index++) {
      const row = rows[index];
      if (row !== undefined && guarded.has(idOf(row, index))) {
        into.set(idOf(row, index), row);
        orphans.set(idOf(row, index), { row, slot: index });
      }
    }
  }
}

function findSlot<TData>(rows: readonly (TData | undefined)[], ranges: readonly { start: number; end: number }[], id: string, idOf: (row: TData, index: number) => string, near: number): number {
  for (const index of [near - 1, near + 1]) {
    const row = rows[index];
    if (row !== undefined && idOf(row, index) === id) return index;
  }
  for (const { start, end } of ranges) {
    for (let index = start; index < Math.min(end, rows.length); index++) {
      const row = rows[index];
      if (row !== undefined && idOf(row, index) === id) return index;
    }
  }
  return -1;
}

/**
 * Writes blocks into a copy of `prev`. A block guards the ids it was requested with plus the `live` ones: such a row keeps its
 * local value and appears once, at the index the answer gives it. `displaced` holds a guarded row that an earlier block overwrote,
 * for the block that brings its id back. `cleared` lists the slots left empty because a row moved away from them.
 */
export function writeBlocks<TData>(
  prev: readonly (TData | undefined)[],
  blocks: readonly GuardedBlock<TData>[],
  live: ProtectedRows,
  displaced: Map<string, TData>,
  ranges: readonly { start: number; end: number }[],
  idOf: (row: TData, index: number) => string,
  memory: { orphans: Map<string, { row: TData; slot: number }>; carried: Set<string> },
  final = false,
): { rows: (TData | undefined)[]; cleared: number[]; restored: number[] } {
  const next = prev.slice();
  const emptied: number[] = [];
  const restored: number[] = [];
  const { carried, orphans: overwritten } = memory;
  const stillProtected = new Set<string>();
  for (const { start, rows, guard } of blocks) {
    const guarded = unionIds(guard, live);
    if (guarded !== null) for (const id of guarded) stillProtected.add(id);
    for (let i = 0; i < rows.length && start + i < next.length; i++) {
      const slot = start + i;
      const incoming = rows[i];
      if (guarded === null) {
        next[slot] = incoming;
        continue;
      }
      const occupant = next[slot];
      const occupantId = occupant === undefined ? undefined : idOf(occupant, slot);
      const incomingId = incoming === undefined ? undefined : idOf(incoming, slot);
      if (incomingId !== undefined) carried.add(incomingId);
      if (incomingId !== undefined && guarded.has(incomingId)) {
        if (occupantId === incomingId) continue;
        if (occupant !== undefined && occupantId !== undefined && guarded.has(occupantId)) {
          displaced.set(occupantId, occupant);
          overwritten.set(occupantId, { row: occupant, slot });
        }
        const from = findSlot(next, ranges, incomingId, idOf, slot);
        const local = from >= 0 ? next[from] : displaced.get(incomingId);
        next[slot] = local ?? incoming;
        if (local !== undefined && from >= 0) {
          next[from] = undefined;
          emptied.push(from);
        }
        continue;
      }
      if (occupant !== undefined && occupantId !== undefined && guarded.has(occupantId)) {
        displaced.set(occupantId, occupant);
        overwritten.set(occupantId, { row: occupant, slot });
      }
      next[slot] = incoming;
    }
  }
  // Nothing else is loading: a protected row that the answer does not carry (a pending insert) returns to its own slot when no answer row sits there.
  if (final) {
    for (const [id, { row, slot }] of overwritten) {
      if (carried.has(id) || !stillProtected.has(id) || slot >= next.length || next[slot] !== undefined) continue;
      next[slot] = row;
      restored.push(slot);
    }
  }
  return { rows: next, cleared: emptied.filter((slot) => next[slot] === undefined), restored };
}
