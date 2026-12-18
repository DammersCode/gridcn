import { computeSearchMatches, pageStartOf } from "./compute";
import { viewFiltersOf } from "./view-filters";
import { planBlockMove, planShiftMove, predictBlockTarget, type RowMovePlan } from "../rows/plan-row-moves";
import { forgetDeferredRows } from "./deferred-rows";
import { remapSelectionRows } from "../selection";
import { treeViewActive } from "./group-patch";
import { nextAnnouncement } from "./announcements";
import { at as itemAt } from "../lib/typed";
import type { DataOp } from "../types";
import { OK, serverOwnsGroups, skippedBy, warnViewIndexIds, writeThenEmit, type WriteEnv } from "./data-write-core";
import { gestureRefusal, type WriteRefusalReason } from "./write-refusal";
import { viewRowOfDataIndex } from "./row-index";
import type { DataGridLabels } from "../labels";
import type { DataGridStoreState, MoveRowsTarget, RowActionResult } from "./types";
declare const process: { env: { NODE_ENV?: string | undefined } };

type FilterInputs = Pick<DataGridStoreState, "filterMode" | "filterJoin" | "searchMode" | "searchText" | "searchOptions" | "columns" | "hiddenColumns" | "groupBy" | "pivotColumnIds">;
const FILTER_INPUTS = ["filterMode", "filterJoin", "searchMode", "searchText", "searchOptions", "columns", "hiddenColumns", "groupBy", "pivotColumnIds"] as const satisfies readonly (keyof FilterInputs)[];
const viewFilteredCache = new WeakMap<DataGridStoreState["filterState"], { inputs: FilterInputs; filtered: boolean }>();

/** Whether a filter or a narrowing search orders the view; the answer holds while every input keeps its identity, so the drag handle selector allocates nothing on an unrelated write. */
function viewFiltered(s: DataGridStoreState): boolean {
  const hit = viewFilteredCache.get(s.filterState);
  if (hit) {
    let same = true;
    for (const key of FILTER_INPUTS) if (hit.inputs[key] !== s[key]) same = false;
    if (same) return hit.filtered;
  }
  const { filterMode, filterJoin, searchMode, searchText, searchOptions, columns, hiddenColumns, groupBy, pivotColumnIds } = s;
  const filtered = viewFiltersOf(s).length > 0;
  viewFilteredCache.set(s.filterState, { inputs: { filterMode, filterJoin, searchMode, searchText, searchOptions, columns, hiddenColumns, groupBy, pivotColumnIds }, filtered });
  return filtered;
}

export type ViewOrderBlock = "server-groups" | "view-ordered";
/** Why a row move does nothing before it plans. */
export type RowMoveBlock = WriteRefusalReason | ViewOrderBlock | "unloaded-rows";

function viewOrderBlock(s: DataGridStoreState, warn?: (key: string, message: string) => void): ViewOrderBlock | null {
  if (serverOwnsGroups(s)) return "server-groups";
  if (treeViewActive(s)) {
    if (process.env.NODE_ENV !== "production") warn?.("reorder tree", "a row move is a no-op in a tree: getParentId sets the nesting and the order of data sets the order of siblings. To move a row, change its parent field, or reorder data.");
    return "view-ordered";
  }
  if (s.groupLayout !== null) {
    if (process.env.NODE_ENV !== "production") warn?.("reorder groups", "a row move is a no-op while groupBy groups the rows (the groups own the view order)");
    return "view-ordered";
  }
  // A server sort owns the order too: the next fetch would put the moved rows back.
  if (s.sortState.length > 0 || viewFiltered(s)) {
    if (process.env.NODE_ENV !== "production") warn?.("reorder view-ordered", "a row move is a no-op while a sort or filter is active (the view order is owned by them)");
    return "view-ordered";
  }
  return null;
}

export type HandleMoveBlock = "readOnly" | ViewOrderBlock;

/** The move block the drag handle shows. It leaves out `server-held`, which flips on every spec change, and unloaded rows, which take a scan of `data`. */
export const handleMoveBlock = (s: DataGridStoreState): HandleMoveBlock | null => (s.readOnly ? "readOnly" : viewOrderBlock(s));

/** The label that tells why a row move did nothing. */
export function rowMoveBlockText(labels: DataGridLabels, block: RowMoveBlock): string {
  switch (block) {
    case "readOnly":
      return labels.markers.moveBlockedReadOnly;
    case "server-held":
      return labels.grid.writeHeld;
    case "server-groups":
      return labels.markers.moveBlockedServerGroups;
    case "view-ordered":
      return labels.markers.moveBlockedViewOrdered;
    case "unloaded-rows":
      return labels.markers.moveBlockedUnloadedRows;
  }
}

function moveBlockedReason(env: WriteEnv, s: DataGridStoreState): RowMoveBlock | null {
  const block = gestureRefusal(s) ?? viewOrderBlock(s, env.warnGateOnce);
  if (block) return block;
  for (let i = 0; i < s.data.length; i++) {
    // Indexed access sees sparse holes; a reorder would shift scroll mode's in-flight block bookkeeping.
    if (s.data[i] === undefined) {
      if (process.env.NODE_ENV !== "production") env.warnGateOnce("reorder unloaded rows", "a row move is a no-op while rows are still unloaded (scroll mode): load the range first");
      return "unloaded-rows";
    }
  }
  return null;
}

/** Reports a blocked move; without `onRowActionSkipped`, the live region reads why. */
function skipBlockedMove(env: WriteEnv, block: RowMoveBlock): RowActionResult {
  const s = env.get();
  if (!s.onRowActionSkipped) env.set({ liveAnnouncement: nextAnnouncement(s.liveAnnouncement, "rowMoveSkipped", 0, false, rowMoveBlockText(s.labels, block)) });
  return skippedBy(env, "moveRows", block);
}

/** The rows a move plans over: the shown page on a paged grid, else every data row. */
const movableRowCount = (s: DataGridStoreState): number => (s.pageSize === null ? s.data.length : s.viewIndex.length);

/** Positions count the rows a move plans over, like the row numbers on screen: page rows on a paged grid. */
function announceRowMove(s: DataGridStoreState, plan: RowMovePlan): string {
  const { markers } = s.labels;
  const total = movableRowCount(s);
  return plan.sources.length === 1
    ? markers.reorderAnnouncement(itemAt(plan.sources, 0) + 1, itemAt(plan.targets, 0) + 1, total)
    : markers.reorderRowsAnnouncement(plan.sources.length, itemAt(plan.targets, 0) + 1, total);
}

function toDataPlan(viewPlan: RowMovePlan, pageStart: number, count: number): RowMovePlan {
  if (pageStart === 0 && viewPlan.newIndexOf.length === count) return viewPlan;
  const newIndexOf = new Int32Array(count);
  for (let i = 0; i < count; i++) newIndexOf[i] = i;
  viewPlan.newIndexOf.forEach((after, before) => {
    newIndexOf[before + pageStart] = after + pageStart;
  });
  const offset = (row: number) => row + pageStart;
  return { sources: viewPlan.sources.map(offset), targets: viewPlan.targets.map(offset), newIndexOf };
}

/** One `move` operation per moved row of `plan`, with the ids of its new neighbors. */
function moveOpsOf(s: DataGridStoreState, plan: RowMovePlan, nextData: readonly unknown[]): DataOp<unknown>[] {
  const { data, getRowId } = s;
  const neighborId = (index: number): string | undefined => (nextData[index] === undefined ? undefined : getRowId(nextData[index], index));
  return plan.sources.map<DataOp<unknown>>((from, i) => {
    const to = itemAt(plan.targets, i);
    const beforeRowId = neighborId(to + 1);
    const afterRowId = neighborId(to - 1);
    return {
      type: "move",
      rowId: getRowId(itemAt(data, from), from),
      row: itemAt(data, from),
      from,
      to,
      ...(beforeRowId !== undefined && { beforeRowId }),
      ...(afterRowId !== undefined && { afterRowId }),
    };
  });
}

/** Applies a plan over view rows as one write: one `move` operation per moved row, one emit, one permutation for the selection. Unsorted and unfiltered, view rows equal data indices offset by the page start. */
function applyRowMoves(env: WriteEnv, s: DataGridStoreState, viewPlan: RowMovePlan | null): RowActionResult {
  const { set, ctx, remapEditing } = env;
  if (!viewPlan) return skippedBy(env, "moveRows", "nothing-to-do");
  const { data, getRowId } = s;
  const plan = toDataPlan(viewPlan, pageStartOf(s.viewIndex), data.length);
  const nextData = new Array<unknown>(data.length);
  for (let i = 0; i < data.length; i++) nextData[itemAt(plan.newIndexOf, i)] = data[i];
  const ops = moveOpsOf(s, plan, nextData);
  ctx.rowIndexCache.invalidate();
  forgetDeferredRows(ctx);
  ctx.lastEmittedData = nextData;
  const editRemap = remapEditing(s, s.viewIndex, s.visibleColumns, nextData, getRowId);
  const follow = (row: number) => viewPlan.newIndexOf[row] ?? row;
  const announcement = announceRowMove(s, viewPlan);
  const movedCount = plan.sources.length;
  writeThenEmit(ctx, s, { next: nextData, change: { source: "row-operation", ops } }, () =>
    set({
      data: nextData,
      rowIdentityVersion: s.rowIdentityVersion + 1,
      selection: remapSelectionRows(s.selection, viewPlan.newIndexOf),
      activeCell: s.activeCell ? { ...s.activeCell, row: follow(s.activeCell.row) } : null,
      lastHighlightedRow: s.lastHighlightedRow === null ? null : follow(s.lastHighlightedRow),
      rowMoveAnnouncement: announcement,
      liveAnnouncement: nextAnnouncement(s.liveAnnouncement, "rowMove", movedCount),
      ...computeSearchMatches(s, { data: nextData }),
      ...editRemap,
    }),
  );
  return OK;
}

export function moveRowsAtImpl(env: WriteEnv, rows: number | readonly number[], to: number): RowActionResult {
  const s = env.get();
  const blocked = moveBlockedReason(env, s);
  if (blocked) return skipBlockedMove(env, blocked);
  return applyRowMoves(env, s, planBlockMove(movableRowCount(s), typeof rows === "number" ? [rows] : rows, to));
}

export function moveRowsByImpl(env: WriteEnv, rows: readonly number[], delta: number): RowActionResult {
  const s = env.get();
  const blocked = moveBlockedReason(env, s);
  if (blocked) return skipBlockedMove(env, blocked);
  return applyRowMoves(env, s, planShiftMove(movableRowCount(s), rows, delta));
}

export function moveRowsImpl(env: WriteEnv, rowIds: readonly string[], target: MoveRowsTarget): RowActionResult {
  const s = env.get();
  const blocked = moveBlockedReason(env, s);
  if (blocked) return skipBlockedMove(env, blocked);
  warnViewIndexIds(env.ctx, rowIds, "moveRows");
  const anchorId = "beforeRowId" in target ? target.beforeRowId : target.afterRowId;
  const indexById = env.ctx.rowIndexCache.resolveMany(s.data, s.getRowId, [...rowIds, anchorId]);
  // Unsorted and unfiltered, only a row off the shown page has no view row; it counts as unknown.
  const viewRowOf = (rowId: string): number => {
    const dataIndex = indexById.get(rowId);
    return dataIndex === undefined ? -1 : viewRowOfDataIndex(s.viewIndex, dataIndex);
  };
  const over = viewRowOf(anchorId);
  const rows = [...new Set(rowIds.map(viewRowOf))].filter((row) => row >= 0);
  if (over < 0 || rows.length === 0) return skippedBy(env, "moveRows", "nothing-to-do");
  const position = "beforeRowId" in target ? "before" : "after";
  return applyRowMoves(env, s, planBlockMove(movableRowCount(s), rows, predictBlockTarget(rows, over, position)));
}
