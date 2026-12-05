import type { DataChange } from "@/registry/default/blocks/data-grid/data-grid";
import { cellComments } from "./comment-state";
import { callSafely, dispatchEvent, type EngineCtx } from "./comment-context";
import type { CommentEngine } from "./comment-engine";
import type { CellComment, OrphanedCommentsCtx } from "./types";

const MAX_BUSY_ROWS = 10_000;

type RowIdOf = { getRowId(row: unknown, index: number): string };

function swapRowIds(ctx: EngineCtx, next: readonly unknown[], change: DataChange<unknown>, rows: RowIdOf): void {
  const rowIndex = new Map<unknown, number>();
  next.forEach((row, i) => rowIndex.set(row, i));
  const map = new Map<string, string>();
  for (const op of change.ops) {
    if (op.type !== "update") continue;
    const index = rowIndex.get(op.row);
    if (index === undefined) continue;
    const newId = rows.getRowId(op.row, index);
    if (newId !== op.rowId) map.set(op.rowId, newId);
  }
  if (map.size === 0) return;
  const { busyRows, store } = ctx;
  for (const [oldId, newId] of map) if (busyRows.delete(oldId)) busyRows.add(newId);
  ctx.fetcher.remapRows(map);
  const open = store.ui.getState().open;
  dispatchEvent(ctx, { type: "idSwap", map });
  const swappedRowId = open ? map.get(open.rowId) : undefined;
  if (open && swappedRowId !== undefined) store.ui.setState({ open: { ...open, rowId: swappedRowId } });
}

/** Tracks inserted rows that are still saving and returns the deleted rows that hold comments. */
function trackRowOps(ctx: EngineCtx, change: DataChange<unknown>): string[] {
  const deleted: string[] = [];
  const { busyRows } = ctx;
  for (const op of change.ops) {
    if (op.type === "insert" && ctx.grid?.saveStatus(op.rowId) === "saving" && busyRows.size < MAX_BUSY_ROWS) busyRows.add(op.rowId);
    if (op.type !== "delete") continue;
    busyRows.delete(op.rowId);
    if (ctx.core.index.has(op.rowId)) deleted.push(op.rowId);
  }
  return deleted;
}

function reportOrphans(ctx: EngineCtx, deleted: string[], change: DataChange<unknown>): void {
  const { core } = ctx;
  const comments: CellComment[] = [];
  for (const rowId of deleted) {
    const columns = core.index.get(rowId);
    if (!columns) continue;
    for (const [columnId] of columns) for (const entry of cellComments(core, rowId, columnId)) comments.push(entry.comment);
  }
  if (comments.length === 0) return;
  const handler = ctx.optionsOf().onOrphanedComments;
  if (handler) {
    const ctxOut: OrphanedCommentsCtx = { comments, rowIds: deleted, source: change.source };
    callSafely(() => handler(ctxOut));
  }
}

export function observeDataChange(ctx: EngineCtx): CommentEngine["observeDataChange"] {
  return (next, change, rows) => {
    if (ctx.disposed) return;
    if (change.source === "id-swap") return swapRowIds(ctx, next, change, rows);
    const deleted = trackRowOps(ctx, change);
    if (deleted.length > 0) reportOrphans(ctx, deleted, change);
  };
}
