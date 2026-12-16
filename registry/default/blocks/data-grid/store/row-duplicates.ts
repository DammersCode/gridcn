import { computeDuplicateBatch, startDuplicateCopies } from "./commit";
import { holdInSlot, supersede, type GateRun } from "./gate-signal";
import { reportCallbackError } from "./write-ack";
import { viewRowOfDataIndex } from "./row-index";
import { offsetSelectionForRows } from "../selection";
import { dataIndexAt } from "./view-rows";
import { allSync, isDefined } from "../lib/typed";
import { commitRowBatch } from "./row-inserts";
import { OK, serverOwnsGroups, skippedBy, touchesUnloadedRow, warnViewIndexIds, type WriteEnv } from "./data-write-core";
import { gestureRefusal } from "./write-refusal";
import type { DataGridStoreState, RowActionResult } from "./types";
declare const process: { env: { NODE_ENV?: string | undefined } };

function finishDuplicate(env: WriteEnv, s: DataGridStoreState, dataRowIndexes: readonly number[], copies: ReadonlyMap<number, unknown>): void {
  const batch = computeDuplicateBatch(s, dataRowIndexes, copies);
  if (!batch) return;
  commitRowBatch(env, s, batch, () => {
    // Each duplicate lands after its source; ascending offsets let earlier insertions shift later sources.
    // A source outside the view (filtered out, another page) shifts no view row.
    const copied = dataRowIndexes.filter((dataRow) => copies.get(dataRow) !== undefined).map((dataRow) => viewRowOfDataIndex(s.viewIndex, dataRow)).filter((viewRow) => viewRow >= 0);
    let selection = s.selection;
    let activeCell = s.activeCell;
    Array.from(new Set(copied)).sort((a, b) => a - b).forEach((viewRow, i) => {
      const insertAt = viewRow + 1 + i;
      selection = offsetSelectionForRows(selection, insertAt, 1);
      if (activeCell && activeCell.row >= insertAt) activeCell = { ...activeCell, row: activeCell.row + 1 };
    });
    return { selection, activeCell };
  });
}

function holdDuplicateCopies(env: WriteEnv, s: DataGridStoreState, run: GateRun, copies: ReadonlyMap<number, unknown>): void {
  const { get, ctx } = env;
  const sourceIds = Array.from(copies.keys(), (dataIndex) => s.getRowId(s.data[dataIndex], dataIndex));
  const finish = holdInSlot(ctx.gates, env.duplicateSlot, run, (now, prev) => {
    if (gestureRefusal(now)) return true;
    if (now.data === prev.data) return false;
    const rowIndex = ctx.rowIndexCache.resolve(now.data, now.getRowId);
    return sourceIds.every((rowId) => !rowIndex.has(rowId));
  });
  Promise.all(copies.values()).then(
    (resolved) => {
      if (!finish()) return;
      const now = get();
      if (gestureRefusal(now)) return;
      const rowIndex = ctx.rowIndexCache.resolve(now.data, now.getRowId);
      const settled = new Map<number, unknown>();
      sourceIds.forEach((rowId, i) => {
        const dataIndex = rowIndex.get(rowId);
        if (dataIndex !== undefined) settled.set(dataIndex, resolved[i]);
      });
      if (settled.size > 0) finishDuplicate(env, now, [...settled.keys()], settled);
    },
    (error: unknown) => {
      if (!finish()) return;
      reportCallbackError("duplicateRow rejected, so the duplicate is cancelled:", error);
      skippedBy(env, "duplicateRows", "gate-threw");
    },
  );
}

function duplicateDataRows(env: WriteEnv, dataRowIndexes: number[], onGroupRow: boolean): RowActionResult {
  const s = env.get();
  const refusal = gestureRefusal(s);
  if (refusal) return skippedBy(env, "duplicateRows", refusal);
  if (serverOwnsGroups(s)) return skippedBy(env, "duplicateRows", "server-groups");
  if (!s.duplicateRow) {
    if (process.env.NODE_ENV !== "production") env.warnGateOnce("no duplicateRow", "duplicateRows is a no-op because no `duplicateRow` prop was provided");
    return skippedBy(env, "duplicateRows", "no-factory");
  }
  supersede(env.ctx.gates, env.duplicateSlot);
  if (onGroupRow) return skippedBy(env, "duplicateRows", "group-row");
  if (touchesUnloadedRow(env, s, dataRowIndexes, "duplicateRows")) return skippedBy(env, "duplicateRows", "unloaded-rows");
  const run = env.ctx.gates.begin("duplicateRow");
  const copies = startDuplicateCopies(s, dataRowIndexes, run);
  if (copies === "threw") return skippedBy(env, "duplicateRows", "gate-threw");
  if (!copies) return skippedBy(env, "duplicateRows", "nothing-to-do");
  if (!allSync(Array.from(copies.values()))) {
    holdDuplicateCopies(env, s, run, copies);
    return OK;
  }
  finishDuplicate(env, s, dataRowIndexes, copies);
  return OK;
}

export function duplicateRowsImpl(env: WriteEnv, rowIds: readonly string[]): RowActionResult {
  const s = env.get();
  warnViewIndexIds(env.ctx, rowIds, "duplicateRows");
  const dataRowIndexByRowId = env.ctx.rowIndexCache.resolveMany(s.data, s.getRowId, rowIds);
  return duplicateDataRows(env, rowIds.flatMap((rowId) => dataRowIndexByRowId.get(rowId) ?? []), false);
}

export function duplicateRowsAtImpl(env: WriteEnv, viewRowIndexes: readonly number[]): RowActionResult {
  const s = env.get();
  const dataRowIndexes = viewRowIndexes.map((viewRow) => dataIndexAt(s, viewRow)).filter(isDefined);
  return duplicateDataRows(env, dataRowIndexes, dataRowIndexes.length === 0 && viewRowIndexes.length > 0 && s.groupLayout !== null);
}
