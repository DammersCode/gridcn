import { pruneCellErrors } from "./compute";
import { computeDeleteBatch } from "./commit";
import { isThenable } from "./async-gate";
import { reportRowActionSkipped } from "./row-action-skip";
import { holdInSlot, supersede, withPayloadSignal } from "./gate-signal";
import { reportCallbackError } from "./write-ack";
import { NO_REMEMBERED_ROWS, withoutHiddenCheckedRows } from "./hidden-checked-rows";
import { forgetDeferredRows } from "./deferred-rows";
import { emptySelection, selectCell as selectCellPure } from "../selection";
import { dropShownChecks, rememberedRowIds, withChecks } from "./checked-rows";
import { dataIndexAt } from "./view-rows";
import { at as itemAt, isDefined } from "../lib/typed";
import type { DataOp } from "../types";
import { MAX_STREAM_PATCHES, OK, rebuildRowOpView, serverOwnsGroups, skippedBy, warnViewIndexIds, writeThenEmit, type WriteEnv } from "./data-write-core";
import { gestureRefusal } from "./write-refusal";
import type { DataGridStoreState, DeleteRowsOptions, RowActionResult } from "./types";
declare const process: { env: { NODE_ENV?: string | undefined } };

function hiddenAfterDelete(s: DataGridStoreState, ops: readonly DataOp<unknown>[]): Partial<DataGridStoreState> {
  if (s.hiddenCheckedRowIds.size === 0) return {};
  const hiddenCheckedRowIds = withoutHiddenCheckedRows(s.hiddenCheckedRowIds, ops.flatMap((op) => (op.type === "delete" ? [op.rowId] : [])));
  return hiddenCheckedRowIds === s.hiddenCheckedRowIds ? {} : { hiddenCheckedRowIds };
}

function deleteDataRows({ get, set, ctx, pruneRowValidationKeys, remapEditing }: WriteEnv, dataRowIndexes: number[]): void {
  const s = get();
  const batch = computeDeleteBatch(s, dataRowIndexes);
  if (!batch) return;
  ctx.rowIndexCache.invalidate();
  forgetDeferredRows(ctx);
  ctx.lastEmittedData = batch.nextData;
  pruneRowValidationKeys(batch.nextData, s.getRowId);
  const view = rebuildRowOpView(s, batch.nextData);
  const editRemap = remapEditing(s, view.viewIndex, s.visibleColumns, batch.nextData, s.getRowId);
  const survivingEdit = "editing" in editRemap ? editRemap.editing : s.editing;
  const cursor = survivingEdit
    ? { selection: selectCellPure(survivingEdit.coord), activeCell: survivingEdit.coord }
    : { selection: emptySelection(), activeCell: null };
  writeThenEmit(ctx, s, { next: batch.nextData, change: { source: "row-operation", ops: batch.ops } }, () =>
    set(withChecks(s, {
      data: batch.nextData,
      rowIdentityVersion: s.rowIdentityVersion + 1,
      cellErrors: pruneCellErrors(s.cellErrors, batch.nextData, s.getRowId),
      ...cursor,
      ...view,
      ...editRemap,
      ...hiddenAfterDelete(s, batch.ops),
      ...(s.allMatching ? NO_REMEMBERED_ROWS : {}),
      treeChecks: s.treeChecks,
    }, (next) => dropShownChecks(next, s))),
  );
}

/** Asks `onBeforeDeleteRows` and deletes the rows once it confirms; a promise answer holds the delete until it settles, unless the rows or checks changed meanwhile. */
function confirmThenDelete(env: WriteEnv, s: DataGridStoreState, dataRowIndexes: number[], confirm: NonNullable<DataGridStoreState["onBeforeDeleteRows"]>): RowActionResult {
  const { get, ctx } = env;
  const rowIds = [...new Set(dataRowIndexes.flatMap((i) => (s.data[i] === undefined ? [] : [s.getRowId(s.data[i], i)])))];
  supersede(ctx.gates, env.deleteSlot);
  // In "all matching" mode the set holds exclusions, and the delete ends the mode, so no hidden check stays.
  const remembered = new Set(rememberedRowIds(s));
  const hiddenCount = s.allMatching ? 0 : remembered.size - rowIds.filter((id) => remembered.has(id)).length;
  const run = ctx.gates.begin("onBeforeDeleteRows");
  let verdict: boolean | void | Promise<boolean | void>;
  try {
    const gate = { signal: run.signal };
    verdict = confirm(withPayloadSignal({ rowIds, hiddenCount }, gate), gate);
  } catch (error) {
    reportCallbackError("onBeforeDeleteRows threw, so the delete is cancelled:", error);
    return skippedBy(env, "deleteRows", "gate-threw");
  }
  if (!isThenable<boolean | void>(verdict)) {
    if (verdict === false) return skippedBy(env, "deleteRows", "gate-declined");
    deleteDataRows(env, dataRowIndexes);
    return OK;
  }
  const asked = { rowIdentityVersion: s.rowIdentityVersion, checked: s.selection.rows, hidden: s.hiddenCheckedRowIds, decisions: s.treeChecks?.decisions };
  const changed = (now: DataGridStoreState): boolean =>
    gestureRefusal(now) !== null || now.rowIdentityVersion !== asked.rowIdentityVersion || now.selection.rows !== asked.checked || now.hiddenCheckedRowIds !== asked.hidden || now.treeChecks?.decisions !== asked.decisions;
  const finish = holdInSlot(ctx.gates, env.deleteSlot, run, changed);
  Promise.resolve(verdict).then(
    (confirmed) => {
      if (!finish()) return;
      if (confirmed === false) skippedBy(env, "deleteRows", "gate-declined");
      else if (!changed(get())) deleteDataRows(env, dataRowIndexes);
    },
    (error: unknown) => {
      if (!finish()) return;
      reportCallbackError("onBeforeDeleteRows rejected, so the delete is cancelled:", error);
      skippedBy(env, "deleteRows", "gate-threw");
    },
  );
  return OK;
}

function requestDelete(env: WriteEnv, requested: number[]): RowActionResult {
  const s = env.get();
  const refusal = gestureRefusal(s);
  if (refusal) return skippedBy(env, "deleteRows", refusal);
  if (serverOwnsGroups(s)) return skippedBy(env, "deleteRows", "server-groups");
  const dataRowIndexes = requested.filter((i) => s.data[i] !== undefined);
  const unloaded = requested.filter((i) => s.data[i] === undefined && i >= 0 && i < s.data.length).length;
  if (unloaded > 0) {
    if (process.env.NODE_ENV !== "production") env.warnGateOnce("unloaded rows", "deleteRows skips the target rows that are still unloaded (scroll mode) and deletes the loaded ones");
    reportRowActionSkipped(s, "deleteRows", "unloaded-rows", unloaded);
  }
  if (dataRowIndexes.length === 0) return unloaded > 0 ? { ok: false, reason: "unloaded-rows" } : skippedBy(env, "deleteRows", "nothing-to-do");
  const confirm = s.onBeforeDeleteRows;
  if (!confirm) {
    deleteDataRows(env, dataRowIndexes);
    return OK;
  }
  return confirmThenDelete(env, s, dataRowIndexes, confirm);
}

export function deleteRowsAtImpl(env: WriteEnv, viewRowIndexes: readonly number[]): RowActionResult {
  const s = env.get();
  return requestDelete(env, viewRowIndexes.map((viewRow) => dataIndexAt(s, viewRow)).filter(isDefined));
}

/** A `"stream"` delete commits as one change, without the gate; the first {@link MAX_STREAM_PATCHES} ids count. */
function streamDelete(env: WriteEnv, s: DataGridStoreState, rowIds: readonly string[], dataRowIndexByRowId: ReadonlyMap<string, number>): RowActionResult {
  if (rowIds.length > MAX_STREAM_PATCHES) {
    if (process.env.NODE_ENV !== "production") env.warnGateOnce("stream delete limit", `a "stream" call takes at most ${MAX_STREAM_PATCHES} patches or row ids; the ${rowIds.length - MAX_STREAM_PATCHES} after them are skipped. Send smaller batches`);
  }
  const ops: DataOp<unknown>[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < Math.min(rowIds.length, MAX_STREAM_PATCHES); i++) {
    const rowId = itemAt(rowIds, i);
    const index = dataRowIndexByRowId.get(rowId);
    const row = index === undefined ? undefined : s.data[index];
    if (index === undefined || row === undefined || seen.has(rowId)) continue;
    seen.add(rowId);
    ops.push({ type: "delete", rowId, row, index });
  }
  env.get().actions.commitChange({ source: "stream", ops });
  return OK;
}

export function deleteRowsImpl(env: WriteEnv, rowIds: readonly string[], options?: DeleteRowsOptions): RowActionResult {
  const s = env.get();
  warnViewIndexIds(env.ctx, rowIds, "deleteRows");
  const dataRowIndexByRowId = env.ctx.rowIndexCache.resolveMany(s.data, s.getRowId, rowIds);
  if (options?.source === "stream") return streamDelete(env, s, rowIds, dataRowIndexByRowId);
  return requestDelete(env, rowIds.map((rowId) => dataRowIndexByRowId.get(rowId)).filter(isDefined));
}
