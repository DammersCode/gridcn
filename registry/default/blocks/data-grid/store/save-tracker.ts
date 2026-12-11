import { nextAnnouncement } from "./announcements";
import { isThenable } from "./async-gate";
import { buildRollback, type OrphanReverts } from "../interaction/rollback";
import { createWarnOnce, warnDev } from "../is-dev";
import type { DataWriteContext } from "./data-write-core";
import { emitGridError } from "./grid-error";
import { callIsolated, EMPTY_SAVE_STATUS, MAX_CONFLICT_ROUNDS, readRejections, refusedOps, reportCallbackError, reportCallbackErrorOnce, SaveTimeoutError, type RowSaveStatus, type SaveAck, type SaveRejection, type SaveResolution } from "./write-ack";
import type { DataChange, DataOp } from "../types";
import type { DataGridStoreState } from "./types";
import { at, fieldOf } from "../lib/typed";
// file-local declaration, so the literal below typechecks in consumers without @types/node
declare const process: { env: { NODE_ENV?: string | undefined } };

type SetState = (partial: Partial<DataGridStoreState>) => void;
type GetState = () => DataGridStoreState;

/** The acknowledged-save bookkeeping of one grid: pending and failed rows, refusal chains, conflict resolution, and the save status it publishes. */
export type SaveTracker = {
  /** Moves everything keyed by `oldId` to `newId`. */
  renameRow(oldId: string, newId: string): void;
  /** Drops the `failed` marks and publishes the status. */
  clearFailed(): void;
  publishSaveStatus(): void;
};

const MAX_FAILED_ROWS = 10_000;
const MAX_CHAINED_ROWS = 10_000;

/** An acknowledged write in flight; `alias` maps the row ids it was tracked under to the ids a swap gave them since. */
type LiveWrite = { rowIds: Set<string>; alias: Map<string, string>; origin: Map<string, string> };

type TrackerEnv = {
  set: SetState;
  get: GetState;
  ctx: DataWriteContext;
  warnGateOnce: ReturnType<typeof createWarnOnce>;
  pendingByRow: Map<string, number>;
  latestWriteOfRow: Map<string, number>;
  failedRows: Set<string>;
  // Row id -> column id -> the saved writes of the cell in write order; a refusal reverts a cell only when no newer write holds it.
  cellWrites: Map<string, Map<string, CellWrite[]>>;
  liveWrites: Set<LiveWrite>;
  resolvingRows: Map<string, number>;
  // Row id -> refused "merge" changes in a row; a write of the user or an accepted save starts again.
  conflictRounds: Map<string, number>;
  conflictAborts: Map<string, AbortController>;
  // Reverts of refused updates and inserts whose row a pending delete removed; the delete's own revert applies them.
  orphanReverts: OrphanReverts;
  saveAborts: Set<AbortController>;
  writeSeq: number;
  pendingSaves: number;
  warnedCurrentRowId: boolean;
};

/** One saved write of a cell; an accepted write stays until every older write of the cell settles. */
type CellWrite = { seq: number; value: unknown; prev: unknown; accepted: boolean };

/** One acknowledged write: its change, the row ids it was tracked under, and its sequence number. */
type WriteRun = { env: TrackerEnv; change: DataChange<unknown>; rowIds: string[]; write: LiveWrite; seq: number };

type Rejections = ReturnType<typeof readRejections>;

type RefusalView = { rejected: Rejections; aliased: DataChange<unknown>; deleteOps: Map<string, { index: number }>; refusedRows: Set<string> };

type AskedEntry = { controller: AbortController; answer?: SaveResolution<unknown> | undefined };

type ConflictAsk = { asked: Map<string, AskedEntry>; waiting: PromiseLike<void>[]; capped: Set<string> };

type Refusal = { rejectedAtSettle: Rejections; ask: ConflictAsk; error: unknown; failed: boolean };

type Resolver = NonNullable<DataGridStoreState["resolveSaveConflict"]>;

type ConflictQuestion = { origin: string; rowId: string; mine: unknown; theirs: unknown; change: DataChange<unknown>; message: string | undefined; attempt: number };

const liveId = (run: WriteRun, rowId: string): string => run.write.alias.get(rowId) ?? rowId;

function decrementCount(counts: Map<string, number>, key: string): void {
  const left = (counts.get(key) ?? 1) - 1;
  if (left > 0) counts.set(key, left);
  else counts.delete(key);
}

function trackCells(env: TrackerEnv, change: DataChange<unknown>, seq: number): void {
  if (env.cellWrites.size > MAX_CHAINED_ROWS) env.cellWrites.clear();
  for (const op of change.ops) {
    if (op.type !== "update" || !op.cells) continue;
    let byColumn = env.cellWrites.get(op.rowId);
    if (!byColumn) env.cellWrites.set(op.rowId, (byColumn = new Map<string, CellWrite[]>()));
    for (const cell of op.cells) {
      const writes = byColumn.get(cell.columnId);
      const write = { seq, value: cell.value, prev: cell.prev, accepted: false };
      if (writes) writes.push(write);
      else byColumn.set(cell.columnId, [write]);
    }
  }
}

/** Drops each refused cell that a newer write holds, and reverts the others to the value before their write; a value compare cannot tell a newer write of the same value. */
function retargetRefusedCells(run: WriteRun, ops: DataOp<unknown>[]): DataOp<unknown>[] {
  return ops.flatMap((op) => {
    if (op.type !== "update" || !op.cells) return [op];
    const byColumn = run.env.cellWrites.get(op.rowId);
    const cells = op.cells.flatMap((cell) => {
      const writes = byColumn?.get(cell.columnId) ?? [];
      const index = writes.findIndex((write) => write.seq === run.seq);
      if (index < 0) return [cell];
      return index < writes.length - 1 ? [] : [{ ...cell, prev: at(writes, index).prev }];
    });
    return cells.length > 0 ? [{ ...op, cells }] : [];
  });
}

/** Ends the cell writes of `run`: a refused write leaves its cell and hands its `prev` on, an accepted one stays until the cell is idle. */
function settleCells(run: WriteRun, change: DataChange<unknown>, refused: ReadonlySet<string>): void {
  const { env, seq } = run;
  for (const op of change.ops) {
    if (op.type !== "update" || !op.cells) continue;
    const byColumn = env.cellWrites.get(op.rowId);
    if (!byColumn) continue;
    for (const { columnId } of op.cells) {
      const writes = byColumn.get(columnId) ?? [];
      const index = writes.findIndex((write) => write.seq === seq);
      if (index < 0) continue;
      const write = at(writes, index);
      if (refused.has(cellKey(op.rowId, columnId))) {
        writes.splice(index, 1);
        const next = writes[index];
        // the next write inherits the base only when it replaced this value, not a push in between
        if (next && Object.is(next.prev, write.value)) next.prev = write.prev;
      } else write.accepted = true;
      if (writes.every((w) => w.accepted)) byColumn.delete(columnId);
    }
    if (byColumn.size === 0) env.cellWrites.delete(op.rowId);
  }
}

const cellKey = (rowId: string, columnId: string) => `${rowId}\n${columnId}`;
const cellKeysOf = (ops: readonly DataOp<unknown>[]) => new Set(ops.flatMap((op) => (op.type === "update" ? (op.cells ?? []).map((cell) => cellKey(op.rowId, cell.columnId)) : [])));

/** The `current` row of a rejection when it can replace its row: its id matches, the change holds no insert of it, and no newer write is pending. */
function usableCurrentRow(env: TrackerEnv, s: DataGridStoreState, entry: SaveRejection, index: number): boolean {
  let currentId: string;
  try {
    currentId = s.getRowId(entry.current, index);
  } catch (error) {
    reportCallbackErrorOnce(env.warnGateOnce, "current getRowId", "getRowId threw for SaveRejection.current, so the change was reverted in place:", error);
    return false;
  }
  if (currentId === entry.rowId) return true;
  if (!env.warnedCurrentRowId) {
    env.warnedCurrentRowId = true;
    if (process.env.NODE_ENV !== "production") warnDev(`SaveRejection.current for row "${entry.rowId}" has another id, so it was ignored and the change was reverted in place`);
  }
  return false;
}

function usableCurrentRows(env: TrackerEnv, s: DataGridStoreState, seq: number, refusal: Pick<RefusalView, "aliased" | "deleteOps"> & { rejected: readonly SaveRejection[] }): Map<string, unknown> {
  const usable = new Map<string, unknown>();
  const inserted = new Set(refusal.aliased.ops.flatMap((op) => (op.type === "insert" ? [op.rowId] : [])));
  for (const entry of refusal.rejected) {
    const { rowId, current } = entry;
    // A newer write to the row, pending or already accepted, makes the server's row older than the grid's.
    if (current === undefined || inserted.has(rowId) || env.pendingByRow.has(rowId) || env.latestWriteOfRow.get(rowId) !== seq) continue;
    if (usableCurrentRow(env, s, entry, refusal.deleteOps.get(rowId)?.index ?? 0)) usable.set(rowId, current);
  }
  return usable;
}

/** One `change.ops` entry per `current` row: replace the row in the data, or re-insert a deleted row as the server holds it. */
function currentRowOps(env: TrackerEnv, s: DataGridStoreState, currentRows: ReadonlyMap<string, unknown>, deleteOps: ReadonlyMap<string, { index: number }>): DataOp<unknown>[] {
  if (currentRows.size === 0) return [];
  const dataIndexById = env.ctx.rowIndexCache.resolve(s.data, s.getRowId);
  const ops: DataOp<unknown>[] = [];
  for (const [rowId, current] of currentRows) {
    const index = dataIndexById.get(rowId);
    if (index !== undefined) {
      ops.push({ type: "update", rowId, row: current, prev: s.data[index] });
      continue;
    }
    const deleted = deleteOps.get(rowId);
    if (deleted) ops.push({ type: "insert", rowId, row: current, index: deleted.index });
  }
  return ops;
}

/** The row a merge answer keeps, or `undefined` when the server's row is taken. */
function mergeTargetOf(env: TrackerEnv, s: DataGridStoreState, merge: { rowId: string; index: number; answer: Exclude<SaveResolution<unknown>, "theirs" | void> }): { row: unknown } | undefined {
  const { rowId, index, answer } = merge;
  if (answer === "mine") return { row: s.data[index] };
  const merged = answer.row;
  let mergedId: string | undefined;
  try {
    mergedId = merged === undefined || merged === null ? undefined : s.getRowId(merged, index);
  } catch (error) {
    reportCallbackErrorOnce(env.warnGateOnce, "merged getRowId", "getRowId threw for the row of resolveSaveConflict, so the server's row is taken:", error);
    return undefined;
  }
  if (mergedId === rowId) return { row: merged };
  if (process.env.NODE_ENV !== "production") env.warnGateOnce("merged row id", `resolveSaveConflict returned a row that does not have the id "${rowId}", so the server's row is taken`);
  return undefined;
}

/** The `"merge"` updates for rows whose resolver kept the user's intent (`"mine"` or a merged row) on top of the server's row. */
function mergeOpsOf(env: TrackerEnv, s: DataGridStoreState, currentRows: ReadonlyMap<string, unknown>, answers: ReadonlyMap<string, SaveResolution<unknown>>): DataOp<unknown>[] {
  const ops: DataOp<unknown>[] = [];
  if (answers.size === 0 || currentRows.size === 0) return ops;
  const dataIndexById = env.ctx.rowIndexCache.resolve(s.data, s.getRowId);
  for (const [rowId, theirs] of currentRows) {
    const answer = answers.get(rowId);
    if (answer === undefined || answer === "theirs") continue;
    const index = dataIndexById.get(rowId);
    if (index === undefined) continue;
    const target = mergeTargetOf(env, s, { rowId, index, answer });
    if (target) ops.push({ type: "update", rowId, row: target.row, prev: theirs });
  }
  return ops;
}

function retargetLiveWrites(env: TrackerEnv, oldId: string, newId: string): void {
  for (const write of env.liveWrites) {
    const origin = write.origin.get(oldId) ?? (write.rowIds.has(oldId) && !write.alias.has(oldId) ? oldId : undefined);
    if (origin === undefined) continue;
    write.alias.set(origin, newId);
    write.origin.delete(oldId);
    write.origin.set(newId, origin);
  }
}

function publishSaveStatus(env: TrackerEnv): void {
  const status = new Map<string, RowSaveStatus>();
  for (const rowId of env.failedRows) status.set(rowId, "failed");
  for (const rowId of env.pendingByRow.keys()) status.set(rowId, "saving");
  for (const rowId of env.resolvingRows.keys()) status.set(rowId, "saving");
  for (const rowId of env.latestWriteOfRow.keys()) if (!status.has(rowId)) env.latestWriteOfRow.delete(rowId);
  env.set({ saveStatus: status.size === 0 ? EMPTY_SAVE_STATUS : status, pendingSaveCount: env.pendingSaves });
}

function refusedCellsOf(change: DataChange<unknown>, entry: SaveRejection): { rowId: string; columnId: string }[] {
  const cells: { rowId: string; columnId: string }[] = [];
  for (const op of refusedOps(change, [entry])) if (op.type === "update") for (const cell of op.cells ?? []) cells.push({ rowId: op.rowId, columnId: cell.columnId });
  return cells;
}

/** Marks the cells of `keep` entries: the entry's column, or every refused cell of its row. */
function markKeptCells(s: DataGridStoreState, change: DataChange<unknown>, kept: readonly SaveRejection[]): void {
  if (kept.length === 0) return;
  const entries: { rowId: string; columnId: string; message: string }[] = [];
  const fallback = s.labels.grid.saveRejected(1);
  for (const entry of kept) {
    const message = entry.message ?? fallback;
    if (entry.columnId !== undefined) {
      entries.push({ rowId: entry.rowId, columnId: entry.columnId, message });
      continue;
    }
    for (const cell of refusedCellsOf(change, entry)) entries.push({ ...cell, message });
  }
  if (entries.length > 0) s.actions.setCellErrors(entries);
}

function normalizeResolution(answer: unknown): SaveResolution<unknown> {
  if (answer === "mine") return "mine";
  const row = typeof answer === "object" && answer !== null ? fieldOf(answer, "row") : undefined;
  if (row != null) return { row };
  return "theirs";
}

function refusalView(run: WriteRun, rejectedAtSettle: Rejections): RefusalView {
  const { write, change } = run;
  const retarget = write.alias.size > 0;
  const rejected = retarget ? rejectedAtSettle.map((entry) => ({ ...entry, rowId: liveId(run, entry.rowId) })) : rejectedAtSettle;
  const aliased = retarget ? { ...change, ops: change.ops.map((op) => (write.alias.has(op.rowId) ? { ...op, rowId: liveId(run, op.rowId) } : op)) } : change;
  const deleteOps = new Map(aliased.ops.flatMap((op) => (op.type === "delete" ? [[op.rowId, op] as const] : [])));
  return { rejected, aliased, deleteOps, refusedRows: new Set(rejected.map((entry) => entry.rowId)) };
}

function askResolver(run: WriteRun, ask: ConflictAsk, resolver: Resolver, question: ConflictQuestion): void {
  const { origin, rowId, mine, theirs, change, message, attempt } = question;
  const controller = new AbortController();
  run.env.conflictAborts.set(rowId, controller);
  const entry: AskedEntry = { controller };
  ask.asked.set(origin, entry);
  let answer: SaveResolution<unknown> | PromiseLike<SaveResolution<unknown>>;
  try {
    answer = resolver({ rowId, mine, theirs, change, ...(message === undefined ? {} : { message }), signal: controller.signal, attempt });
  } catch (callbackError) {
    reportCallbackError("resolveSaveConflict threw, so the server's row is taken:", callbackError);
    return;
  }
  if (!isThenable<SaveResolution<unknown>>(answer)) {
    entry.answer = normalizeResolution(answer);
    return;
  }
  const aborted = new Promise<void>((resolve) => {
    if (controller.signal.aborted) resolve();
    else controller.signal.addEventListener("abort", () => resolve(), { once: true });
  });
  ask.waiting.push(
    Promise.race([
      aborted,
      Promise.resolve(answer).then(
        (resolved) => void (entry.answer = normalizeResolution(resolved)),
        (callbackError: unknown) => void reportCallbackError("resolveSaveConflict rejected, so the server's row is taken:", callbackError),
      ),
    ]),
  );
}

/** Asks `resolveSaveConflict` about every refused row with a usable server row; a row past the round cap is only reverted. */
function askConflicts(run: WriteRun, start: RefusalView, originOf: ReadonlyMap<string, string>): ConflictAsk {
  const { env, change } = run;
  const ask: ConflictAsk = { asked: new Map(), waiting: [], capped: new Set() };
  const first = env.get();
  const resolver = first.readOnly ? undefined : first.resolveSaveConflict;
  if (!resolver) return ask;
  const dataIndexById = env.ctx.rowIndexCache.resolve(first.data, first.getRowId);
  const messageById = new Map<string, string>();
  for (const entry of start.rejected) if (entry.message !== undefined && !messageById.has(entry.rowId)) messageById.set(entry.rowId, entry.message);
  for (const [rowId, theirs] of usableCurrentRows(env, first, run.seq, start)) {
    const index = dataIndexById.get(rowId);
    if (index === undefined) continue;
    const rounds = change.source === "merge" ? (env.conflictRounds.get(rowId) ?? 0) + 1 : 0;
    env.conflictRounds.set(rowId, rounds);
    const origin = originOf.get(rowId) ?? rowId;
    if (rounds >= MAX_CONFLICT_ROUNDS) {
      env.conflictRounds.delete(rowId);
      ask.capped.add(origin);
      continue;
    }
    askResolver(run, ask, resolver, { origin, rowId, mine: first.data[index], theirs, change: start.aliased, message: messageById.get(rowId), attempt: rounds + 1 });
  }
  return ask;
}

/** The resolver answers still in force; an aborted question drops its row's server row, so the row reverts in place. */
function answersOf(run: WriteRun, ask: ConflictAsk, currentRows: Map<string, unknown>): Map<string, SaveResolution<unknown>> {
  const answers = new Map<string, SaveResolution<unknown>>();
  for (const [origin, entry] of ask.asked) {
    const id = liveId(run, origin);
    if (entry.controller.signal.aborted) currentRows.delete(id);
    else if (entry.answer !== undefined) answers.set(id, entry.answer);
  }
  return answers;
}

/** Commits the revert of the refused operations and the merges the resolver asked for; reports whether a revert ran and which rows merge. */
function revertRefused(run: WriteRun, s: DataGridStoreState, plan: { view: RefusalView; reverting: Rejections; ask: ConflictAsk }): { reverted: boolean; merged: Set<string> } {
  const { env, change } = run;
  const { view, reverting, ask } = plan;
  const outcome = { reverted: false, merged: new Set<string>() };
  try {
    if (env.conflictRounds.size > MAX_CHAINED_ROWS) env.conflictRounds.clear();
    const currentRows = usableCurrentRows(env, s, run.seq, { aliased: view.aliased, deleteOps: view.deleteOps, rejected: reverting });
    for (const origin of ask.capped) currentRows.delete(liveId(run, origin));
    const mergeOps = mergeOpsOf(env, s, currentRows, answersOf(run, ask, currentRows));
    for (const op of mergeOps) outcome.merged.add(op.rowId);
    // A row with a usable `current` gets its content from it; only a move of it reverts in place.
    const plainOps = refusedOps(view.aliased, reverting).filter((op) => !(currentRows.has(op.rowId) && (op.type === "update" || op.type === "delete")));
    const revert = buildRollback({ ops: retargetRefusedCells(run, plainOps), source: "rollback" }, s, env.orphanReverts);
    const ops = [...revert.ops, ...currentRowOps(env, s, currentRows, view.deleteOps)];
    const serverRowIds = [...currentRows.keys()];
    outcome.reverted = ops.length > 0;
    try {
      if (ops.length > 0) s.actions.commitChange({ ...revert, ops, reverts: change, ...(serverRowIds.length > 0 ? { serverRowIds } : {}) });
    } catch (error) {
      reportCallbackError("the revert of a refused save threw in a callback:", error);
    }
    try {
      if (mergeOps.length > 0) s.actions.commitChange({ source: "merge", ops: mergeOps, reverts: change, serverRowIds: mergeOps.map((op) => op.rowId) });
    } catch (error) {
      reportCallbackError("the merge of a save conflict threw in a callback:", error);
    }
  } catch (error) {
    reportCallbackError("the revert of a refused save failed:", error);
  }
  return outcome;
}

/** Ends the conflict questions and refusal chains of the write and marks its latest refused rows `failed`. */
function closeRefusal(run: WriteRun, view: RefusalView, ask: ConflictAsk): void {
  const { env, seq } = run;
  for (const [origin, entry] of ask.asked) if (env.conflictAborts.get(liveId(run, origin)) === entry.controller) env.conflictAborts.delete(liveId(run, origin));
  for (const { rowId } of view.rejected) {
    if (env.latestWriteOfRow.get(rowId) !== seq) continue;
    const oldest = env.failedRows.values().next();
    if (env.failedRows.size >= MAX_FAILED_ROWS && !oldest.done) env.failedRows.delete(oldest.value);
    env.failedRows.add(rowId);
  }
}

type RefusalReport = { view: RefusalView; liveIds: Set<string>; merged: Set<string>; reverted: boolean; capped: Set<string>; error: unknown; failed: boolean };

function reportRefusal(run: WriteRun, report: RefusalReport): void {
  const { env, change } = run;
  const { view, liveIds, merged, reverted, error, failed } = report;
  const onSaveRejected = env.get().onSaveRejected;
  const limited = [...report.capped].map((origin) => liveId(run, origin));
  if (onSaveRejected) {
    callIsolated("onSaveRejected threw:", () => onSaveRejected({ change, rejected: view.rejected, error: failed ? error : null, reverted, ...(limited.length > 0 ? { conflictLimitRowIds: limited } : {}) }));
    return;
  }
  if (limited.length > 0) {
    emitGridError({ getState: env.get }, { code: "save-conflict-limit", message: env.get().labels.grid.saveRejected(limited.length), rowIds: limited, error: null }, () => {
      if (process.env.NODE_ENV !== "production") env.warnGateOnce("conflict limit", "the server refused the merged row 3 times, so resolveSaveConflict is not asked again and the row reverts");
    });
  }
  // A row that a merge saves again has no outcome yet.
  const ended = [...view.refusedRows].filter((rowId) => liveIds.has(rowId) && !merged.has(rowId) && !limited.includes(rowId));
  if (ended.length === 0) return;
  const timedOut = error instanceof SaveTimeoutError;
  const input = { code: timedOut ? "save-timeout" : "save-refused", message: env.get().labels.grid.saveRejected(ended.length), rowIds: ended, error: failed ? error : null };
  // a throw or a rejection of onSave is a fault of the app, so it outlives production builds
  emitGridError({ getState: env.get }, input, failed && !timedOut ? () => reportCallbackError("onSave failed, so the change reverts:", error) : undefined);
}

function finishRefusal(run: WriteRun, refusal: Refusal): void {
  const { env } = run;
  const view = refusalView(run, refusal.rejectedAtSettle);
  const s = env.get();
  const kept = view.rejected.filter((entry) => entry.keep === true);
  const reverting = kept.length === 0 ? view.rejected : view.rejected.filter((entry) => entry.keep !== true);
  markKeptCells(s, view.aliased, kept);
  const { reverted, merged } = revertRefused(run, s, { view, reverting, ask: refusal.ask });
  settleCells(run, view.aliased, cellKeysOf(refusedOps(view.aliased, reverting)));
  closeRefusal(run, view, refusal.ask);
  const liveIds = new Set(run.rowIds.map((rowId) => liveId(run, rowId)));
  const refusedInChange = [...view.refusedRows].filter((rowId) => liveIds.has(rowId)).length;
  env.set({ liveAnnouncement: nextAnnouncement(env.get().liveAnnouncement, "saveRejected", refusedInChange) });
  env.liveWrites.delete(run.write);
  dropSettledOrphans(env, liveIds);
  publishSaveStatus(env);
  reportRefusal(run, { view, liveIds, merged, reverted, capped: refusal.ask.capped, error: refusal.error, failed: refusal.failed });
}

/** Holds the refused rows as `saving` until every asynchronous resolver answer is in, then finishes the refusal. */
function awaitConflictAnswers(run: WriteRun, start: RefusalView, originOf: ReadonlyMap<string, string>, refusal: Refusal): void {
  const { env } = run;
  const held = [...start.refusedRows].flatMap((id) => originOf.get(id) ?? []);
  for (const rowId of held) env.resolvingRows.set(rowId, (env.resolvingRows.get(rowId) ?? 0) + 1);
  publishSaveStatus(env);
  void Promise.all(refusal.ask.waiting).then(() => {
    for (const origin of held) decrementCount(env.resolvingRows, liveId(run, origin));
    if (env.ctx.disposed) return;
    finishRefusal(run, refusal);
  });
}

/** Forgets the kept reverts of rows that no pending save can put back any more. */
function dropSettledOrphans(env: TrackerEnv, rowIds: Iterable<string>): void {
  for (const rowId of rowIds) if (!env.pendingByRow.has(rowId) && !env.resolvingRows.has(rowId)) env.orphanReverts.delete(rowId);
}

function settleWrite(run: WriteRun, ack: SaveAck, error: unknown, failed: boolean): void {
  const { env, change, rowIds } = run;
  if (env.ctx.disposed) return;
  const ids = rowIds.map((rowId) => liveId(run, rowId));
  for (const rowId of ids) decrementCount(env.pendingByRow, rowId);
  env.pendingSaves -= 1;
  const rejectedAtSettle = readRejections(change, ack, error, failed, env.warnGateOnce);
  const refusedAtSettle = new Set(rejectedAtSettle.map((entry) => liveId(run, entry.rowId)));
  for (const rowId of ids) if (!refusedAtSettle.has(rowId)) env.conflictRounds.delete(rowId);
  if (rejectedAtSettle.length === 0) {
    settleCells(run, refusalView(run, []).aliased, new Set());
    env.liveWrites.delete(run.write);
    dropSettledOrphans(env, ids);
    publishSaveStatus(env);
    return;
  }
  const originOf = new Map(ids.map((id, i) => [id, at(rowIds, i)] as const));
  const start = refusalView(run, rejectedAtSettle);
  const refusal: Refusal = { rejectedAtSettle, ask: askConflicts(run, start, originOf), error, failed };
  if (refusal.ask.waiting.length === 0) finishRefusal(run, refusal);
  else awaitConflictAnswers(run, start, originOf, refusal);
}

/** Settles the write once: on its acknowledgement, its rejection, or the save timeout, whichever comes first. */
function armSettle(run: WriteRun, result: PromiseLike<SaveAck>, controller: AbortController): void {
  const { env } = run;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let settled = false;
  const settleOnce = (ack: SaveAck, error: unknown, failed: boolean): void => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    env.saveAborts.delete(controller);
    settleWrite(run, ack, error, failed);
  };
  env.saveAborts.add(controller);
  const timeoutMs = env.get().saveTimeoutMs;
  if (typeof timeoutMs === "number" && timeoutMs > 0 && Number.isFinite(timeoutMs)) {
    timer = setTimeout(() => {
      controller.abort();
      settleOnce(undefined, new SaveTimeoutError(timeoutMs), true);
    }, timeoutMs);
  }
  Promise.resolve(result).then(
    (ack) => settleOnce(ack, undefined, false),
    (error: unknown) => settleOnce(undefined, error, true),
  );
}

function trackWrite(env: TrackerEnv, change: DataChange<unknown>, result: PromiseLike<SaveAck>, controller: AbortController): void {
  const rowIds = [...new Set(change.ops.map((op) => op.rowId))];
  const write: LiveWrite = { rowIds: new Set(rowIds), alias: new Map(), origin: new Map() };
  env.liveWrites.add(write);
  const seq = ++env.writeSeq;
  trackCells(env, change, seq);
  for (const rowId of rowIds) {
    env.pendingByRow.set(rowId, (env.pendingByRow.get(rowId) ?? 0) + 1);
    env.latestWriteOfRow.set(rowId, seq);
    env.failedRows.delete(rowId);
    env.conflictAborts.get(rowId)?.abort();
    env.conflictAborts.delete(rowId);
    if (change.source !== "merge") env.conflictRounds.delete(rowId);
    // a kept revert holds only until another write touches its row
    if (change.source !== "rollback") env.orphanReverts.delete(rowId);
  }
  env.pendingSaves += 1;
  publishSaveStatus(env);
  armSettle({ env, change, rowIds, write, seq }, result, controller);
}

function renameRow(env: TrackerEnv, oldId: string, newId: string): void {
  const rowMaps: readonly Map<string, unknown>[] = [env.pendingByRow, env.latestWriteOfRow, env.resolvingRows, env.conflictAborts, env.conflictRounds, env.orphanReverts];
  for (const map of rowMaps) {
    if (!map.has(oldId)) continue;
    map.set(newId, map.get(oldId));
    map.delete(oldId);
  }
  if (env.failedRows.delete(oldId)) env.failedRows.add(newId);
  const writes = env.cellWrites.get(oldId);
  if (writes) {
    env.cellWrites.set(newId, writes);
    env.cellWrites.delete(oldId);
  }
  retargetLiveWrites(env, oldId, newId);
}

export function createSaveTracker(set: SetState, get: GetState, ctx: DataWriteContext): SaveTracker {
  const env: TrackerEnv = {
    set,
    get,
    ctx,
    warnGateOnce: createWarnOnce(),
    pendingByRow: new Map(),
    latestWriteOfRow: new Map(),
    failedRows: new Set(),
    cellWrites: new Map(),
    liveWrites: new Set(),
    resolvingRows: new Map(),
    conflictRounds: new Map(),
    conflictAborts: new Map(),
    orphanReverts: new Map(),
    saveAborts: new Set(),
    writeSeq: 0,
    pendingSaves: 0,
    warnedCurrentRowId: false,
  };
  ctx.abortConflicts = () => {
    for (const controller of env.conflictAborts.values()) controller.abort();
    env.conflictAborts.clear();
    for (const controller of env.saveAborts) controller.abort();
    env.saveAborts.clear();
  };
  ctx.trackWrite = (change, result, controller) => trackWrite(env, change, result, controller);
  return {
    renameRow: (oldId, newId) => renameRow(env, oldId, newId),
    clearFailed() {
      if (env.failedRows.size === 0) return;
      env.failedRows.clear();
      publishSaveStatus(env);
    },
    publishSaveStatus: () => publishSaveStatus(env),
  };
}
