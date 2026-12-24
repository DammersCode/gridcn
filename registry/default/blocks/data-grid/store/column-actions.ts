import { isThenable } from "./async-gate";
import type { GateContext, GateName } from "./gate-signal";
import { emitGridError } from "./grid-error";
import type { DataGridActions } from "./action-types";
import type { DataGridInternalActions } from "./internal-action-types";
import type { StoreKit } from "./store-kit";
import type { AnyColumnDef, DataGridStoreState } from "./types";
import { gestureRefusal } from "./write-refusal";
import { callIsolated } from "./write-ack";
import { columnLabelText } from "../columns/column-format-helpers";
import { getCellValue, setCellValue } from "../columns/column-helpers";
import type { ColumnActionRecord } from "./sync-props-types";
import type { DataOp } from "../types";
import { findLastIndex } from "../lib/typed";

type ColumnActionInternals = Pick<DataGridInternalActions, "_insertColumn" | "_growColumns" | "_renameColumn" | "_removeColumns" | "_setRenamingColumn" | "_replayColumnAction">;
type RemovedColumns = Extract<ColumnActionRecord, { kind: "remove" }>["columns"];

/** The title a rename starts from and compares with: the header text, else the column id. */
export const columnTitleOf = (column: AnyColumnDef): string => columnLabelText(column);

const refused = (s: DataGridStoreState): boolean => gestureRefusal(s) !== null;

/** A settled column callback: its answer, or `null` after a throw, a rejection, or an abort. */
export type ColumnGateAnswer<T> = { value: T } | null;

/**
 * Runs one consumer column callback as a gate: sync answers stay sync, a promise holds the gate until it
 * settles. A throw or a rejection reaches `onError` with `column-action-failed`.
 */
export function runColumnGate<T>(kit: StoreKit, name: GateName, columnId: string | undefined, call: (ctx: GateContext) => T | PromiseLike<T>): ColumnGateAnswer<T> | Promise<ColumnGateAnswer<T>> {
  const { gates, get } = kit;
  const fail = (error: unknown): null => {
    emitGridError({ getState: get }, { code: "column-action-failed", message: get().labels.columnActions.failed, error, columnId });
    return null;
  };
  const run = gates.begin(name);
  let result: T | PromiseLike<T>;
  try {
    result = call({ signal: run.signal });
  } catch (error) {
    return fail(error);
  }
  if (!isThenable<T>(result)) return { value: result };
  gates.hold(run, refused);
  const settled = () => {
    gates.settle(run);
    return !run.aborted;
  };
  // an aborted run answers at once: the callback may never settle
  const aborted = new Promise<null>((resolve) => run.signal.addEventListener("abort", () => resolve(null), { once: true }));
  return Promise.race([
    aborted,
    Promise.resolve(result).then(
      (value) => (settled() ? { value } : null),
      (error: unknown) => (settled() ? fail(error) : null),
    ),
  ]);
}

/** Calls `then` with the answer now or once it settles. */
export function whenSettled<T>(answer: ColumnGateAnswer<T> | Promise<ColumnGateAnswer<T>>, then: (answer: ColumnGateAnswer<T>) => void): void {
  if (answer instanceof Promise) void answer.then(then);
  else then(answer);
}

/** Hands `record` to every plugin `onColumnAction`. */
function emitColumnAction(kit: StoreKit, record: ColumnActionRecord): void {
  const s = kit.get();
  const api = s.dataWrite.pluginApi;
  if (!api) return;
  for (const observer of s.plugins.columnObservers) callIsolated("a plugin onColumnAction observer threw:", () => observer(record, { api }));
}

// One pending insert per grid: an older insert that never showed its column records nothing.
const pendingAdds = new WeakMap<object, () => void>();

/** Calls `then` with the first column id that `columns` adds after `before`; `null` when the next `columns` adds none or a newer insert waits. */
function whenColumnAdded(kit: StoreKit, before: ReadonlySet<string>, then: (columnId: string | null) => void): void {
  pendingAdds.get(kit.api)?.();
  pendingAdds.delete(kit.api);
  const added = kit.get().columns.find((c) => !before.has(c.id));
  if (added) return then(added.id);
  const off = kit.api.subscribe((next, prev) => {
    if (next.columns === prev.columns) return;
    off();
    pendingAdds.delete(kit.api);
    const id = next.columns.find((c) => !before.has(c.id))?.id ?? null;
    // the columns sync runs during a render
    queueMicrotask(() => then(id));
  });
  pendingAdds.set(kit.api, () => {
    off();
    then(null);
  });
}

// The insert that runs, per grid: the menu refuses a second one, and a write past the last column waits for it.
const runningInserts = new WeakMap<object, Promise<void>>();

function startInsert(kit: StoreKit): () => void {
  let release = (): void => {};
  runningInserts.set(kit.api, new Promise((resolve) => (release = resolve)));
  return () => {
    runningInserts.delete(kit.api);
    release();
  };
}

/** The ids of `columns` that `before` lacks, once `count` of them show. Fewer answer after a pause, for an `insert` that ignores `count`; none answer after `COLUMN_SHOW_MS`. */
function shownAfterInsert(kit: StoreKit, before: ReadonlySet<string>, { count, known }: { count: number; known: number }): Promise<string[]> {
  const shown = (): string[] => kit.get().columns.flatMap((c) => (before.has(c.id) ? [] : [c.id]));
  return new Promise((resolve) => {
    let pause: ReturnType<typeof setTimeout> | undefined;
    const done = (): void => {
      off();
      clearTimeout(limit);
      clearTimeout(pause);
      resolve(shown());
    };
    const check = (): void => {
      const { length } = shown();
      if (length >= count) return done();
      clearTimeout(pause);
      if (length > known) pause = setTimeout(done, COLUMN_BATCH_MS);
    };
    // the columns sync runs during a render
    const off = kit.api.subscribe((next, prev) => next.columns !== prev.columns && queueMicrotask(check));
    const limit = setTimeout(done, COLUMN_SHOW_MS);
    check();
  });
}

/**
 * Asks the app for `count` columns right of the last visible one and resolves with the ids that show, in column order: fewer than
 * `count` when `insert` fails, is refused, or adds none. Waits for an insert that runs.
 */
async function insertColumns(kit: StoreKit, count: number): Promise<string[]> {
  const { get } = kit;
  while (runningInserts.has(kit.api)) await runningInserts.get(kit.api);
  const release = startInsert(kit);
  const before = new Set(get().columns.map((c) => c.id));
  let added: string[] = [];
  while (added.length < count) {
    const s = get();
    const insert = s.columnActions?.insert;
    if (!insert || refused(s)) break;
    const anchorColumnId = added.at(-1) ?? s.visibleColumns.at(-1)?.id ?? null;
    const at = { index: s.columns.findIndex((c) => c.id === anchorColumnId) + 1 || s.columns.length, side: "right" as const, anchorColumnId, count: count - added.length };
    const answer = await runColumnGate(kit, "columnAction", anchorColumnId ?? undefined, (ctx) => insert(at, ctx));
    if (!answer) {
      // the app can still show the column after the grid stopped waiting, so an undo must reach it
      const known = new Set([...before, ...added]);
      whenColumnAdded(kit, known, (columnId) => columnId !== null && emitColumnAction(kit, insertRecord(kit, columnId, anchorColumnId)));
      break;
    }
    const shown = await shownAfterInsert(kit, before, { count, known: added.length });
    if (shown.length === added.length) {
      emitGridError(kit.api, { code: "column-action-failed", message: get().labels.columnActions.failed, error: new Error("columnActions.insert added no column"), columnId: anchorColumnId ?? undefined });
      break;
    }
    for (const columnId of shown) if (!added.includes(columnId)) emitColumnAction(kit, { ...insertRecord(kit, columnId, anchorColumnId), grown: true });
    added = shown;
  }
  release();
  return added.slice(0, count);
}

function insertRecord(kit: StoreKit, columnId: string, anchorColumnId: string | null): Extract<ColumnActionRecord, { kind: "insert" }> {
  const definitions = definitionsOf(kit);
  const index = definitions.findIndex((c) => c.id === columnId);
  return { kind: "insert", columnId, at: { index, side: "right", anchorColumnId, count: 1, column: definitions[index] } };
}

/** The column definitions as the app passed them. */
const definitionsOf = (kit: StoreKit): readonly AnyColumnDef[] => (kit.memory.lastPropsColumns.length > 0 ? kit.memory.lastPropsColumns : kit.get().columns);

/** The definitions, places, and loaded cell values of the columns a remove takes. */
function removedColumnsOf(kit: StoreKit, columnIds: readonly string[]): RemovedColumns {
  const s = kit.get();
  const defs = definitionsOf(kit);
  return columnIds.flatMap((id) => {
    const index = defs.findIndex((c) => c.id === id);
    const column = defs[index];
    if (column === undefined) return [];
    const values: { rowId: string; value: unknown }[] = [];
    if (column.accessorFn || column.accessorKey) {
      s.data.forEach((row, i) => {
        if (row !== undefined) values.push({ rowId: s.getRowId(row, i), value: getCellValue<unknown, typeof column>(row, column) });
      });
    }
    return [{ column, index, values }];
  }).sort((a, b) => a.index - b.index);
}

/** Writes the kept cell values of a restored column back as one `"history"` change. */
function restoreColumnValues(kit: StoreKit, entry: RemovedColumns[number], columnId: string): void {
  const s = kit.get();
  const column = s.columns.find((c) => c.id === columnId);
  if (!column || (!column.setValue && !column.accessorKey)) return;
  const indexes = s.dataWrite.rowIndexCache.resolve(s.data, s.getRowId);
  const ops: DataOp<unknown>[] = [];
  for (const { rowId, value } of entry.values) {
    const row = s.data[indexes.get(rowId) ?? -1];
    if (row === undefined) continue;
    const prev = getCellValue<unknown, typeof column>(row, column);
    if (Object.is(prev, value)) continue;
    ops.push({ type: "update", rowId, row: setCellValue<unknown, typeof column>(row, column, value), prev: row, cells: [{ columnId: column.id, value, prev }] });
  }
  if (ops.length > 0) s.actions.commitChange({ ops, source: "history" });
}

/** How long `startColumnRename` waits for its column, and how long an undo of a multi-column remove waits for each column but the last to show before it stops. */
const COLUMN_SHOW_MS = 5000;

/** The pause after which an insert that showed some of its columns counts as finished. */
const COLUMN_BATCH_MS = 50;

/** How a replay ended: `"unavailable"` when the grid has no callback for it, so it can never run. */
export type ColumnReplayResult = "applied" | "failed" | "unavailable";

const outcome = async <T>(answer: ColumnGateAnswer<T> | Promise<ColumnGateAnswer<T>>): Promise<ColumnReplayResult> => ((await answer) === null ? "failed" : "applied");

/** Runs the callbacks that undo or redo `record`, without `onBeforeDeleteColumns` and without a new record. `onInserted` gets the recorded and the shown id of each column an insert adds. */
async function replayColumnAction(kit: StoreKit, record: ColumnActionRecord, direction: "undo" | "redo", onInserted?: (recordedId: string, columnId: string) => void): Promise<ColumnReplayResult> {
  const s = kit.get();
  const { insert, rename, remove, move } = s.columnActions ?? {};
  if (refused(s)) return "failed";
  const gate = <T>(columnId: string | undefined, call: (ctx: GateContext) => T | PromiseLike<T>) => outcome(runColumnGate(kit, "columnAction", columnId, call));
  switch (record.kind) {
    case "rename":
      return rename ? gate(record.columnId, (ctx) => rename(record.columnId, direction === "undo" ? record.prev : record.title, ctx)) : "unavailable";
    case "move":
      return move ? gate(record.columnId, (ctx) => move(record.columnId, direction === "undo" ? record.from : record.to, ctx)) : "unavailable";
    case "insert": {
      if (direction === "undo") return remove ? gate(record.columnId, (ctx) => remove([record.columnId], ctx)) : "unavailable";
      if (!insert) return "unavailable";
      const before = new Set(s.columns.map((c) => c.id));
      const result = await gate(record.at.anchorColumnId ?? undefined, (ctx) => insert(record.at, ctx));
      if (result !== "applied") return result;
      // a change that a redo writes next drops the cells of a column that does not show yet
      await new Promise<void>((resolve) => {
        const limit = setTimeout(resolve, COLUMN_SHOW_MS);
        whenColumnAdded(kit, before, (columnId) => {
          clearTimeout(limit);
          if (columnId !== null) onInserted?.(record.columnId, columnId);
          resolve();
        });
      });
      return result;
    }
    case "remove": {
      const ids = record.columns.map((entry) => entry.column.id);
      const restore = (entry: RemovedColumns[number], columnId: string) => callIsolated("restoring the values of a column threw:", () => restoreColumnValues(kit, entry, columnId));
      if (direction === "redo") return remove ? gate(ids[0], (ctx) => remove(ids, ctx)) : "unavailable";
      if (!insert) return "unavailable";
      for (const [i, entry] of record.columns.entries()) {
        const { columns, columnActions } = kit.get();
        const before = new Set(columns.map((c) => c.id));
        // an undo that failed halfway showed this column already
        if (before.has(entry.column.id)) {
          restore(entry, entry.column.id);
          continue;
        }
        const at = { index: entry.index, side: "left" as const, anchorColumnId: columns[entry.index]?.id ?? null, count: 1, column: entry.column };
        const result = await gate(entry.column.id, (ctx) => (columnActions?.insert ?? insert)(at, ctx));
        if (result !== "applied") return result;
        const shown = new Promise<boolean>((resolve) => {
          const limit = setTimeout(() => resolve(false), COLUMN_SHOW_MS);
          whenColumnAdded(kit, before, (columnId) => {
            clearTimeout(limit);
            if (columnId !== null) {
              onInserted?.(entry.column.id, columnId);
              restore(entry, columnId);
            }
            resolve(columnId !== null);
          });
        });
        if (i === record.columns.length - 1) break;
        // the next insert counts its place, and its callback reads the columns, with this one in them
        if (!(await shown) || refused(kit.get())) return "failed";
      }
      return "applied";
    }
  }
}

/** Where `columns` must hold `members` after a move that ends in `order`: right before the column that follows them there. */
function columnsAfterMove(current: readonly string[], members: readonly string[], order: readonly string[]): string[] {
  const moving = new Set(members);
  const last = findLastIndex(order, (id) => moving.has(id));
  const nextId = order.slice(last + 1).find((id) => !moving.has(id) && current.includes(id));
  const rest = current.filter((id) => !moving.has(id));
  const at = nextId === undefined ? rest.length : rest.indexOf(nextId);
  return [...rest.slice(0, at), ...order.filter((id) => moving.has(id)), ...rest.slice(at)];
}

/** Calls `columnActions.move` for a header drag, the menu, or a key: one call for a column, one per column of a group block that changes its place. `toIndex` is an index in `columns`, pinned and hidden columns included. */
export function requestColumnMoves(kit: StoreKit, movedId: string, order: readonly string[]): void {
  const s = kit.get();
  const move = s.columnActions?.move;
  if (!move || refused(s)) return;
  const current = s.columns.map((c) => c.id);
  const members = current.includes(movedId) ? [movedId] : current.filter((id) => kit.memory.groupModel?.paths.get(id)?.includes(movedId));
  if (members.length === 0) return;
  // only the moved columns move: a column left of its place moves there now, one right of it when the scan reaches its place
  const places = [...columnsAfterMove(current, members, order).entries()].filter(([, id]) => members.includes(id));
  // a block that moves right goes last member first, else each removal shifts the members already placed
  if (places.some(([i, id]) => i > current.indexOf(id))) places.reverse();
  for (const [i, id] of places) {
    if (current[i] === id) continue;
    const from = current.indexOf(id);
    current.splice(from, 1);
    current.splice(i, 0, id);
    whenSettled(runColumnGate(kit, "columnAction", id, (ctx) => move(id, i, ctx)), (answer) => answer && emitColumnAction(kit, { kind: "move", columnId: id, from, to: i }));
  }
}

const renameWaits = new WeakMap<object, () => void>();

/** Ends the wait of `startColumnRename` for a column that `columns` does not hold yet. */
export function stopRenameWait(kit: StoreKit): void {
  renameWaits.get(kit.api)?.();
}

/** The public action that opens the inline rename. */
export function createColumnRenameAction(kit: StoreKit): Pick<DataGridActions, "startColumnRename"> {
  const { get, set, api } = kit;
  const shows = (s: DataGridStoreState, columnId: string): boolean => s.pivot === null && s.visibleColumns.some((c) => c.id === columnId);
  const canRename = (s: DataGridStoreState): boolean => s.columnActions?.rename !== undefined && !refused(s);
  return {
    startColumnRename(columnId) {
      stopRenameWait(kit);
      const s = get();
      if (!canRename(s)) return;
      const open = (): void => {
        if (canRename(get()) && shows(get(), columnId)) set({ renamingColumnId: columnId });
      };
      if (s.columns.some((c) => c.id === columnId)) return open();
      const off = api.subscribe((next, prev) => {
        if (next.columns === prev.columns || !next.columns.some((c) => c.id === columnId)) return;
        stopRenameWait(kit);
        // the columns sync runs during a render
        queueMicrotask(open);
      });
      const limit = setTimeout(() => stopRenameWait(kit), COLUMN_SHOW_MS);
      renameWaits.set(api, () => {
        off();
        clearTimeout(limit);
        renameWaits.delete(api);
      });
    },
  };
}

/** The column actions behind the header menu, the header end track, and the inline rename. */
export function createColumnActionInternals(kit: StoreKit): ColumnActionInternals {
  const { get, set } = kit;
  return {
    _insertColumn(anchorColumnId, side) {
      const s = get();
      const insert = s.columnActions?.insert;
      if (!insert || runningInserts.has(kit.api) || refused(s)) return;
      const anchor = anchorColumnId === null ? -1 : s.columns.findIndex((c) => c.id === anchorColumnId);
      const index = anchor < 0 ? s.columns.length : side === "left" ? anchor : anchor + 1;
      const at = { index, side, anchorColumnId, count: 1 };
      const before = new Set(s.columns.map((c) => c.id));
      const release = startInsert(kit);
      whenSettled(runColumnGate(kit, "columnAction", anchorColumnId ?? undefined, (ctx) => insert(at, ctx)), (answer) => {
        release();
        if (answer) whenColumnAdded(kit, before, (columnId) => columnId !== null && emitColumnAction(kit, { kind: "insert", columnId, at: { ...at, column: definitionsOf(kit).find((c) => c.id === columnId) } }));
      });
    },
    _growColumns: (count) => insertColumns(kit, count),
    _renameColumn(columnId, title) {
      const s = get();
      if (s.renamingColumnId !== null) set({ renamingColumnId: null });
      const rename = s.columnActions?.rename;
      const column = s.columns.find((c) => c.id === columnId);
      const next = title.trim();
      if (!rename || !column || refused(s) || next === "" || next === columnTitleOf(column)) return;
      const prev = columnTitleOf(column);
      whenSettled(runColumnGate(kit, "columnAction", columnId, (ctx) => rename(columnId, next, ctx)), (answer) => answer && emitColumnAction(kit, { kind: "rename", columnId, title: next, prev }));
    },
    _removeColumns(requested) {
      const s = get();
      const remove = s.columnActions?.remove;
      const known = new Set(s.columns.map((c) => c.id));
      const columnIds = requested.filter((id) => known.has(id));
      if (!remove || refused(s) || columnIds.length === 0) return;
      const removeNow = (): void => {
        const columns = get().plugins.columnObservers.length > 0 ? removedColumnsOf(kit, columnIds) : [];
        whenSettled(runColumnGate(kit, "columnAction", columnIds[0], (ctx) => remove([...columnIds], ctx)), (answer) => answer && emitColumnAction(kit, { kind: "remove", columns }));
      };
      const confirm = s.onBeforeDeleteColumns;
      if (!confirm) return removeNow();
      whenSettled(
        runColumnGate(kit, "onBeforeDeleteColumns", columnIds[0], (ctx) => confirm(columnIds, ctx)),
        (answer) => {
          if (answer && answer.value !== false && !refused(get())) removeNow();
        },
      );
    },
    _replayColumnAction: (record, direction, onInserted) => replayColumnAction(kit, record, direction, onInserted),
    _setRenamingColumn(columnId) {
      const s = get();
      if (columnId !== null && (!s.columnActions?.rename || refused(s))) return;
      if (s.renamingColumnId !== columnId) set({ renamingColumnId: columnId });
    },
  };
}
