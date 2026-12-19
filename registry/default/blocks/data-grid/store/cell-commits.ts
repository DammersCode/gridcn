import { clampIndex, clearErrorsForOps, mergeCellErrors, selectCellOf } from "./compute";
import { gestureRefusal } from "./write-refusal";
import type { ValidateResult } from "../validation/validate-cell";
import { computeCommit, resolveEditTarget } from "./commit";
import { forgetDeferredRows } from "./deferred-rows";
import { resolveCellRef, writtenRowsAt } from "./row-index";
import { afterRenames, renamesOfWrite, withRenames } from "./row-id-swap";
import { dataIndexAt } from "./view-rows";
import type { ViewCoord } from "../types";
import { editEndOf, editCellOf, emitAfterWrites, reconcileAfterWrite, writeThenEmit, type WriteEnv } from "./data-write-core";
import type { DataGridStoreState } from "./types";
import { commitSpareEdit } from "./spare-row";
import { editsSpareDraft, lastCursorRow } from "./spare-row-view";
import { stepColumn } from "./group-positions";

type CommitOutcome = boolean | null | Promise<boolean | null>;

/** Returns whether the value committed (a no-op counts), or `null` on a `readOnly` grid; a promise of it while an async schema answers. */
export function commitValueAt(env: WriteEnv, coord: ViewCoord, value: unknown, { reportRejection, verdict }: { reportRejection: boolean; verdict?: ValidateResult | undefined }): CommitOutcome {
  const { get, set, ctx, verdicts } = env;
  const s = get();
  if (gestureRefusal(s)) return null;
  const result = computeCommit(s, coord, value, verdict);
  const target = "pending" in result || verdicts.holdsCells() ? resolveEditTarget(s, coord) : undefined;
  const ref = target && { rowId: s.getRowId(target.row, target.dataRowIndex), columnId: target.column.id };
  if ("pending" in result) {
    return ref ? verdicts.holdCell(ref, result.pending, (settled) => {
      const at = resolveCellRef(get(), ctx.rowIndexCache, ref);
      return at ? commitValueAt(env, at, value, { reportRejection, verdict: settled }) : null;
    }) : null;
  }
  if (ref) verdicts.release(ref);
  if ("error" in result) {
    const target = reportRejection ? resolveEditTarget(s, coord) : undefined;
    if (target) env.emitBulkRejections("edit", [{ rowId: s.getRowId(target.row, target.dataRowIndex), columnId: target.column.id, viewRowIndex: coord.row, value, message: result.error }]);
    return false;
  }
  if ("noop" in result) {
    if (result.warnings) set({ cellErrors: mergeCellErrors(s.cellErrors, result.warnings) });
    return true;
  }
  ctx.rowIndexCache.rebaseUpdated(s.data, result.data, s.getRowId, writtenRowsAt(s.data, s.getRowId, [result.dataRowIndex]));
  forgetDeferredRows(ctx);
  ctx.lastEmittedData = result.data;
  const renames = renamesOfWrite(env, s, result.data, [result.dataRowIndex]);
  const cellErrors = env.applyRowValidation(s, clearErrorsForOps(renames.cellErrors, result.change.ops), result.data, result.change.ops);
  writeThenEmit(ctx, s, { next: result.data, change: result.change }, () =>
    set(withRenames(s, renames, {
      data: result.data,
      cellErrors: result.warnings ? mergeCellErrors(cellErrors, result.warnings) : cellErrors,
      ...reconcileAfterWrite(s, result.data, result.change.ops),
    })),
  );
  afterRenames(env, s, renames);
  return true;
}

type Editing = NonNullable<DataGridStoreState["editing"]>;
type Movement = { dx: number; dy: number };

/** Whether the open edit no longer sits on its row and column, so its draft would write another cell. */
function editAnchorStale(env: WriteEnv, s: DataGridStoreState, editing: Editing): boolean {
  // Resolve by rowId, so a view rebuild the remap missed discards the draft instead of writing another row.
  const dataRowIndex = env.ctx.rowIndexCache.resolve(s.data, s.getRowId).get(editing.rowId);
  return dataRowIndex === undefined || dataIndexAt(s, editing.coord.row) !== dataRowIndex ||
    s.visibleColumns[editing.coord.col]?.id !== editing.columnId;
}

/** The cursor after the commit: moved by `movement`, unless the user clicked away while validation was pending. */
function cursorAfterCommit(s: DataGridStoreState, editing: Editing, movement: Movement | undefined): Partial<DataGridStoreState> {
  const stale = s.activeCell !== null && (s.activeCell.row !== editing.coord.row || s.activeCell.col !== editing.coord.col);
  if (stale) return {};
  const nextActiveCell = movement
    ? {
        col: stepColumn(s, editing.coord.row, editing.coord.col, movement.dx),
        row: clampIndex(editing.coord.row + movement.dy, lastCursorRow(s)),
      }
    : editing.coord;
  return { activeCell: nextActiveCell, selection: selectCellOf(s, nextActiveCell) };
}

export function commitCellEditImpl(env: WriteEnv, value: unknown, movement?: Movement, { verdict, untouched = false }: { verdict?: ValidateResult | undefined; untouched?: boolean | undefined } = {}): void {
  const { get, set, ctx, endEditSession } = env;
  const s = get();
  const editing = s.editing;
  if (!editing || gestureRefusal(s)) return;
  if (editsSpareDraft(s, editing)) return commitSpareEdit(env, value, movement, { verdict, untouched });
  if (editAnchorStale(env, s, editing)) {
    const onEditCell = s.activeCell !== null && s.activeCell.row === editing.coord.row && s.activeCell.col === editing.coord.col;
    set({ editing: null, editingError: null, ...(onEditCell ? { activeCell: null } : {}) });
    return;
  }
  const result: ReturnType<typeof computeCommit> = untouched ? { noop: true } : computeCommit(s, editing.coord, value, verdict);
  if ("pending" in result) {
    void env.verdicts.holdCell(editing, result.pending, (settled) => get().editing?.session === editing.session && commitCellEditImpl(env, value, movement, { verdict: settled }));
    return;
  }
  const restoreSelection = cursorAfterCommit(s, editing, movement);
  if ("error" in result) {
    set({ editingError: result.error, editingRejectionCount: s.editingRejectionCount + 1 });
    emitAfterWrites(ctx, ["onEditRejected", () => s.onEditRejected?.(editCellOf(editing))]);
    return;
  }
  if ("noop" in result) {
    endEditSession(editing, () =>
      set({
        editing: null,
        editingError: null,
        ...restoreSelection,
        // an `validationMode: "warn"` re-commit of the same value still lands its flag
        ...(result.warnings ? { cellErrors: mergeCellErrors(s.cellErrors, result.warnings) } : {}),
      }),
    );
    emitAfterWrites(ctx, ["onEditEnd", () => s.onEditEnd?.(editEndOf(editing, { result: "commit" }))]);
    return;
  }
  ctx.rowIndexCache.rebaseUpdated(s.data, result.data, s.getRowId, [[editing.rowId, result.dataRowIndex]]);
  forgetDeferredRows(ctx);
  ctx.lastEmittedData = result.data;
  const renames = renamesOfWrite(env, s, result.data, [result.dataRowIndex]);
  const cellErrors = env.applyRowValidation(s, clearErrorsForOps(renames.cellErrors, result.change.ops), result.data, result.change.ops);
  writeThenEmit(ctx, s, { next: result.data, change: result.change }, () => {
    endEditSession(editing, () =>
      set(withRenames(s, renames, {
        data: result.data,
        editing: null,
        editingError: null,
        // warn rejections commit AND flag — merged after the auto-clear + validateRow verdict so the freshest signal wins
        cellErrors: result.warnings ? mergeCellErrors(cellErrors, result.warnings) : cellErrors,
        ...restoreSelection,
        ...reconcileAfterWrite(s, result.data, result.change.ops),
      })),
    );
    // Queued inside the write, so a throwing onDataChange cannot drop it.
    emitAfterWrites(ctx, ["onEditEnd", () => s.onEditEnd?.(editEndOf(editing, { result: "commit" }))]);
  });
  afterRenames(env, s, renames);
}
