import { clampIndex, pruneCellErrors } from "./compute";
import { computeInsertRowsBatch, startCreatedRows } from "./commit";
import { forgetDeferredRows } from "./deferred-rows";
import { followActiveRow, viewReordersRows } from "./follow-active-row";
import { offsetSelectionForRows } from "../selection";
import { viewRowOfDataIndex } from "./row-index";
import { dataIndexAt, viewEntryAt } from "./view-rows";
import { reportCallbackError } from "./write-ack";
import { holdInSlot, supersede, type GateRun } from "./gate-signal";
import { treeViewActive } from "./group-patch";
import { parentIdOf } from "./feature-slots";
import { viewPositionAt } from "./view-shape";
import { warnerOf } from "./group-view";
import { allSync } from "../lib/typed";
import type { CompactSelectionLike, DataOp } from "../types";
import { OK, rebuildRowOpView, serverOwnsGroups, skippedBy, touchesUnloadedRow, writeThenEmit, type WriteEnv } from "./data-write-core";
import { gestureRefusal } from "./write-refusal";
import type { DataGridStoreState, RowActionResult } from "./types";
declare const process: { env: { NODE_ENV?: string | undefined } };

/** Where new rows go and the rows themselves, settled or pending. */
type InsertRequest = { viewRowIndex: number; position: "above" | "below"; rows: unknown[] };

/** `remap` with its selection's row channel replaced by `rows`; the remap holds the pre-write channel. */
function keepRows(remap: Partial<DataGridStoreState>, rows: CompactSelectionLike): Partial<DataGridStoreState> {
  const selection = remap.selection;
  return selection && selection.rows !== rows ? { ...remap, selection: { ...selection, rows } } : remap;
}

function insertDataIndex(s: DataGridStoreState, viewRowIndex: number, position: "above" | "below"): number {
  return clampIndex(position === "above" ? (dataIndexAt(s, viewRowIndex) ?? s.data.length) : (dataIndexAt(s, viewRowIndex) ?? s.data.length - 1) + 1, s.data.length);
}

/** Writes a batch of new rows; `shifted` moves the selection and active cell when the rows land at their view index. */
export function commitRowBatch(env: WriteEnv, s: DataGridStoreState, batch: { nextData: readonly unknown[]; ops: DataOp<unknown>[] }, shifted: () => Pick<DataGridStoreState, "selection" | "activeCell">): void {
  const { set, ctx, remapEditing, pruneRowValidationKeys } = env;
  ctx.rowIndexCache.invalidate();
  forgetDeferredRows(ctx);
  ctx.lastEmittedData = batch.nextData;
  const view = rebuildRowOpView(s, batch.nextData);
  const editRemap = remapEditing(s, view.viewIndex, s.visibleColumns, batch.nextData, s.getRowId);
  // In a tree a row below an open parent lands after its subtree, so the rows follow by id.
  const followed = viewReordersRows(s) ? followActiveRow(s, batch.nextData, view.viewIndex) : null;
  pruneRowValidationKeys(batch.nextData, s.getRowId);
  writeThenEmit(ctx, s, { next: batch.nextData, change: { source: "row-operation", ops: batch.ops } }, () =>
    set({
      data: batch.nextData,
      rowIdentityVersion: s.rowIdentityVersion + 1,
      cellErrors: pruneCellErrors(s.cellErrors, batch.nextData, s.getRowId),
      ...(followed ?? shifted()),
      ...view,
      ...(followed ? keepRows(editRemap, followed.selection.rows) : editRemap),
    }),
  );
}

function commitInsertedRows(env: WriteEnv, s: DataGridStoreState, { viewRowIndex, position, rows }: InsertRequest): void {
  const count = rows.length;
  // unsorted and unfiltered, the new rows land at this view index; shift selection/activeCell to follow them.
  const viewInsertAt = position === "above" ? viewRowIndex : viewRowIndex + 1;
  commitRowBatch(env, s, computeInsertRowsBatch(s, insertDataIndex(s, viewRowIndex, position), rows), () => ({
    selection: offsetSelectionForRows(s.selection, viewInsertAt, count),
    activeCell: s.activeCell && s.activeCell.row >= viewInsertAt ? { ...s.activeCell, row: s.activeCell.row + count } : s.activeCell,
  }));
}

function holdInsertedRows(env: WriteEnv, s: DataGridStoreState, run: GateRun, request: InsertRequest): void {
  const { get, ctx } = env;
  const { viewRowIndex } = request;
  const anchorDataIndex = dataIndexAt(s, viewRowIndex);
  const anchorRowId = anchorDataIndex === undefined ? null : s.getRowId(s.data[anchorDataIndex], anchorDataIndex);
  const finish = holdInSlot(ctx.gates, env.createSlot, run, (now, prev) =>
    gestureRefusal(now) !== null || (anchorRowId !== null && now.data !== prev.data && ctx.rowIndexCache.resolveOne(now.data, now.getRowId, anchorRowId) === undefined));
  Promise.all(request.rows).then(
    (resolved) => {
      if (!finish()) return;
      const now = get();
      if (gestureRefusal(now)) return;
      let anchorViewRow = viewRowIndex;
      if (anchorRowId !== null) {
        const dataIndex = ctx.rowIndexCache.resolveOne(now.data, now.getRowId, anchorRowId);
        anchorViewRow = dataIndex === undefined ? -1 : viewRowOfDataIndex(now.viewIndex, dataIndex);
        if (anchorViewRow < 0) return;
      }
      commitInsertedRows(env, now, { viewRowIndex: anchorViewRow, position: request.position, rows: resolved });
    },
    (error: unknown) => {
      if (!finish()) return;
      reportCallbackError("createRow rejected, so the insert is cancelled:", error);
      skippedBy(env, "insertRowsAt", "gate-threw");
    },
  );
}

/** Why `insertRowsAt` does nothing on `s`, or `null` when it can run. */
function insertSkipped(env: WriteEnv, s: DataGridStoreState, count: number): RowActionResult | null {
  const refusal = gestureRefusal(s);
  if (refusal) return skippedBy(env, "insertRowsAt", refusal);
  if (serverOwnsGroups(s)) return skippedBy(env, "insertRowsAt", "server-groups");
  if (!s.createRow) {
    if (process.env.NODE_ENV !== "production") env.warnGateOnce("no createRow", "row insertion is a no-op because no `createRow` prop was provided");
    return skippedBy(env, "insertRowsAt", "no-factory");
  }
  if (count <= 0 || !Number.isInteger(count)) {
    if (process.env.NODE_ENV !== "production" && count > 0) env.warnGateOnce("insertRows count", `insertRowsAt: count must be an integer (got ${count})`);
    return skippedBy(env, "insertRowsAt", "nothing-to-do");
  }
  return null;
}

/** What `createRow` gets: the anchor row id, the position, and the parent of an anchor nested in a tree. */
function insertGateContext(s: DataGridStoreState, { viewRowIndex, anchor, position }: { viewRowIndex: number; anchor: number | undefined; position: "above" | "below" }, signal: AbortSignal) {
  const anchorRow = anchor === undefined ? undefined : s.data[anchor];
  // An anchor at level 1 shows at the top, also when its parent id names no row, itself, or a cycle.
  const nested = anchorRow !== undefined && treeViewActive(s) && (viewPositionAt(s, viewRowIndex)?.level ?? 1) > 1;
  const parentId = nested && s.getParentId && anchor !== undefined ? parentIdOf(s.getParentId, anchorRow, anchor, warnerOf(s.dataWrite)) || null : null;
  return { signal, anchorRowId: anchorRow === undefined || anchor === undefined ? null : s.getRowId(anchorRow, anchor), position, parentId, source: "insert" as const };
}

export function insertRowsImpl(env: WriteEnv, viewRowIndex: number, count: number, position: "above" | "below" = "below"): RowActionResult {
  const s = env.get();
  const skipped = insertSkipped(env, s, count);
  if (skipped || !s.createRow) return skipped ?? OK;
  supersede(env.ctx.gates, env.createSlot);
  const anchor = dataIndexAt(s, viewRowIndex);
  if (anchor === undefined && viewEntryAt(s, viewRowIndex).kind === "group") return skippedBy(env, "insertRowsAt", "group-row");
  if (anchor !== undefined && touchesUnloadedRow(env, s, [anchor], "insertRowsAt")) return skippedBy(env, "insertRowsAt", "unloaded-rows");
  const dataRowIndex = insertDataIndex(s, viewRowIndex, position);
  const run = env.ctx.gates.begin("createRow");
  const rows = startCreatedRows(s.createRow, dataRowIndex, count, insertGateContext(s, { viewRowIndex, anchor, position }, run.signal), run);
  if (!rows) return skippedBy(env, "insertRowsAt", "gate-threw");
  if (allSync(rows)) {
    commitInsertedRows(env, s, { viewRowIndex, position, rows });
    return OK;
  }
  holdInsertedRows(env, s, run, { viewRowIndex, position, rows });
  return OK;
}
