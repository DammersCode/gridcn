import { isThenable } from "./async-gate";
import type { GateContext, GateName } from "./gate-signal";
import { emitGridError } from "./grid-error";
import type { DataGridInternalActions } from "./internal-action-types";
import type { StoreKit } from "./store-kit";
import type { AnyColumnDef, DataGridStoreState } from "./types";
import { gestureRefusal } from "./write-refusal";

type ColumnActionInternals = Pick<DataGridInternalActions, "_insertColumn" | "_renameColumn" | "_removeColumns" | "_setRenamingColumn">;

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

/** Calls `columnActions.move` for a header drag, the menu, or a key: one call for a column, one per displaced column for a group block. */
export function requestColumnMoves(kit: StoreKit, movedId: string, order: readonly string[]): void {
  const s = kit.get();
  const move = s.columnActions?.move;
  if (!move || refused(s)) return;
  const current = s.columns.map((c) => c.id);
  if (current.includes(movedId)) {
    const toIndex = order.indexOf(movedId);
    if (toIndex !== current.indexOf(movedId)) void runColumnGate(kit, "columnAction", movedId, (ctx) => move(movedId, toIndex, ctx));
    return;
  }
  for (const [i, id] of order.entries()) {
    if (current[i] === id) continue;
    current.splice(current.indexOf(id), 1);
    current.splice(i, 0, id);
    void runColumnGate(kit, "columnAction", id, (ctx) => move(id, i, ctx));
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
      void runColumnGate(kit, "columnAction", anchorColumnId ?? undefined, (ctx) => insert({ index, side, anchorColumnId }, ctx));
    },
    _renameColumn(columnId, title) {
      const s = get();
      if (s.renamingColumnId !== null) set({ renamingColumnId: null });
      const rename = s.columnActions?.rename;
      const column = s.columns.find((c) => c.id === columnId);
      const next = title.trim();
      if (!rename || !column || refused(s) || next === "" || next === columnTitleOf(column)) return;
      void runColumnGate(kit, "columnAction", columnId, (ctx) => rename(columnId, next, ctx));
    },
    _removeColumns(requested) {
      const s = get();
      const remove = s.columnActions?.remove;
      const known = new Set(s.columns.map((c) => c.id));
      const columnIds = requested.filter((id) => known.has(id));
      if (!remove || refused(s) || columnIds.length === 0) return;
      const removeNow = (): void => void runColumnGate(kit, "columnAction", columnIds[0], (ctx) => remove([...columnIds], ctx));
      const confirm = s.onBeforeDeleteColumns;
      if (!confirm) return removeNow();
      whenSettled(
        runColumnGate(kit, "onBeforeDeleteColumns", columnIds[0], (ctx) => confirm(columnIds, ctx)),
        (answer) => {
          if (answer && answer.value !== false && !refused(get())) removeNow();
        },
      );
    },
    _setRenamingColumn(columnId) {
      const s = get();
      if (columnId !== null && (!s.columnActions?.rename || refused(s))) return;
      if (s.renamingColumnId !== columnId) set({ renamingColumnId: columnId });
    },
  };
}
