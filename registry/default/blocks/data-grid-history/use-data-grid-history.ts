"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentType, type Dispatch, type ReactNode, type SetStateAction } from "react";
import { getCellValue, useDataGridApi, useDataGridFilterState, useDataGridSearchText, useDataGridSortState, type DataChange, type DataOp, type DataGridApi, type DataGridPlugin, type DataGridStoreWrapper, type ServerSpec, type ColumnActionRecord, type ColumnDefOf } from "@/registry/default/blocks/data-grid/data-grid";
import { HISTORY_KEYMAP } from "./history-keymap";
import { setCellValue, serverSpecOf, warnDevOnce, callIsolated, createHistory, buildRollback, dataIndexesOf, rebaseOntoCurrent, takenRowIdsOf, replayColumnAction, sourceRefusal, useDataGridAnnounce, useDataGridSelector, usePluginOptions, type OrphanReverts } from "@/registry/default/blocks/data-grid/data-grid-sdk";
// file-local declaration, so the literal below typechecks in consumers without @types/node
declare const process: { env: { NODE_ENV?: string | undefined } };

export type RecordSources<TData> =
  | readonly DataChange<TData>["source"][]
  | ((defaults: readonly DataChange<TData>["source"][]) => readonly DataChange<TData>["source"][]);

/** Options for {@link useDataGridHistory}. */
export type UseDataGridHistoryOptions<TData> = {
  /** Maximum number of entries kept on the undo stack (default `100`); oldest entries are dropped past this. A change between renders keeps the entries and trims to the new value. */
  capacity?: number | undefined;
  /**
   * Identity of the dataset; a change between renders clears both stacks, so undo after a dataset
   * swap cannot reinsert rows from the old dataset. A function receives the grid's sort, filters,
   * filter join, search text, group columns and pivot, and returns the key, so `datasetKey: serverSpecKey` clears the stacks on every
   * server spec change and needs no server hook result. Omit it and reset with `clear()` instead.
   */
  datasetKey?: string | number | ((spec: ServerSpec) => string | number) | undefined;
  /**
   * Which `DataChange.source` values go on the undo stack. Defaults to
   * `["edit", "paste", "fill", "delete", "cut", "row-operation", "import", "replace", "app"]`: `"stream"` stays
   * out because a 100-updates/s `updateCells` feed would otherwise evict the user's whole undo
   * stack within seconds. Pass a list to replace the set, or a function of the defaults to edit it, for
   * example `(defaults) => [...defaults, "stream"]` to record streams too. `"history"`, `"rollback"`,
   * `"merge"`, and `"id-swap"` are never recorded, whatever the list says — that is what keeps an undo
   * from pushing a second entry.
   */
  recordSources?: RecordSources<TData> | undefined;
  /**
   * Called when `undo` or `redo` finds a row its change needs missing from `data`, and applies nothing.
   * `"unloaded-rows"`: `data` has holes (scroll mode) or holds part of the result (`totalRowCount` above its length or `null`, such as one
   * server page or a cursor source); the entry stays, so the same call works after the rows load.
   * `"rows-gone"`: `data` holds the whole result and lacks the rows; the entry is dropped. The live region announces both.
   * `"id-taken"`: the change would give a row an id that another row holds; the entry stays, so the same call works once that row is gone.
   * A throw goes to `reportError` and does not stop the grid.
   */
  onSkip?: ((ctx: HistorySkip) => void) | undefined;
};

/** What {@link UseDataGridHistoryOptions.onSkip} receives. */
export type HistorySkip = {
  direction: "undo" | "redo";
  reason: "unloaded-rows" | "rows-gone" | "id-taken";
  /** Ids of the rows the change needs and `data` lacks; for `"id-taken"`, the ids the change would give its rows while other rows hold them. */
  rowIds: readonly string[];
};

/** The ids of the rows `change` needs (an insert needs none). */
function neededRowIds<TData>(change: DataChange<TData>): string[] {
  return [...new Set(change.ops.flatMap((op) => (op.type === "insert" ? [] : [op.rowId])))];
}

/**
 * The id of `prev` for an update that changes the row id and names the id of `row`, else `null`. Undo and redo find
 * the row by it when `data` lacks `rowId`: the redo of an edit of the id field, or the undo of an app update that named the id before it.
 */
function priorIdOf<TData>(op: Extract<DataOp<TData>, { type: "update" }>, getRowId: (row: unknown, index: number) => string): string | null {
  try {
    const priorId = getRowId(op.prev, 0);
    return priorId !== op.rowId && getRowId(op.row, 0) === op.rowId ? priorId : null;
  } catch {
    // the entry is already popped, so a throwing getRowId only loses the fallback
    return null;
  }
}

/** Whether `data` has an unloaded row; `Array.prototype.some` skips holes, so the scan tests indices. */
function hasHoles(data: readonly unknown[]): boolean {
  for (let i = 0; i < data.length; i++) if (!(i in data) || data[i] === undefined) return true;
  return false;
}

/** Sources `useDataGridHistory` records when `recordSources` is omitted — everything a user did on purpose (`"history"` is skipped before the filter runs). */
const DEFAULT_RECORD_SOURCES: readonly DataChange<unknown>["source"][] = [
  "edit",
  "paste",
  "fill",
  "delete",
  "cut",
  "row-operation",
  "import",
  "replace",
  "app",
];

const NOT_MOUNTED_CHECK_MS = 2000;

/** Return value of {@link useDataGridHistory}. */
export type UseDataGridHistoryResult<TData> = {
  /** One entry of the grid's `plugins` prop — the plugin's `onDataChange` observer records the grid's data changes, its `undo`/`redo` commands back the mod+Z/mod+Shift+Z bindings, and its `Mount` hands the grid's api handle to the imperative triggers below. Stable for the hook's lifetime. An inline `plugins={[plugin]}` is fine: re-resolution is gated on entry identity (name + member references), not on the array's. */
  plugin: DataGridPlugin<TData>;
  /** Imperative undo (a toolbar button outside the keyboard bindings); no-op when nothing to undo, the grid is not mounted yet, or the grid is read-only. Applies nothing and calls `onSkip` when a needed row is missing. */
  undo: () => void;
  /** Imperative redo; see {@link UseDataGridHistoryResult.undo}. */
  redo: () => void;
  /** `true` when `undo` would do something now: an entry exists and the grid takes the write: not `readOnly`, and no server hook holds the rows. */
  canUndo: boolean;
  /** `true` when `redo` would do something now: an entry exists and the grid takes the write: not `readOnly`, and no server hook holds the rows. */
  canRedo: boolean;
  /** Number of entries on the undo stack, also while the grid is `readOnly`; 0 when there is nothing to undo. */
  historySize: number;
  /** Clears both stacks. A dataset change clears them itself when `datasetKey` changes; use `clear` for an imperative reset. */
  clear: () => void;
  /**
   * Reverts `change` (the object an `onDataChange` handler received) after its save failed: applies the
   * inverse with `source: "rollback"` and drops the entry from the stacks, so no dead undo step remains.
   * A cell reverts only while it still holds the change's value, so later edits survive. A change the
   * user already undid is dropped without a write. A cell that a later recorded edit wrote keeps that edit, also when it wrote the same value. A whole-row update reverts only while the row is shallow-equal to the change's row. No-op when the grid is not mounted yet. A read-only grid and a server hold take the revert, as `commitChange` takes every `source: "rollback"` change.
   */
  rollback: (change: DataChange<TData>) => void;
  /**
   * Applies a programmatic change (the consumer-built operation batch) to the grid as one write AND
   * registers it as one undo entry — `commitChange` with `source: "app"`, which the observer
   * records like any user gesture. Returns `false` when nothing is written (the grid is not mounted yet, is `readOnly`, or every operation was an insert of a row `data` already holds), `true` otherwise.
   * `label` is an optional human-readable entry label.
   */
  record: (change: RecordedChange<TData>, label?: string) => boolean;
};

/** The change `record` takes. `source` is optional: `record` stores every entry as `"app"`. */
export type RecordedChange<TData> = Omit<DataChange<TData>, "source"> & { source?: DataChange<TData>["source"] | undefined };

type ForceUpdate = Dispatch<SetStateAction<number>>;
/** The column record behind each column entry (an entry has no `ops`), and the shown id of each recorded column id that a replayed insert changed. */
type ColumnRecords<TData> = {
  records: WeakMap<DataChange<TData>, ColumnActionRecord>;
  ids: Map<string, string>;
  /** The definition of each inserted column by its recorded id: it reads the values that inserted rows keep under that id. */
  definitions: Map<string, ColumnDefOf<unknown>>;
  /** The newest column entries that a write past the last column asked for; the change that fills them joins their step. */
  grown: DataChange<TData>[];
  /** The step of each entry that one undo or redo runs together with its neighbors. */
  steps: WeakMap<DataChange<TData>, object>;
};
type History<TData> = ReturnType<typeof createHistory<TData>>;
type GridAnnounce = ReturnType<typeof useDataGridAnnounce>;
type HistoryRefs<TData> = { apiRef: { current: DataGridApi<TData> | null }; announceRef: { current: GridAnnounce | null } };

/** The most inserted columns whose definition is kept: the oldest one drops out first. */
const MAX_DEFINITIONS = 1000;

function noteDefinition(definitions: Map<string, ColumnDefOf<unknown>>, columnId: string, column: ColumnDefOf<unknown>): void {
  definitions.delete(columnId);
  definitions.set(columnId, column);
  const oldest = definitions.keys().next().value;
  if (definitions.size > MAX_DEFINITIONS && oldest !== undefined) definitions.delete(oldest);
}

function forgetColumns<TData>({ ids, definitions }: ColumnRecords<TData>): void {
  ids.clear();
  definitions.clear();
}

/** The entry stacks, cleared on a new fixed `datasetKey`, and the re-render after each mutating call. */
function useHistoryStore<TData>({ capacity, datasetKey }: UseDataGridHistoryOptions<TData>) {
  const [history] = useState(() => createHistory<TData>({ capacity }));
  const [columnRecords] = useState<ColumnRecords<TData>>(() => ({ records: new WeakMap(), ids: new Map(), definitions: new Map(), grown: [], steps: new WeakMap() }));
  // history's canUndo/canRedo are getters on a mutable object; this forces a re-render
  // after every mutating call so callers see them update even when nothing else re-renders
  // this hook (e.g. `clear()`, or a consumer setter that dedupes identical arrays).
  const [, forceUpdate] = useState(0);
  useLayoutEffect(() => {
    const size = history.size;
    history.setCapacity(capacity ?? 100);
    if (history.size !== size) forceUpdate((n) => n + 1);
  }, [capacity, history]);

  // stale entries reference the old dataset: undo after a swap would resurrect dead rows
  const fixedKey = typeof datasetKey === "function" ? undefined : datasetKey;
  const prevDatasetKey = useRef(fixedKey);
  useEffect(() => {
    if (prevDatasetKey.current === fixedKey) return;
    prevDatasetKey.current = fixedKey;
    history.clear();
    forgetColumns(columnRecords);
    forceUpdate((n) => n + 1);
  }, [fixedKey, history, columnRecords]);
  return { history, columnRecords, forceUpdate };
}

/** The latest `onSkip`, spec key, and recorded sources, read at call time. */
function useHistoryOptions<TData>({ datasetKey, recordSources, onSkip }: UseDataGridHistoryOptions<TData>) {
  const recorded = useMemo(
    () =>
      new Set<DataChange<TData>["source"]>(
        typeof recordSources === "function" ? recordSources(DEFAULT_RECORD_SOURCES) : (recordSources ?? DEFAULT_RECORD_SOURCES),
      ),
    [recordSources],
  );
  return usePluginOptions({ onSkip, specKeyOf: typeof datasetKey === "function" ? datasetKey : null, recorded });
}

type HistoryOptions<TData> = ReturnType<typeof useHistoryOptions<TData>>;

/** Warns once when a trigger runs, or two seconds pass, before the plugin mounted. */
function useNotMountedWarning<TData>(apiRef: HistoryRefs<TData>["apiRef"]) {
  const warnedNotMounted = useRef(false);
  const warnNotMounted = useCallback((method: string) => {
    if (warnedNotMounted.current || process.env.NODE_ENV === "production") return;
    warnedNotMounted.current = true;
    console.warn(`[data-grid-history] ${method}() ran before the history plugin mounted, so it did nothing. Pass "plugin" in the plugins prop of the grid, or spread useDataGridState onto the grid.`);
  }, []);

  useEffect(() => {
    if (process.env.NODE_ENV === "production") return;
    const timer = setTimeout(() => {
      if (apiRef.current || warnedNotMounted.current) return;
      warnedNotMounted.current = true;
      console.warn(`[data-grid-history] The history plugin never mounted, so undo and redo do nothing. Pass "plugin" (or "plugins" from useDataGridState) to the grid's plugins prop.`);
    }, NOT_MOUNTED_CHECK_MS);
    return () => clearTimeout(timer);
  }, [apiRef]);
  return warnNotMounted;
}

type HistoryCore<TData> = HistoryRefs<TData> & { history: History<TData>; columnRecords: ColumnRecords<TData>; forceUpdate: ForceUpdate; options: HistoryOptions<TData>; warnNotMounted: (method: string) => void };

/** Undo and redo through the grid: rebases the entry onto the current rows, and keeps or drops it when its rows are gone or taken. */
function useHistorySteps<TData>({ history, columnRecords, forceUpdate, options, warnNotMounted, apiRef, announceRef }: HistoryCore<TData>) {
  const warnedSparseData = useRef(false);
  const replayingColumns = useRef(false);
  const applyRef = useRef<((direction: HistorySkip["direction"]) => void) | null>(null);
  const applyHistoryChange = useCallback(
    (direction: HistorySkip["direction"]) => {
      // the column inserts of a write and its values are one step
      const continueStep = (done: DataChange<TData>) => {
        const next = history.top(direction);
        const step = columnRecords.steps.get(done);
        if (next && step && columnRecords.steps.get(next) === step) applyRef.current?.(direction);
      };
      const api = apiRef.current;
      if (!api) return warnNotMounted(direction);
      const state = api.store.getState();
      // A refused revert would only lose the popped entry; a column replay in flight keeps the stacks in order.
      if (sourceRefusal(state, "history") || replayingColumns.current) return;
      // one lookup through the grid's row index, shared by the rebase and the missing-row check
      let indexById: ReadonlyMap<string, number> = new Map();
      const loaded = (rowId: string) => state.data[indexById.get(rowId) ?? -1] !== undefined;
      const rebase = (entry: DataChange<TData>) => {
        indexById = dataIndexesOf(api.store, neededRowIds(entry));
        const priorIds = new Map<DataOp<TData>, string>();
        for (const op of entry.ops) {
          const priorId = op.type === "update" && !loaded(op.rowId) ? priorIdOf(op, state.getRowId) : null;
          if (priorId !== null) priorIds.set(op, priorId);
        }
        if (priorIds.size > 0) {
          const more = dataIndexesOf(api.store, [...priorIds.values()]);
          if (more !== indexById) indexById = new Map([...indexById, ...more]);
        }
        const target = priorIds.size === 0 ? entry : { ...entry, ops: entry.ops.map((op) => {
          const priorId = priorIds.get(op);
          return priorId !== undefined && loaded(priorId) ? { ...op, rowId: priorId } : op;
        }) };
        return rebaseOntoCurrent(withShownCells(target, columnRecords, state.columns), { data: state.data, getRowId: state.getRowId, columns: state.columns, indexById });
      };
      const change = direction === "undo" ? history.undo(rebase) : history.redo(rebase);
      if (!change) return;
      const entry = history.entryOf(change) ?? change;
      const columnRecord = columnRecords.records.get(entry);
      if (columnRecord) {
        replayingColumns.current = true;
        const shownIds = columnRecords.ids;
        void replayColumnAction(api.store, withShownIds(columnRecord, shownIds), direction, (recordedId, columnId) => setShownId(shownIds, recordedId, columnId)).then((result) => {
          replayingColumns.current = false;
          // an entry that can never run would block every older entry
          if (result === "unavailable") history.discard(change);
          else if (result === "failed") history.restore(change);
          forceUpdate((n) => n + 1);
          if (result === "applied") continueStep(entry);
        });
        return;
      }
      const missing = neededRowIds(change).filter((rowId) => !loaded(rowId));
      const holes = missing.length > 0 && hasHoles(state.data);
      // an unknown count (`null`, a cursor source) or a count above the loaded rows means `data` holds a part of the result
      const partial = holes || state.totalRowCount === null || (typeof state.totalRowCount === "number" && state.totalRowCount > state.data.length);
      if (!warnedSparseData.current && holes && process.env.NODE_ENV !== "production") {
        warnedSparseData.current = true;
        console.warn(
          "[data-grid-history] undo ran over a sparse (lazy) data array: unloaded rows are holes, so an undo that needs them is blocked and keeps its entry. Use a hole-tolerant getRowId and pass a datasetKey (or call clear()) when server.refresh() replaces the rows or the dataset changes.",
        );
      }
      const taken = missing.length === 0 ? takenRowIdsOf(api.store, change) : [];
      if (taken.length > 0) {
        // the other row can go, so the entry stays
        history.restore(change);
        forceUpdate((n) => n + 1);
        announceRef.current?.("historyIdTaken", taken.length);
        callIsolated("useDataGridHistory onSkip threw:", () => options.getState().onSkip?.({ direction, reason: "id-taken", rowIds: taken }), "[data-grid-history]");
        return;
      }
      if (missing.length === 0) {
        api.actions.commitChange(change);
        forceUpdate((n) => n + 1);
        return continueStep(entry);
      }
      if (partial) history.restore(change);
      else history.discard(change);
      forceUpdate((n) => n + 1);
      announceRef.current?.("historyBlocked", missing.length, partial);
      callIsolated("useDataGridHistory onSkip threw:", () => options.getState().onSkip?.({ direction, reason: partial ? "unloaded-rows" : "rows-gone", rowIds: missing }), "[data-grid-history]");
    },
    [history, columnRecords, options, warnNotMounted, apiRef, announceRef, forceUpdate],
  );

  useLayoutEffect(() => {
    applyRef.current = applyHistoryChange;
  }, [applyHistoryChange]);
  const undo = useCallback(() => applyHistoryChange("undo"), [applyHistoryChange]);
  const redo = useCallback(() => applyHistoryChange("redo"), [applyHistoryChange]);
  return { undo, redo };
}

/** `clear`, and `record` of an app change. */
function useHistoryWrites<TData>({ history, columnRecords, forceUpdate, warnNotMounted, apiRef }: HistoryCore<TData>) {
  const clear = useCallback(() => {
    history.clear();
    forgetColumns(columnRecords);
    forceUpdate((n) => n + 1);
  }, [history, columnRecords, forceUpdate]);

  const record = useCallback(
    (change: RecordedChange<TData>, label?: string) => {
      const api = apiRef.current;
      if (!api) {
        warnNotMounted("record");
        return false;
      }
      if (sourceRefusal(api.store.getState(), "app")) return false;
      const fresh = withoutPresentInserts(api.store, { ...change, source: "app" });
      if (fresh.ops.length === 0) return false;
      // `source: "app"` tags the imperative entry, and the observer records it
      api.actions.commitChange({ ...fresh, source: "app", ...(label !== undefined ? { label } : {}) });
      forceUpdate((n) => n + 1);
      return true;
    },
    [warnNotMounted, apiRef, forceUpdate],
  );
  return { clear, record };
}

type ResultInput<TData> = Pick<UseDataGridHistoryResult<TData>, "plugin" | "undo" | "redo" | "clear" | "rollback" | "record"> & { history: History<TData>; refused: boolean };

function historyResult<TData>({ plugin, undo, redo, history, refused, clear, rollback, record }: ResultInput<TData>): UseDataGridHistoryResult<TData> {
  return {
    plugin,
    undo,
    redo,
    canUndo: history.canUndo && !refused,
    canRedo: history.canRedo && !refused,
    historySize: history.size,
    clear,
    rollback,
    record,
  };
}

type PluginInput<TData> = Pick<HistoryCore<TData>, "history" | "columnRecords" | "forceUpdate" | "options" | "apiRef"> & {
  rolledBack: WeakSet<DataChange<TData>>;
  orphanReverts: OrphanReverts;
  undo: () => void;
  redo: () => void;
  Mount: ComponentType | null;
};

/** The history plugin: records the grid's changes, follows id swaps and server merges, and runs the undo and redo commands. */
function useHistoryPlugin<TData>({ history, columnRecords, forceUpdate, options, apiRef, rolledBack, orphanReverts, undo, redo, Mount }: PluginInput<TData>) {
  return useMemo<DataGridPlugin<TData>>(
    () => ({
      name: "history",
      onDataChange: (next, change, ctx) => {
        // a kept revert holds only until another write touches its row
        if (change.source !== "rollback" && orphanReverts.size > 0) for (const op of change.ops) orphanReverts.delete(op.rowId);
        if (change.source === "rollback" || change.source === "merge") {
          const { reverts, serverRowIds } = change;
          const revertedEntry =
            reverts !== undefined && (change.source === "rollback" ? history.restore(reverts) || history.discard(reverts) : history.discard(reverts));
          const prunedEntries = serverRowIds !== undefined && history.dropRows(serverRowIds);
          if (revertedEntry || prunedEntries) forceUpdate((n) => n + 1);
          return;
        }
        if (change.source === "id-swap") {
          const swapped = new Map<unknown, number>();
          for (const op of change.ops) if (op.type === "update") swapped.set(op.row, -1);
          next.forEach((row, index) => {
            if (swapped.get(row) === -1) swapped.set(row, index);
          });
          const getRowId = ctx.api.store.getState().getRowId;
          const swaps = change.ops.flatMap((op) =>
            op.type === "update" ? [{ oldId: op.rowId, newId: getRowId(op.row, Math.max(0, swapped.get(op.row) ?? 0)), oldRow: op.prev, newRow: op.row }] : [],
          );
          if (history.replaceRowIds(swaps)) forceUpdate((n) => n + 1);
          return;
        }
        if (change.source === "history") return;
        if (!options.getState().recorded.has(change.source) || rolledBack.has(change)) return;
        const grown = columnRecords.grown.splice(0);
        if (grown.length > 0 && history.top("undo") === grown.at(-1) && fillsColumns(change, grown.map((column) => columnRecords.records.get(column)))) {
          const step = {};
          for (const part of [...grown, change]) columnRecords.steps.set(part, step);
        }
        history.push(change);
        forceUpdate((n) => n + 1);
      },
      onColumnAction: (record, ctx) => {
        apiRef.current = ctx.api;
        const entry: DataChange<TData> = { ops: [], source: "app" };
        columnRecords.records.set(entry, record);
        if (record.kind === "insert" && record.at.column) noteDefinition(columnRecords.definitions, record.columnId, record.at.column);
        const joins = record.kind === "insert" && record.grown === true;
        if (joins) columnRecords.grown.push(entry);
        else columnRecords.grown.splice(0);
        history.push(entry);
        forceUpdate((n) => n + 1);
      },
      commands: {
        undo: {
          run: (ctx) => {
            apiRef.current = ctx.api;
            undo();
          },
        },
        redo: {
          run: (ctx) => {
            apiRef.current = ctx.api;
            redo();
          },
        },
      },
      keymap: HISTORY_KEYMAP,
      Mount: Mount ?? undefined,
    }),
    [history, columnRecords, options, rolledBack, orphanReverts, undo, redo, forceUpdate, apiRef, Mount],
  );
}

/**
 * Operation-based undo/redo as a grid plugin. Records the grid's own `onDataChange` stream (the observer
 * runs after the store write and after the consumer's `onDataChange`), and undoes/redoes by
 * applying the inverted operation batch back through the grid's `commitChange` (an update with `cells` writes only those cells onto the current row) — one write, one emit,
 * so a controlled `data` prop sees the same change the user made.
 *
 * Design: the plugin does not take `data`/`setData` — the grid's store is the write target, and
 * the consumer's controlled-data echo (their `onDataChange` calling their own state setter)
 * stays exactly where it always was. `undo`/`redo` applied through the grid carry
 * `source: "history"`, which the observer skips, so each undo or redo records no second entry.
 */
export function useDataGridHistory<TData>(opts: UseDataGridHistoryOptions<TData> = {}): UseDataGridHistoryResult<TData> {
  const { history, columnRecords, forceUpdate } = useHistoryStore(opts);
  const options = useHistoryOptions(opts);

  // The grid's imperative handle, stashed by the plugin's Mount (and refreshed by every
  // command/observer ctx): the imperative `undo`/`redo`/`record` triggers below run through it.
  const apiRef = useRef<DataGridApi<TData> | null>(null);
  const announceRef = useRef<ReturnType<typeof useDataGridAnnounce> | null>(null);
  const refusedRef = useRef(false);
  const warnNotMounted = useNotMountedWarning(apiRef);
  const core = { history, columnRecords, forceUpdate, options, warnNotMounted, apiRef, announceRef };
  const { undo, redo } = useHistorySteps(core);
  const { clear, record } = useHistoryWrites(core);

  const rolledBack = useMemo(() => new WeakSet<DataChange<TData>>(), []);
  const orphanReverts = useMemo<OrphanReverts>(() => new Map(), []);

  const rollback = useCallback(
    (change: DataChange<TData>) => {
      const api = apiRef.current;
      if (!api) return warnNotMounted("rollback");
      // a read-only grid blocks the user, not the app reverting its own refused save
      if (sourceRefusal(api.store.getState(), "rollback")) return;
      const part = history.rollbackPart(change);
      rolledBack.add(change);
      const undoSize = history.size;
      const found = history.discard(change);
      const alreadyUndone = found && history.size === undoSize;
      if (!alreadyUndone) api.actions.commitChange({ ...buildRollback(part, api.store.getState(), orphanReverts), reverts: change });
      forceUpdate((n) => n + 1);
    },
    [history, rolledBack, orphanReverts, warnNotMounted, forceUpdate],
  );

  // The Mount must keep ONE identity for the hook's lifetime (a fresh component type per render
  // would remount it); the api stash touches no hook state, so a once-created closure is safe.
  const mountRef = useRef<ComponentType | null>(null);
  if (mountRef.current === null) {
    const ref = apiRef;
    const announce = announceRef;
    mountRef.current = function HistoryApiStash(): ReactNode {
      ref.current = useDataGridApi<TData>();
      announce.current = useDataGridAnnounce();
      const refused = useDataGridSelector((s) => sourceRefusal(s, "history") !== null);
      useEffect(() => {
        if (refusedRef.current === refused) return;
        refusedRef.current = refused;
        forceUpdate((n) => n + 1);
      }, [refused]);
      const sorts = useDataGridSortState();
      const filters = useDataGridFilterState();
      const searchText = useDataGridSearchText();
      const filterJoin = useDataGridSelector((s) => s.filterJoin);
      const byWord = useDataGridSelector((s) => s.searchOptions.byWord !== false);
      const groupBy = useDataGridSelector((s) => s.groupBy);
      const pivotColumnIds = useDataGridSelector((s) => s.pivotColumnIds);
      const specKey = useMemo(
        () =>
          options.getState().specKeyOf?.({
            ...serverSpecOf({ sortState: sorts, filterState: filters, filterJoin, searchText, searchOptions: { byWord } }),
            ...(groupBy.length > 0 ? { groupBy } : null),
            ...(pivotColumnIds.length > 0 ? { pivot: { columnIds: pivotColumnIds } } : null),
          }),
        [sorts, filters, filterJoin, searchText, byWord, groupBy, pivotColumnIds],
      );
      const lastSpecKey = useRef(specKey);
      useEffect(() => {
        if (lastSpecKey.current === specKey) return;
        lastSpecKey.current = specKey;
        history.clear();
        forgetColumns(columnRecords);
        forceUpdate((n) => n + 1);
      }, [specKey]);
      return null;
    };
  }

  const plugin = useHistoryPlugin({ history, columnRecords, forceUpdate, options, apiRef, rolledBack, orphanReverts, undo, redo, Mount: mountRef.current });

  return historyResult({ plugin, undo, redo, history, refused: refusedRef.current, clear, rollback, record });
}

/** Whether `change` writes a value into one of the inserted columns. */
function fillsColumns<TData>(change: DataChange<TData>, records: readonly (ColumnActionRecord | undefined)[]): boolean {
  const columns = records.flatMap((record) => (record?.kind === "insert" && record.at.column ? [record.at.column] : []));
  const ids = new Set(columns.map((column) => column.id));
  const filled = (row: TData) => columns.some((column) => ![undefined, null, ""].some((blank) => getCellValue<unknown, typeof column>(row, column) === blank));
  return change.ops.some((op) => (op.type === "insert" && filled(op.row)) || (op.type === "update" && op.cells?.some((cell) => ids.has(cell.columnId)) === true));
}

/** Notes that the column shown as `recordedId` now shows as `columnId`: every recorded id that pointed at it follows. */
function setShownId(ids: Map<string, string>, recordedId: string, columnId: string): void {
  const prev = ids.get(recordedId) ?? recordedId;
  if (prev === columnId) return;
  for (const [key, value] of ids) if (value === prev) ids.set(key, columnId);
  ids.set(recordedId, columnId);
  ids.set(prev, columnId);
}

/** `row` with the value of each recorded column written to the column that took its place. */
function withMovedValues<TData>(row: TData, moved: readonly { from: ColumnDefOf<unknown>; to: ColumnDefOf<unknown> }[]): TData {
  let next = row;
  for (const { from, to } of moved) {
    const value = getCellValue<unknown, typeof from>(row, from);
    if (value !== undefined) next = setCellValue<unknown, typeof to>(next, to, value) as TData; // the column definitions reach the history with their row type erased
  }
  return next;
}

/** `change` with the cells of its updates on the column ids shown now: an inserted column can come back under a new id. */
function withShownCells<TData>(change: DataChange<TData>, { ids, definitions }: ColumnRecords<TData>, columns: readonly ColumnDefOf<unknown>[]): DataChange<TData> {
  if (ids.size === 0) return change;
  const moved = Array.from(ids).flatMap(([recordedId, shownId]) => {
    const from = definitions.get(recordedId);
    const to = columns.find((column) => column.id === shownId);
    return from && to && recordedId !== shownId ? [{ from, to }] : [];
  });
  const ops = change.ops.map((op) => (op.type === "insert" ? { ...op, row: withMovedValues(op.row, moved) } : op.type === "update" && op.cells ? { ...op, cells: op.cells.map((cell) => ({ ...cell, columnId: ids.get(cell.columnId) ?? cell.columnId })) } : op));
  return { ...change, ops };
}

/** `record` with each column id replaced by the id its column shows now. */
function withShownIds(record: ColumnActionRecord, ids: ReadonlyMap<string, string>): ColumnActionRecord {
  if (ids.size === 0) return record;
  const shown = (id: string) => ids.get(id) ?? id;
  switch (record.kind) {
    case "insert":
      return { ...record, columnId: shown(record.columnId), at: { ...record.at, anchorColumnId: record.at.anchorColumnId === null ? null : shown(record.at.anchorColumnId) } };
    case "remove":
      return { ...record, columns: record.columns.map((entry) => ({ ...entry, column: { ...entry.column, id: shown(entry.column.id) } })) };
    default:
      return { ...record, columnId: shown(record.columnId) };
  }
}

/** Drops an insert whose row id `data` already holds (the caller applied it first), so `record` never writes a row twice; warns once in development. */
function withoutPresentInserts<TData>(store: DataGridStoreWrapper, change: DataChange<TData>): DataChange<TData> {
  if (!change.ops.some((op) => op.type === "insert")) return change;
  const present = dataIndexesOf(store, change.ops.flatMap((op) => (op.type === "insert" ? [op.rowId] : [])));
  const { data } = store.getState();
  const ops = change.ops.filter((op) => op.type !== "insert" || data[present.get(op.rowId) ?? -1] === undefined);
  if (ops.length === change.ops.length) return change;
  if (process.env.NODE_ENV !== "production") warnDevOnce("record() skipped an insert of a row that data already holds. record() writes the change itself, so the call is safe, but you do not need to apply it to your own array first.", "[data-grid-history]");
  return { ...change, ops };
}
