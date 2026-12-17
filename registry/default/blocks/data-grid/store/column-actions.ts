import { isThenable } from "./async-gate";
import type { GateContext, GateName } from "./gate-signal";
import { emitGridError } from "./grid-error";
import type { DataGridInternalActions } from "./internal-action-types";
import type { StoreKit } from "./store-kit";
import type { AnyColumnDef, DataGridStoreState } from "./types";
import { gestureRefusal } from "./write-refusal";
import { callIsolated } from "./write-ack";
import { getCellValue, setCellValue } from "../columns/column-helpers";
import type { ColumnActionRecord } from "./sync-props-types";
import type { DataOp } from "../types";
import { findLastIndex } from "../lib/typed";

type ColumnActionInternals = Pick<DataGridInternalActions, "_insertColumn" | "_renameColumn" | "_removeColumns" | "_setRenamingColumn" | "_replayColumnAction">;
type RemovedColumns = Extract<ColumnActionRecord, { kind: "remove" }>["columns"];

/** The title a rename compares with: a string header, else the column id. */
export const columnTitleOf = (column: AnyColumnDef): string => (typeof column.header === "string" ? column.header : column.id);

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
  return Promise.resolve(result).then(
    (value) => (settled() ? { value } : null),
    (error: unknown) => (settled() ? fail(error) : null),
  );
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

/** Calls `then` with the first column id that `columns` adds after `before`; nothing when the next `columns` adds none. */
function whenColumnAdded(kit: StoreKit, before: ReadonlySet<string>, then: (columnId: string) => void): void {
  pendingAdds.get(kit.api)?.();
  pendingAdds.delete(kit.api);
  const added = kit.get().columns.find((c) => !before.has(c.id));
  if (added) return then(added.id);
  const off = kit.api.subscribe((next, prev) => {
    if (next.columns === prev.columns) return;
    off();
    pendingAdds.delete(kit.api);
    const id = next.columns.find((c) => !before.has(c.id))?.id;
    // the columns sync runs during a render
    if (id !== undefined) queueMicrotask(() => then(id));
  });
  pendingAdds.set(kit.api, off);
}

/** The definitions, places, and loaded cell values of the columns a remove takes. */
function removedColumnsOf(kit: StoreKit, columnIds: readonly string[]): RemovedColumns {
  const s = kit.get();
  const defs = kit.memory.lastPropsColumns.length > 0 ? kit.memory.lastPropsColumns : s.columns;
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
  const indexes = s.dataWrite.rowIndexCache.peek(s.data);
  const ops: DataOp<unknown>[] = [];
  for (const { rowId, value } of entry.values) {
    const index = indexes?.get(rowId) ?? s.data.findIndex((row, i) => row !== undefined && s.getRowId(row, i) === rowId);
    const row = s.data[index];
    if (row === undefined) continue;
    const prev = getCellValue<unknown, typeof column>(row, column);
    if (Object.is(prev, value)) continue;
    ops.push({ type: "update", rowId, row: setCellValue<unknown, typeof column>(row, column, value), prev: row, cells: [{ columnId: column.id, value, prev }] });
  }
  if (ops.length > 0) s.actions.commitChange({ ops, source: "history" });
}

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
      if (result === "applied") whenColumnAdded(kit, before, (columnId) => onInserted?.(record.columnId, columnId));
      return result;
    }
    case "remove": {
      const ids = record.columns.map((entry) => entry.column.id);
      if (direction === "redo") return remove ? gate(ids[0], (ctx) => remove(ids, ctx)) : "unavailable";
      if (!insert) return "unavailable";
      for (const entry of record.columns) {
        const before = new Set(kit.get().columns.map((c) => c.id));
        const at = { index: entry.index, side: "left" as const, anchorColumnId: kit.get().columns[entry.index]?.id ?? null, column: entry.column };
        const result = await gate(entry.column.id, (ctx) => insert(at, ctx));
        if (result !== "applied") return result;
        whenColumnAdded(kit, before, (columnId) => {
          onInserted?.(entry.column.id, columnId);
          restoreColumnValues(kit, entry, columnId);
        });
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

/** Calls `columnActions.move` for a header drag, the menu, or a key: one call for a column, one per displaced column for a group block. `toIndex` is an index in `columns`, pinned and hidden columns included. */
export function requestColumnMoves(kit: StoreKit, movedId: string, order: readonly string[]): void {
  const s = kit.get();
  const move = s.columnActions?.move;
  if (!move || refused(s)) return;
  const current = s.columns.map((c) => c.id);
  const members = current.includes(movedId) ? [movedId] : current.filter((id) => kit.memory.groupModel?.paths.get(id)?.includes(movedId));
  if (members.length === 0) return;
  // only the moved columns move: a column left of its place moves there now, one right of it when the scan reaches its place
  for (const [i, id] of columnsAfterMove(current, members, order).entries()) {
    if (current[i] === id || !members.includes(id)) continue;
    const from = current.indexOf(id);
    current.splice(from, 1);
    current.splice(i, 0, id);
    whenSettled(runColumnGate(kit, "columnAction", id, (ctx) => move(id, i, ctx)), (answer) => answer && emitColumnAction(kit, { kind: "move", columnId: id, from, to: i }));
  }
}

/** The column actions behind the header menu, the header end track, and the inline rename. */
export function createColumnActionInternals(kit: StoreKit): ColumnActionInternals {
  const { get, set } = kit;
  return {
    _insertColumn(anchorColumnId, side) {
      const s = get();
      const insert = s.columnActions?.insert;
      if (!insert || refused(s)) return;
      const anchor = anchorColumnId === null ? -1 : s.columns.findIndex((c) => c.id === anchorColumnId);
      const index = anchor < 0 ? s.columns.length : side === "left" ? anchor : anchor + 1;
      const at = { index, side, anchorColumnId };
      const before = new Set(s.columns.map((c) => c.id));
      whenSettled(runColumnGate(kit, "columnAction", anchorColumnId ?? undefined, (ctx) => insert(at, ctx)), (answer) => {
        if (answer) whenColumnAdded(kit, before, (columnId) => emitColumnAction(kit, { kind: "insert", columnId, at }));
      });
    },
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
        const columns = removedColumnsOf(kit, columnIds);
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
