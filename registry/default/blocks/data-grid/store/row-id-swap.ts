import { cellErrorKey, flashCellKey } from "./compute";
import { reportCallbackErrorOnce } from "./write-ack";
import { rememberDeferredRows } from "./deferred-rows";
import { treeViewActive } from "./group-patch";
import { treeChecksOf, withChecks } from "./checked-rows";
import { renameExpandedIds } from "./group-state";
import type { DataChange, DataOp } from "../types";
import { movesPivotRows, reconcileAfterWrite, reconcileNow, writeThenEmit, type WriteEnv } from "./data-write-core";
import type { DataGridStoreState } from "./types";
declare const process: { env: { NODE_ENV?: string | undefined } };

type IdSwap = { oldId: string; newId: string; index: number; row: unknown };

/** The swaps that apply: each names a known row once and gets a new id no other row holds; the rest dev-warn and skip. */
function planIdSwaps(env: WriteEnv, s: DataGridStoreState, swaps: readonly { oldId: string; row: unknown }[]): IdSwap[] {
  const { warnGateOnce } = env;
  const indexById = env.ctx.rowIndexCache.resolve(s.data, s.getRowId);
  const claimed = new Set<string>();
  const swappedOld = new Set<string>();
  const plan: IdSwap[] = [];
  for (const { oldId, row } of swaps) {
    const index = indexById.get(oldId);
    if (index === undefined || swappedOld.has(oldId)) {
      if (process.env.NODE_ENV !== "production") warnGateOnce("replaceRowId unknown", `replaceRowId: no row has the id "${oldId}", or it is swapped twice, so that swap was skipped`);
      continue;
    }
    let newId: string;
    try {
      newId = s.getRowId(row, index);
    } catch (error) {
      reportCallbackErrorOnce(warnGateOnce, "replaceRowId getRowId", "replaceRowId: getRowId threw for the new row, so that swap was skipped:", error);
      continue;
    }
    if (newId !== oldId && (indexById.has(newId) || claimed.has(newId))) {
      if (process.env.NODE_ENV !== "production") warnGateOnce("replaceRowId taken", `replaceRowId: another row already has the id "${newId}", so that swap was skipped`);
      continue;
    }
    swappedOld.add(oldId);
    claimed.add(newId);
    plan.push({ oldId, newId, index, row });
  }
  return plan;
}

/** Moves the row-id keyed state of each renamed row to its new id; a map or set is copied on its first write, so the state's own stays untouched. */
function renameKeyedState(env: WriteEnv, s: DataGridStoreState, renamed: readonly IdSwap[]): Pick<DataGridStoreState, "cellErrors" | "flashingCells" | "hiddenCheckedRowIds"> {
  const columnIds = s.columns.map((column) => column.id);
  let cellErrors = s.cellErrors, ownErrors: Map<string, string> | undefined;
  let flashingCells = s.flashingCells, ownFlashing: Set<string> | undefined;
  let hiddenCheckedRowIds = s.hiddenCheckedRowIds, ownHidden: Set<string> | undefined;
  for (const { oldId, newId } of renamed) {
    env.saveTracker.renameRow(oldId, newId);
    env.renameRowKeys(oldId, newId);
    for (const columnId of columnIds) {
      const key = cellErrorKey(oldId, columnId);
      const message = cellErrors.get(key);
      if (message !== undefined) {
        cellErrors = ownErrors ??= new Map(cellErrors);
        ownErrors.delete(key);
        ownErrors.set(cellErrorKey(newId, columnId), message);
      }
      const flashKey = flashCellKey(oldId, columnId);
      if (flashingCells.has(flashKey)) {
        flashingCells = ownFlashing ??= new Set(flashingCells);
        ownFlashing.delete(flashKey);
      }
    }
    if (hiddenCheckedRowIds.has(oldId)) {
      hiddenCheckedRowIds = ownHidden ??= new Set(hiddenCheckedRowIds);
      ownHidden.delete(oldId);
      ownHidden.add(newId);
    }
  }
  return { cellErrors, flashingCells, hiddenCheckedRowIds };
}

export function replaceRowIdsImpl(env: WriteEnv, swaps: readonly { oldId: string; row: unknown }[]): void {
  const { get, set, ctx } = env;
  const s = get();
  if (s.readOnly || swaps.length === 0) return;
  const plan = planIdSwaps(env, s, swaps);
  if (plan.length === 0) return;
  const nextData = s.data.slice();
  for (const { index, row } of plan) nextData[index] = row;
  const renamed = plan.filter((entry) => entry.newId !== entry.oldId);
  const keyed = renameKeyedState(env, s, renamed);
  const expanded = s.getParentId && renamed.length > 0 ? renameExpandedIds(s.expanded, new Map(renamed.map((entry) => [entry.oldId, entry.newId]))) : s.expanded;
  // A new id orphans the rows that name the old one and adopts the rows that name the new one.
  const reshapesTree = renamed.length > 0 && treeViewActive(s);
  const editingSwap = renamed.find((entry) => entry.oldId === s.editing?.rowId);
  const editing = editingSwap && s.editing ? { ...s.editing, rowId: editingSwap.newId } : s.editing;
  const change: DataChange<unknown> = { source: "id-swap", ops: plan.map(({ oldId, row, index }) => ({ type: "update" as const, rowId: oldId, row, prev: s.data[index] })) };
  ctx.rowIndexCache.invalidate();
  rememberDeferredRows(ctx, plan.map((entry) => entry.index));
  ctx.lastEmittedData = nextData;
  const swapped = plan.map(({ newId, row, index }): DataOp<unknown> => ({ type: "update", rowId: newId, row, prev: s.data[index] }));
  const cellErrors = env.applyRowValidation(s, keyed.cellErrors, nextData, swapped);
  const cells = s.columns.map((column) => ({ columnId: column.id, value: undefined, prev: undefined }));
  const touched = plan.map(({ newId, row, index }): DataOp<unknown> => ({ type: "update", rowId: newId, row, prev: s.data[index], cells }));
  writeThenEmit(ctx, s, { next: nextData, change }, () =>
    set(withChecks(s, {
      data: nextData,
      ...(renamed.length > 0 ? { rowIdentityVersion: s.rowIdentityVersion + 1 } : {}),
      ...keyed,
      cellErrors,
      ...(s.treeChecks && renamed.length > 0 ? { treeChecks: treeChecksOf(s)?.rename(s.treeChecks, renamed) ?? s.treeChecks } : {}),
      editing,
      ...(expanded === s.expanded ? {} : { expanded }),
      ...reconcileAfterWrite(s, nextData, touched),
    }, (next) => (renamed.length > 0 ? (treeChecksOf(next)?.refresh(next) ?? {}) : {}))),
  );
  if (reshapesTree && !ctx.disposed) reconcileNow(env, false);
  else if (movesPivotRows(s, touched) && !ctx.disposed) ctx.frame.schedule(() => reconcileNow(env, false));
  env.saveTracker.publishSaveStatus();
}
