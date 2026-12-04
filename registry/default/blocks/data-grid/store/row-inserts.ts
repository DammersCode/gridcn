import { clampIndex, pruneCellErrors } from "./compute";
import { computeInsertRowsBatch } from "./commit";
import { forgetDeferredRows } from "./deferred-rows";
import { followActiveRow, viewReordersRows } from "./follow-active-row";
import { offsetSelectionForRows } from "../selection";
import { viewRowOfDataIndex } from "./row-index";
import { dataIndexAt } from "./view-rows";
import { reportCallbackError } from "./write-ack";
import type { CompactSelectionLike, DataOp } from "../types";
import type { GateRun } from "./gate-signal";
import type { DataWriteDeps, rebuildRowOpView, writeThenEmit } from "./data-write";
import type { DataGridStoreState, RowActionName, RowActionResult, RowActionSkipReason } from "./types";

/** What the insert helpers take from `createDataWriteActions`; the write helpers come in to keep the import one-way. */
export type RowInsertDeps = Pick<DataWriteDeps, "ctx" | "remapEditing" | "pruneRowValidationKeys"> & {
  set: (partial: Partial<DataGridStoreState>) => void;
  get: () => DataGridStoreState;
  skippedBy: (action: RowActionName, reason: RowActionSkipReason) => RowActionResult;
  writeThenEmit: typeof writeThenEmit;
  rebuildRowOpView: typeof rebuildRowOpView;
};

/** `remap` with its selection's row channel replaced by `rows`; the remap holds the pre-write channel. */
function keepRows(remap: Partial<DataGridStoreState>, rows: CompactSelectionLike): Partial<DataGridStoreState> {
  const selection = remap.selection;
  return selection && selection.rows !== rows ? { ...remap, selection: { ...selection, rows } } : remap;
}

/** The `insertRows` helpers: the data index of a new row, the commit, and the hold while `createRow` resolves. */
export function createRowInserts({ set, get, ctx, remapEditing, pruneRowValidationKeys, skippedBy, writeThenEmit, rebuildRowOpView }: RowInsertDeps) {
  const insertDataIndex = (s: DataGridStoreState, viewRowIndex: number, position: "above" | "below"): number =>
    clampIndex(position === "above" ? (dataIndexAt(s, viewRowIndex) ?? s.data.length) : (dataIndexAt(s, viewRowIndex) ?? s.data.length - 1) + 1, s.data.length);
  /** Writes a batch of new rows; `shifted` moves the selection and active cell when the rows land at their view index. */
  const commitRowBatch = (s: DataGridStoreState, batch: { nextData: readonly unknown[]; ops: DataOp<unknown>[] }, shifted: () => Pick<DataGridStoreState, "selection" | "activeCell">): void => {
    ctx.rowIndexCache.invalidate();
    forgetDeferredRows(ctx);
    ctx.lastEmittedData = batch.nextData;
    const view = rebuildRowOpView(s, batch.nextData);
    const editRemap = remapEditing(s, view.viewIndex!, s.visibleColumns, batch.nextData, s.getRowId);
    // In a tree a row below an open parent lands after its subtree, so the rows follow by id.
    const followed = viewReordersRows(s) ? followActiveRow(s, batch.nextData, view.viewIndex!) : null;
    pruneRowValidationKeys(batch.nextData, s.getRowId);
    writeThenEmit(ctx, s, batch.nextData, { source: "row-operation", ops: batch.ops }, () =>
      set({
        data: batch.nextData,
        rowIdentityVersion: s.rowIdentityVersion + 1,
        cellErrors: pruneCellErrors(s.cellErrors, batch.nextData, s.getRowId),
        ...(followed ?? shifted()),
        ...view,
        ...(followed ? keepRows(editRemap, followed.selection.rows) : editRemap),
      }),
    );
  };
  const commitInsertedRows = (
    s: DataGridStoreState,
    viewRowIndex: number,
    count: number,
    position: "above" | "below",
    dataRowIndex: number,
    rows: unknown[],
  ): void => {
    // unsorted and unfiltered, the new rows land at this view index; shift selection/activeCell to follow them.
    const viewInsertAt = position === "above" ? viewRowIndex : viewRowIndex + 1;
    commitRowBatch(s, computeInsertRowsBatch(s, dataRowIndex, rows), () => ({
      selection: offsetSelectionForRows(s.selection, viewInsertAt, count),
      activeCell: s.activeCell && s.activeCell.row >= viewInsertAt ? { ...s.activeCell, row: s.activeCell.row + count } : s.activeCell,
    }));
  };
  let createRun: GateRun | null = null;
  const holdInsertedRows = (s: DataGridStoreState, run: GateRun, viewRowIndex: number, position: "above" | "below", rows: unknown[]): void => {
    createRun = run;
    const anchorDataIndex = dataIndexAt(s, viewRowIndex);
    const anchorRowId = anchorDataIndex === undefined ? null : s.getRowId(s.data[anchorDataIndex], anchorDataIndex);
    ctx.gates.hold(run, (now, prev) =>
      now.readOnly || (anchorRowId !== null && now.data !== prev.data && ctx.rowIndexCache.resolveOne(now.data, now.getRowId, anchorRowId) === undefined));
    const finish = (): boolean => {
      ctx.gates.settle(run);
      if (createRun === run) createRun = null;
      return !run.aborted;
    };
    Promise.all(rows).then(
      (resolved) => {
        if (!finish()) return;
        const now = get();
        if (now.readOnly) return;
        let anchorViewRow = viewRowIndex;
        if (anchorRowId !== null) {
          const dataIndex = ctx.rowIndexCache.resolveOne(now.data, now.getRowId, anchorRowId);
          anchorViewRow = dataIndex === undefined ? -1 : viewRowOfDataIndex(now.viewIndex, dataIndex);
          if (anchorViewRow < 0) return;
        }
        commitInsertedRows(now, anchorViewRow, resolved.length, position, insertDataIndex(now, anchorViewRow, position), resolved);
      },
      (error: unknown) => {
        if (!finish()) return;
        reportCallbackError("createRow rejected, so the insert is cancelled:", error);
        skippedBy("insertRows", "gate-threw");
      },
    );
  };
  return {
    insertDataIndex,
    commitInsertedRows,
    commitRowBatch,
    holdInsertedRows,
    /** The pending `createRow` run, superseded by the next insert. */
    get createRun(): GateRun | null {
      return createRun;
    },
  };
}
