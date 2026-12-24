import { computeSearchMatches, computeViewIndex, incrementalViewIndex, fullViewOf, viewWindowOf, windowView, sameElements, viewSorts } from "./compute";
import { viewFiltersOf } from "./view-filters";
import type { createVerdictHold } from "./verdict-hold";
import type { SaveTracker } from "./save-tracker";
import { toSafeText } from "../cell-types/safe-text";
import { warnDev, type createWarnOnce } from "../is-dev";
import { isThenable } from "./async-gate";
import { reportRowActionSkipped } from "./row-action-skip";
import type { GateSlot, GateTracker } from "./gate-signal";
import { callIsolated, type SaveAck } from "./write-ack";
import { createFrameTimer, type FrameTimer } from "./frame-timer";
import { createEchoSequence, recordEmit, type EchoSequence } from "./echo-sequence";
import { searchAfterWrite, writtenRowsOf } from "./search-after-write";
import { followSortKeys } from "./sort-key-cache";
import { pendingRows, resetDeferredRows } from "./deferred-rows";
import { resolveCellRef, touchesViewInputs, type RowIndexCache } from "./row-index";
import { movesTreeCells, refreshedGroups, treeViewActive, viewInputSorts } from "./group-patch";
import { groupingOf } from "./group-view";
import type { CellRef, CompactSelectionLike, DataChange, DataGridApi, DataOp, GridBulkValidationError, GridEditCancelReason, GridEditEndEvent, ViewCellRef, ViewCoord } from "../types";
import { markChangedRows } from "./changed-rows";
import { clearStaleRows, followStaleRows, pruneStaleRows, staleStateAfterPrune } from "./server-stale";
import type { AnyColumnDef, CellPatch, DataGridStoreState, RowActionName, RowActionResult, RowActionSkipReason } from "./types";
import { viewReordersRows } from "./follow-active-row";
import type { CarryRowsInput } from "./view-follow";
declare const process: { env: { NODE_ENV?: string | undefined } };

/**
 * The data-write cluster's streaming bookkeeping: the mutable `let` state shared by the write
 * actions and by `_syncProps` (the echo check reads `lastEmittedData`, every view rebuild resets
 * the deferred rows). Passed around BY REFERENCE — a copy would silently break the echo
 * detection and the generation guard.
 */
export type DataWriteContext = {
  /**
   * Generation counter for a HELD async `updateCells` batch — the streaming surface's counterpart to
   * the per-hook `useBulkGeneration` the paste/fill/import surfaces use. Bumped by every path that
   * replaces rows or writes values outside the held batch, so a verdict that resolves against a grid
   * that has moved on is dropped instead of landing late on top of newer data.
   */
  streamGeneration: number;
  /**
   * Data indices whose values changed since `viewIndex` was last rebuilt, so `reconcileView` and the
   * next `"immediate"` batch can take the same incremental path instead of a full re-sort. `null`
   * means "no longer trackable" — the limit was passed, or a path that moves rows (insert/delete/
   * duplicate/a consumer `data` replacement) or writes values outside `updateCells` ran — and the
   * caller falls back to the full rebuild.
   */
  deferredRows: Set<number> | null;
  /** The animation-frame timer behind `reorder: "frame"`. */
  frame: FrameTimer;
  /** `rowId -> dataIndex` map for `updateCells`; every row-moving path invalidates it, a value patch rebases it. */
  rowIndexCache: RowIndexCache;
  /** The last array this store handed to `onDataChange`: its echo through `_syncProps` skips the view rebuild, 56 ms at 100k sorted rows. */
  lastEmittedData: readonly unknown[] | null;
  /** The order of the arrays sent to `onDataChange`, so a late echo is told apart from an array the app chose. */
  echoes: EchoSequence;
  /** Dev-warns at most once per grid that a {@link CellRef} failed to resolve (stale row or hidden column). */
  warnedStaleCellRef: boolean;
  /** Dev-warns at most once per grid that an id-first row action got a number, not a row id. */
  warnedViewIndexIds: boolean;
  /** Dev-warns at most once per grid that a write reached controlled `data` with no `onDataChange` or `onSave`. */
  warnedUnreceivedWrite: boolean;
  /** `onDataChange` calls waiting for the outermost write to return; see {@link writeThenEmit}. */
  pendingEmits: Emit[];
  /** How many {@link writeThenEmit} writes are running, nested through store subscribers. */
  writeDepth: number;
  /** The grid's imperative handle, handed to plugin `onDataChange` observers; set at store creation, before any write can run. */
  pluginApi: DataGridApi<unknown> | null;
  /** Tracks the promise `onSave` returned; set by {@link createDataWriteActions}. */
  trackWrite: ((change: DataChange<unknown>, result: PromiseLike<SaveAck>, controller: AbortController) => void) | null;
  /** Set while the grid is unmounted: a late ack neither reverts nor calls back. */
  disposed: boolean;
  /** The stale rows with the row object and data index of their latest push; `staleRowIds` in the state is its key set. */
  staleRows: Map<string, { row: unknown; index: number }>;
  /** Asks the mounted `useDataGridServerRows` to refetch the rows; `null` without one. `"urgent"` skips the hook's `reshapeDelayMs`, `"stale"` is a deferred push that marked a row. */
  reshape: ((trigger: "urgent" | "stale") => void) | null;
  /** Dev-warns at most once per grid that a stale-row reshape found no mounted `useDataGridServerRows`. */
  warnedReshape: boolean;
  /** Aborts every pending `resolveSaveConflict` call; set by {@link createDataWriteActions}, run when the grid unmounts. */
  abortConflicts: (() => void) | null;
  /** The grid's async-gate tracker: pending state and abort for the row operations' consumer hooks. */
  gates: GateTracker;
};

export function createDataWriteContext(rowIndexCache: RowIndexCache, gates: GateTracker): DataWriteContext {
  return { streamGeneration: 0, deferredRows: new Set(), frame: createFrameTimer(), rowIndexCache, lastEmittedData: null, echoes: createEchoSequence(), warnedStaleCellRef: false, warnedViewIndexIds: false, warnedUnreceivedWrite: false, pendingEmits: [], writeDepth: 0, pluginApi: null, trackWrite: null, disposed: false, staleRows: new Map(), reshape: null, warnedReshape: false, abortConflicts: null, gates };
}

/** {@link resolveCellRef} plus the once-per-grid dev-warn for a ref that no longer resolves. */
export function resolveRefOrWarn(ctx: DataWriteContext, s: DataGridStoreState, ref: CellRef): ViewCoord | null {
  const coord = resolveCellRef(s, ctx.rowIndexCache, ref);
  if (!coord && !ctx.warnedStaleCellRef) {
    ctx.warnedStaleCellRef = true;
    if (process.env.NODE_ENV !== "production") warnDev(`CellRef { rowId: ${toSafeText(ref.rowId)}, columnId: ${toSafeText(ref.columnId)} } does not resolve in the current view (row not in data, under a closed tree parent, filtered out, or on another page; or column hidden); the action is a no-op. In a tree, call reveal(rowId) first`);
  }
  return coord;
}

/** Dev-warns once per grid when an id-first row action got a number (the default `getRowId` returns strings): a call from before the `At` suffix. */
export function warnViewIndexIds(ctx: DataWriteContext, rowIds: readonly unknown[], action: string): void {
  if (ctx.warnedViewIndexIds) return;
  if (!rowIds.some((id) => typeof id === "number")) return;
  ctx.warnedViewIndexIds = true;
  if (process.env.NODE_ENV !== "production") warnDev(`${action} takes stable row ids, and a number here is not a row id. To address rows by view index, call ${action}At`);
}

/**
 * Runs `write` and queues its `onDataChange`. The queue flushes FIFO once the outermost write
 * returns, so a write that a store subscriber makes during `write` emits after it, in gesture order.
 * The consumer's `onDataChange` runs first, then `onSave` (never for a rollback, a stream, or an id swap), then each
 * resolved plugin observer. Each runs isolated: a throw goes to `reportCallbackError` and the rest still run,
 * and a throwing `onSave` refuses the change.
 */
export function writeThenEmit(ctx: DataWriteContext, s: DataGridStoreState, { next, change }: { next: readonly unknown[]; change: DataChange<unknown> }, write: () => void): void {
  recordEmit(ctx.echoes, next);
  followSortKeys(ctx, s.data, next, change.ops.length);
  followStaleRows(ctx, change.ops);
  markChangedRows(s.actions, change, next, (rowId) => next[ctx.rowIndexCache.resolve(next, s.getRowId).get(rowId) ?? -1]);
  if (s.dataControlled && !s.onDataChange && !s.onSave && change.source !== "rollback" && !ctx.warnedUnreceivedWrite) {
    ctx.warnedUnreceivedWrite = true;
    if (process.env.NODE_ENV !== "production") warnDev("data is controlled, and neither onDataChange nor onSave receives this edit, so the grid reverts it the next time it reads data. To keep edits, store the array that onDataChange passes, or pass the rows as defaultData so the grid owns them. For a grid that never edits, set readOnly.");
  }
  const onDataChange = s.onDataChange;
  const onSave = change.source === "rollback" || change.source === "stream" || change.source === "id-swap" ? undefined : s.onSave;
  const observers = s.plugins.observers;
  const pluginApi = ctx.pluginApi;
  ctx.pendingEmits.push(["onSave", () => {
    callIsolated("onDataChange threw:", () => onDataChange?.(next, change));
    if (onSave) {
      const controller = new AbortController();
      try {
        const result = onSave(change, { actions: s.actions, signal: controller.signal });
        if (isThenable(result)) ctx.trackWrite?.(change, result, controller);
      } catch (error) {
        ctx.trackWrite?.(change, Promise.reject(error), controller);
      }
    }
    if (observers.length > 0 && pluginApi) {
      const observerCtx = { api: pluginApi };
      for (const observer of observers) callIsolated("a plugin onDataChange observer threw; the change was applied and the remaining observers still run", () => observer(next, change, observerCtx));
    }
  }]);
  ctx.writeDepth += 1;
  try {
    write();
  } finally {
    ctx.writeDepth -= 1;
    if (ctx.writeDepth === 0) flushEmits(ctx);
  }
}

/** Runs a store listener's consumer callback; a throw goes to `reportError`, since a throw inside a store listener skips the store's other listeners. */
export function emitFromListener(label: string, emit: () => unknown): void {
  callIsolated(`${label} threw:`, emit);
}

/** Most patches (and, for a delete, row ids) that one `"stream"` call takes. Patches past it skip with reason `"limit"`; delete ids past it drop with a dev warning. */
export const MAX_STREAM_PATCHES = 100_000;

/** Rejected rows up to this count resolve their view row with one `indexOf` each instead of one full pass. */
export const STREAM_REJECTION_SCAN_LIMIT = 16;

/** A consumer callback call and the callback name its throw is reported under. */
export type Emit = [label: string, emit: () => unknown];

/** Queues `emits` behind the pending emits; runs the queue at once when no store write is in progress. */
export function emitAfterWrites(ctx: DataWriteContext, ...emits: Emit[]): void {
  ctx.pendingEmits.push(...emits);
  if (ctx.writeDepth === 0) flushEmits(ctx);
}

/** How an edit session ended, without the cell address. */
export type GridEditEnd = { result: "commit" } | { result: "cancel"; reason: GridEditCancelReason; draft?: unknown };

/** The `onEditEnd` event that ends `editing` with `end`. */
export const editEndOf = (editing: NonNullable<DataGridStoreState["editing"]>, end: GridEditEnd): GridEditEndEvent => ({ rowId: editing.rowId, columnId: editing.columnId, viewRowIndex: editing.coord.row, viewColumnIndex: editing.coord.col, ...end });

/** The cell of `editing`: the event of `onEditStart`, and of `onEditRejected`, whose session stays open. */
export const editCellOf = (editing: NonNullable<DataGridStoreState["editing"]>): ViewCellRef => ({ rowId: editing.rowId, columnId: editing.columnId, viewRowIndex: editing.coord.row, viewColumnIndex: editing.coord.col });

/** Delivers every queued emit even when one throws; a throw goes to `reportCallbackError`. */
function flushEmits(ctx: DataWriteContext): void {
  for (let next = ctx.pendingEmits.shift(); next; next = ctx.pendingEmits.shift()) callIsolated(`${next[0]} threw:`, next[1]);
}

/**
 * The next `viewIndex` for a reorder: incremental when `pending` is known and provably equivalent
 * to the rebuild, the full rebuild otherwise. Returns the PREVIOUS array identity when no row
 * moved, so a tick that changes no position re-renders nothing downstream of `viewIndex`.
 */
export function resolveViewIndex(s: DataGridStoreState, data: readonly unknown[], pending: readonly number[] | null): number[] {
  const prevFull = fullViewOf(s.viewIndex);
  const incremental = pending && s.groupLayout === null && !treeViewActive(s)
    ? incrementalViewIndex(data, s.columns, viewSorts(s.sortMode, s.sortState), viewFiltersOf(s), prevFull, pending, s.cellTypes, s.sortLocale, s.dataWrite)
    : null;
  if (incremental) return windowView(sameElements(incremental, prevFull) ? prevFull : incremental, viewWindowOf(s), s.viewIndex);
  return viewIndexOf(s, data);
}

/** The view of `data` under the sorts, filters, page, and grouping of `s`. */
export function viewIndexOf(s: DataGridStoreState, data = s.data): number[] {
  followSortKeys(s.dataWrite, s.data, data, 0);
  return computeViewIndex(data, s.columns, viewSorts(s.sortMode, s.sortState), viewFiltersOf(s), s.viewIndex, s.cellTypes, viewWindowOf(s), s.sortLocale, groupingOf(s), s.dataWrite);
}

/**
 * The view bookkeeping every direct write path (edit/paste/fill/delete) owes after committing
 * `nextData`, mirroring what `updateCells` does for a `"defer"` batch: `viewIndex` deliberately
 * stays put (no auto-resort), but `viewStale` has to flip so the re-sort affordance and
 * `reconcileView()` can recover, and `searchMatches` has no deferred contract at all so it is
 * recomputed in place. Both halves no-op unless a search or a view-feeding column is involved.
 */
export function reconcileAfterWrite(s: DataGridStoreState, nextData: readonly unknown[], ops: readonly DataOp<unknown>[]): Partial<DataGridStoreState> {
  const written = writtenCells(ops);
  const touches = touchesViewInputs(s.columns, written, viewInputSorts(s), viewFiltersOf(s)) || movesTreeCells(s, nextData, written);
  const viewStale = s.viewStale || touches;
  // A pivot rebuild follows a write that moves a row between groups or keys; refreshing first would paint a frame that matches neither state.
  const groups = touches && s.groupLayout?.pivot ? {} : refreshedGroups(s, nextData, null, written);
  if (s.searchText.trim() === "") return viewStale === s.viewStale ? groups : { ...groups, viewStale };
  return {
    ...groups,
    ...(viewStale === s.viewStale ? {} : { viewStale }),
    ...searchAfterWrite(s, nextData, writtenRowsOf(s, nextData, ops)),
  };
}

const writtenCells = (ops: readonly DataOp<unknown>[]): CellPatch[] =>
  ops.flatMap((op) => (op.type === "update" && op.cells ? op.cells.map((cell) => ({ rowId: op.rowId, columnId: cell.columnId, value: cell.value })) : []));

/** Whether `ops` move a row between the groups or keys of a client pivot, which then rebuilds at the next frame. */
export function movesPivotRows(s: DataGridStoreState, ops: readonly DataOp<unknown>[]): boolean {
  return s.groupLayout?.pivot !== undefined && touchesViewInputs(s.columns, writtenCells(ops), viewInputSorts(s), viewFiltersOf(s));
}

/**
 * The view bookkeeping a row write owes (`insertRowsAt`/`deleteRows`/`duplicateRows` and `commitChange`):
 * the view index is rebuilt over `nextData`, `searchMatches` is recomputed against it, and `viewStale`
 * stays `true` only while pushed stale rows remain, mirroring `setColumnHidden`. The caller owns
 * `activeCell` (it follows or clears the cursor itself).
 */
export function rebuildRowOpView(s: DataGridStoreState, nextData: readonly unknown[]): Partial<DataGridStoreState> & Pick<DataGridStoreState, "viewIndex"> {
  const viewIndex = viewIndexOf(s, nextData);
  const staleRowIds = s.dataWrite.staleRows.size > 0 ? staleStateAfterPrune(s.dataWrite, s.staleRowIds, pruneStaleRows(s.dataWrite, nextData, s.getRowId)) : s.staleRowIds;
  return {
    viewIndex,
    viewStale: staleRowIds.size > 0,
    ...(staleRowIds === s.staleRowIds ? {} : { staleRowIds }),
    ...computeSearchMatches(s, { data: nextData, viewIndex }),
  };
}

/** The rows `ops` inserts or updates, as the `update` entries that `validateRow` runs for. */
export function rowsToValidate(ops: readonly DataOp<unknown>[]): DataOp<unknown>[] {
  const rows: DataOp<unknown>[] = [];
  for (const op of ops) {
    if (op.type === "update") rows.push(op);
    else if (op.type === "insert") rows.push({ type: "update", rowId: op.rowId, row: op.row, prev: op.row });
  }
  return rows;
}

/** A `"stream"` change carries a server push, which `updateCells` validates with its own rules; every other `commitChange` source goes through `validateRow`. */
export const UNVALIDATED_SOURCE: DataChange<unknown>["source"] = "stream";

export type SetState = (partial: Partial<DataGridStoreState>) => void;
export type GetState = () => DataGridStoreState;

/** The closures the cluster reads from the store factory: row-validation bookkeeping and the open-edit remap. */
export type DataWriteDeps = {
  ctx: DataWriteContext;
  applyRowValidation: (
    s: DataGridStoreState,
    cellErrors: ReadonlyMap<string, string>,
    nextData: readonly unknown[],
    ops: readonly DataOp<unknown>[],
  ) => ReadonlyMap<string, string>;
  pruneRowValidationKeys: (data: readonly unknown[], getRowId: (row: unknown, index: number) => string) => void;
  /** The cursor, the open edit, and the row channel carried into a rebuilt view. */
  followView: (
    s: DataGridStoreState,
    viewIndex: readonly number[],
    visibleColumns: readonly AnyColumnDef[],
    data?: readonly unknown[],
    getRowId?: (row: unknown, index: number) => string,
    sameRecords?: boolean,
  ) => Partial<DataGridStoreState>;
  /** The row channel and the hidden checked rows carried into a rebuilt view; `visibleOnly` yields the channel when hidden checks are off. */
  carryRows: (s: DataGridStoreState, next: CarryRowsInput) => { rows: CompactSelectionLike; hiddenCheckedRowIds: ReadonlySet<string>; allMatching: boolean };
  /** Re-anchors an open edit to the new view position of its rowId/columnId (or cancels it when the row left the view); `data` must be the array `viewIndex` indexes. */
  remapEditing: (
    s: DataGridStoreState,
    viewIndex: readonly number[],
    visibleColumns: readonly AnyColumnDef[],
    data?: readonly unknown[],
    getRowId?: (row: unknown, index: number) => string,
  ) => Partial<DataGridStoreState>;
  /** Runs `write`, which ends `session`, without the `cancel` report: the caller reports its own `onEditEnd` result. */
  endEditSession: (session: NonNullable<DataGridStoreState["editing"]>, write: () => void) => void;
  /** Moves the store's row-id keyed bookkeeping (row validation keys, in-flight verdicts, flash timers) from `oldId` to `newId`. */
  renameRowKeys: (oldId: string, newId: string) => void;
  /** Arms the flash of `cells` and returns the next `flashingCells` for the write's own `set`, or `null` for no cells. */
  nextFlashingCells: (cells: readonly CellRef[]) => ReadonlySet<string> | null;
};

/** The per-store state the write actions share: the store access, the factory's closures, and the gate slots of the held writes. */
export type WriteEnv = DataWriteDeps & {
  set: SetState;
  get: GetState;
  /** Dev-warns each key once per grid; one instance, so a key shared by two actions warns once. */
  warnGateOnce: ReturnType<typeof createWarnOnce>;
  saveTracker: SaveTracker;
  verdicts: ReturnType<typeof createVerdictHold>;
  /** The pending async clear of `deleteSelection` and cut, superseded by the next one. */
  heldClear: HeldBulk;
  /** The pending `createRow` run, superseded by the next insert. */
  createSlot: GateSlot;
  deleteSlot: GateSlot;
  duplicateSlot: GateSlot;
  /** Reports the cells a caller's validator refused through `onValidationError`, queued behind the write's `onDataChange`. */
  emitBulkRejections: (source: DataChange<unknown>["source"], rejected: readonly GridBulkValidationError[]) => void;
};

/** A gate slot with the generation of its latest held batch. */
export type HeldBulk = GateSlot & { generation: number };

export const OK: RowActionResult = { ok: true };

export const skippedBy = (env: WriteEnv, action: RowActionName, reason: RowActionSkipReason): RowActionResult => reportRowActionSkipped(env.get(), action, reason);

export const serverOwnsGroups = (s: DataGridStoreState): boolean => s.groupMode === "server" && (s.groupLayout !== null || s.serverGroupLayout?.tree !== undefined);

export function touchesUnloadedRow(env: WriteEnv, s: DataGridStoreState, dataRowIndexes: readonly number[], operation: string): boolean {
  if (!dataRowIndexes.some((i) => s.data[i] === undefined && i >= 0 && i < s.data.length)) return false;
  if (process.env.NODE_ENV !== "production") env.warnGateOnce("unloaded rows", `${operation} is a no-op while its target rows are still unloaded (scroll mode): load the range first, or delete known ids with deleteRows`);
  return true;
}

/** Re-places the rows that deferred or frame batches touched, then clears `viewStale`. */
export function reconcileNow({ get, set, ctx, followView }: WriteEnv, settleStale: boolean): void {
  const s = get();
  let stale: Pick<DataGridStoreState, "staleRowIds"> = s;
  if (settleStale && s.staleRowIds.size > 0) {
    if (ctx.reshape) ctx.reshape("urgent");
    else stale = clearStaleRows(ctx);
  }
  if (!viewReordersRows(s)) {
    resetDeferredRows(ctx);
    set({ viewStale: stale.staleRowIds.size > 0, staleRowIds: stale.staleRowIds });
    return;
  }
  // Same incremental path an `"immediate"` batch takes, over whatever the deferred batches touched.
  const viewIndex = resolveViewIndex(s, s.data, pendingRows(ctx, []));
  resetDeferredRows(ctx);
  set({
    viewIndex,
    staleRowIds: stale.staleRowIds,
    viewStale: stale.staleRowIds.size > 0,
    ...followView(s, viewIndex, s.visibleColumns),
    ...computeSearchMatches(s, { viewIndex }),
  });
}
