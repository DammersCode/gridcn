import { clearErrorsForOps, mergeCellErrors, pruneCellErrors } from "./compute";
import { sourceRefusal } from "./write-refusal";
import { warnFlagsForOps } from "./commit";
import { noteOwnRows } from "./blank-columns";
import { idChangesOf, takenIdUpdates } from "./row-id-claims";
import { withMoveNeighbors } from "./move-neighbors";
import { withoutHiddenCheckedRows } from "./hidden-checked-rows";
import { applyChangeWith, firstIndexOfIds } from "../interaction/history";
import { forgetDeferredRows } from "./deferred-rows";
import { afterRenames, moveRenamed, withRenames } from "./row-id-swap";
import { followStaleRows } from "./server-stale";
import { followActiveRow } from "./follow-active-row";
import type { DataChange } from "../types";
import { rebuildRowOpView, rowsToValidate, UNVALIDATED_SOURCE, writeThenEmit, type WriteEnv } from "./data-write-core";
import type { CellErrorEntry, DataGridStoreState } from "./types";
declare const process: { env: { NODE_ENV?: string | undefined } };

/** Whether `next` differs from `prev`; applyChange keeps row references for untouched rows, so an all-skipped batch comes back element-identical. */
function rowsChanged(prev: readonly unknown[], next: readonly unknown[]): boolean {
  if (next.length !== prev.length) return true;
  for (let i = 0; i < next.length; i++) if (next[i] !== prev[i]) return true;
  return false;
}

/** The cell errors after `change`: its flags merged over the cleared map, pruned to the rows left, then the row verdicts unless the change is a server push. */
function changeCellErrors(env: WriteEnv, s: DataGridStoreState, change: DataChange<unknown>, { nextData, flags, base, validated }: { nextData: readonly unknown[]; flags: readonly CellErrorEntry[] | undefined; base: ReadonlyMap<string, string>; validated: DataChange<unknown>["ops"] }): ReadonlyMap<string, string> {
  const cleared = clearErrorsForOps(base, change.ops);
  const opFlags = change.source !== UNVALIDATED_SOURCE ? warnFlagsForOps(s, change.ops, nextData) : [];
  const allFlags = flags ? [...opFlags, ...flags] : opFlags;
  const pruned = pruneCellErrors(allFlags.length > 0 ? mergeCellErrors(cleared, allFlags) : cleared, nextData, s.getRowId);
  return change.source !== UNVALIDATED_SOURCE ? env.applyRowValidation(s, pruned, nextData, rowsToValidate(validated)) : pruned;
}

/** `[rowId, dataIndex]` of each row an update-only change wrote. */
function writtenRows(change: DataChange<unknown>, indexById: ReadonlyMap<string, number>): [string, number][] {
  return change.ops.flatMap((op): [string, number][] => {
    const index = indexById.get(op.rowId);
    return index === undefined ? [] : [[op.rowId, index]];
  });
}

export function commitChangeCore(env: WriteEnv, requested: DataChange<unknown>, flags?: readonly CellErrorEntry[], fillsBlankRows = false): void {
  const { get, set, ctx, followView, remapEditing, carryRows } = env;
  const s = get();
  const refusal = sourceRefusal(s, requested.source);
  if (refusal === "readOnly") return;
  if (refusal === "server-held") {
    if (process.env.NODE_ENV !== "production") env.warnGateOnce("held gesture source", `commitChange with source "${requested.source}" is refused while the server hook holds the rows of the previous spec; pass source "app" for a write from your code`);
    return;
  }
  if (requested.ops.length === 0) return;
  const idChanges = idChangesOf(s, requested.ops);
  const taken = takenIdUpdates(s, requested.ops, idChanges);
  if (taken.size > 0 && process.env.NODE_ENV !== "production") env.warnGateOnce("commitChange id taken", `commitChange: an update gives a row the id "${[...taken.values()][0]}" that another row holds, so that update was skipped`);
  const change = taken.size === 0 ? requested : { ...requested, ops: requested.ops.filter((_, opIndex) => !taken.has(opIndex)) };
  if (change.ops.length === 0) return;
  const movesRows = change.ops.some((op) => op.type !== "update");
  // peek, not resolve: an app, stream or history change keeps a cold index cold; a user source builds it in markChangedRows
  const warmIndex = movesRows ? null : ctx.rowIndexCache.peek(s.data);
  // the same scan applyChangeWith runs on a cold index, kept to find the written rows
  const indexById = movesRows ? null : (warmIndex ?? firstIndexOfIds(s.data, new Set(change.ops.map((op) => op.rowId)), s.getRowId));
  const nextData = applyChangeWith(s.data, change, s.getRowId, { indexById: indexById ?? undefined });
  followStaleRows(ctx, change.ops);
  if (!rowsChanged(s.data, nextData)) return;
  if (warmIndex) ctx.rowIndexCache.rebaseUpdated(s.data, nextData, s.getRowId, writtenRows(change, warmIndex));
  else ctx.rowIndexCache.invalidate();
  forgetDeferredRows(ctx);
  ctx.lastEmittedData = nextData;
  if (fillsBlankRows) noteOwnRows(nextData);
  const deleted = new Set(change.ops.flatMap((op) => (op.type === "delete" ? [op.rowId] : [])));
  const kept = idChanges.filter(({ opIndex, oldId }) => !taken.has(opIndex) && !deleted.has(oldId));
  // the change names each renamed row by its old id; its keyed state and its row verdicts move to the new one
  const renames = moveRenamed(env, s, kept, clearErrorsForOps(s.cellErrors, change.ops), change.source !== "rollback" && change.source !== "merge");
  env.pruneRowValidationKeys(nextData, s.getRowId);
  const newIdOf = new Map(kept.map(({ opIndex, newId }) => [requested.ops[opIndex], newId]));
  const written = newIdOf.size === 0 ? change : { ...change, ops: change.ops.map((op) => { const newId = newIdOf.get(op); return newId === undefined ? op : { ...op, rowId: newId }; }) };
  const cellErrors = changeCellErrors(env, s, written, { nextData, flags, base: renames.cellErrors, validated: fillsBlankRows ? written.ops.slice(-1) : written.ops });
  const view = rebuildRowOpView(s, nextData);
  // the view follows the open edit, the checks and the cursor by the new ids
  const r: DataGridStoreState = renames.renamed.length === 0 ? s : { ...s, ...renames.state };
  if (indexById) {
    writeThenEmit(ctx, s, { next: nextData, change }, () =>
      set(withRenames(s, renames, { data: nextData, cellErrors, ...view, ...followView(r, view.viewIndex, s.visibleColumns, nextData, s.getRowId, true), ...(renames.renamed.length > 0 ? { rowIdentityVersion: s.rowIdentityVersion + 1 } : {}) })),
    );
    afterRenames(env, s, renames);
    return;
  }
  const editRemap = remapEditing(r, view.viewIndex, s.visibleColumns, nextData, s.getRowId);
  const moved = followActiveRow(r, nextData, view.viewIndex);
  const followed = fillsBlankRows ? { ...moved, activeCell: s.activeCell, selection: { ...s.selection, rows: moved.selection.rows } } : moved;
  const carried = carryRows(r, { rows: s.selection.rows, viewIndex: view.viewIndex, data: nextData, getRowId: s.getRowId, sameRecords: false, visibleOnly: () => followed.selection.rows });
  const base = editRemap.selection ?? followed.selection;
  writeThenEmit(ctx, s, { next: nextData, change: withMoveNeighbors(change, nextData, s.getRowId) }, () =>
    set(withRenames(s, renames, {
      data: nextData,
      rowIdentityVersion: s.rowIdentityVersion + 1,
      cellErrors,
      ...followed,
      ...view,
      ...editRemap,
      selection: carried.rows === base.rows ? base : { ...base, rows: carried.rows },
      hiddenCheckedRowIds: withoutHiddenCheckedRows(
        carried.hiddenCheckedRowIds,
        change.ops.flatMap((op) => (op.type === "delete" ? [op.rowId] : [])),
      ),
      allMatching: carried.allMatching,
    })),
  );
  afterRenames(env, s, renames);
}
