import { clearErrorsForOps, mergeCellErrors, pruneCellErrors } from "./compute";
import { sourceRefusal } from "./write-refusal";
import { takenIdUpdates, warnFlagsForOps } from "./commit";
import { withMoveNeighbors } from "./move-neighbors";
import { withoutHiddenCheckedRows } from "./hidden-checked-rows";
import { applyChangeWith, firstIndexOfIds } from "../interaction/history";
import { forgetDeferredRows } from "./deferred-rows";
import { afterRenames, moveRenamed, renamesOfWrite, withRenames } from "./row-id-swap";
import { followStaleRows } from "./server-stale";
import { followActiveRow } from "./follow-active-row";
import type { DataChange, DataOp } from "../types";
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
function changeCellErrors(env: WriteEnv, s: DataGridStoreState, change: DataChange<unknown>, { nextData, flags, base }: { nextData: readonly unknown[]; flags: readonly CellErrorEntry[] | undefined; base: ReadonlyMap<string, string> }): ReadonlyMap<string, string> {
  const cleared = clearErrorsForOps(base, change.ops);
  const opFlags = change.source !== UNVALIDATED_SOURCE ? warnFlagsForOps(s, change.ops, nextData) : [];
  const allFlags = flags ? [...opFlags, ...flags] : opFlags;
  const pruned = pruneCellErrors(allFlags.length > 0 ? mergeCellErrors(cleared, allFlags) : cleared, nextData, s.getRowId);
  return change.source !== UNVALIDATED_SOURCE ? env.applyRowValidation(s, pruned, nextData, rowsToValidate(change.ops)) : pruned;
}

/** `[rowId, dataIndex]` of each row an update-only change wrote. */
function writtenRows(change: DataChange<unknown>, indexById: ReadonlyMap<string, number>): [string, number][] {
  return change.ops.flatMap((op): [string, number][] => {
    const index = indexById.get(op.rowId);
    return index === undefined ? [] : [[op.rowId, index]];
  });
}

/** `[oldId, newId]` of each update of a change that moves rows that gives its row a new id; the change names each row by its id before the write. */
function renamesOfOps(s: DataGridStoreState, ops: readonly DataOp<unknown>[]): { oldId: string; newId: string }[] {
  if (!ops.some((op) => op.type === "update")) return [];
  const indexById = s.dataWrite.rowIndexCache.resolve(s.data, s.getRowId);
  return ops.flatMap((op) => {
    const index = op.type === "update" ? indexById.get(op.rowId) : undefined;
    const newId = index === undefined ? op.rowId : s.getRowId(op.row, index);
    return newId === op.rowId ? [] : [{ oldId: op.rowId, newId }];
  });
}

export function commitChangeCore(env: WriteEnv, requested: DataChange<unknown>, flags?: readonly CellErrorEntry[]): void {
  const { get, set, ctx, followView, remapEditing, carryRows } = env;
  const s = get();
  const refusal = sourceRefusal(s, requested.source);
  if (refusal === "readOnly") return;
  if (refusal === "server-held") {
    if (process.env.NODE_ENV !== "production") env.warnGateOnce("held gesture source", `commitChange with source "${requested.source}" is refused while the server hook holds the rows of the previous spec; pass source "app" for a write from your code`);
    return;
  }
  if (requested.ops.length === 0) return;
  const taken = takenIdUpdates(s, requested.ops);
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
  env.pruneRowValidationKeys(nextData, s.getRowId);
  const saves = change.source !== "rollback" && change.source !== "merge";
  const renames = indexById ? renamesOfWrite(env, s, nextData, writtenRows(change, indexById).map(([, index]) => index), clearErrorsForOps(s.cellErrors, change.ops), saves) : moveRenamed(env, s, renamesOfOps(s, change.ops), clearErrorsForOps(s.cellErrors, change.ops), saves);
  const cellErrors = changeCellErrors(env, s, change, { nextData, flags, base: renames.cellErrors });
  const view = rebuildRowOpView(s, nextData);
  if (indexById) {
    writeThenEmit(ctx, s, { next: nextData, change }, () =>
      set(withRenames(s, renames, { data: nextData, cellErrors, ...view, ...followView(s, view.viewIndex, s.visibleColumns, nextData, s.getRowId, true) })),
    );
    afterRenames(env, s, renames);
    return;
  }
  const editRemap = remapEditing(s, view.viewIndex, s.visibleColumns, nextData, s.getRowId);
  const followed = followActiveRow(s, nextData, view.viewIndex);
  const carried = carryRows(s, { rows: s.selection.rows, viewIndex: view.viewIndex, data: nextData, getRowId: s.getRowId, sameRecords: false, visibleOnly: () => followed.selection.rows });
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
