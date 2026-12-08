import type { Dispatch, SetStateAction } from "react";
import type { DataGridApi } from "@/registry/default/blocks/data-grid/data-grid";
import { type GateRun, type GateTracker, dataIndexOf, fullViewOf, pageStartOf, reportCallbackError, warnDevOnce } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { isRecord } from "@/registry/default/blocks/data-grid/data-grid-sdk-shared";
import { withPayloadSignal } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { parseReturnedPatches, planReplace, resolveReplaceLimit, type ReplacePlan } from "./plan-replace";
import type { PanelOptions, PanelStore } from "./find-replace-panel";
// file-local declaration, so the literal below typechecks in consumers without @types/node
declare const process: { env: { NODE_ENV?: string | undefined } };

export type Status = { kind: "replaced"; replaced: number; skipped: number; more: boolean; closedParents: boolean } | { kind: "validating" } | { kind: "cancelled" } | null;

type GridState = ReturnType<DataGridApi<unknown>["store"]["getState"]>;
type CellRef = { rowId: string; columnId: string };
type SearchOptions = GridState["searchOptions"];

/** The panel's render-time values a replace reads; built each render, like the closures it replaces. */
export type ReplaceCtx = {
  api: DataGridApi<unknown>;
  panelStore: PanelStore;
  find: string;
  replacement: string;
  searchOptions: SearchOptions;
  cursor: number;
  replacedRef: { current: Map<string, Set<string>> };
  applyTokenRef: { current: number };
  hookRunRef: { current: GateRun | null };
  gates: GateTracker;
  abortHook: () => void;
  setStatus: Dispatch<SetStateAction<Status>>;
  runSearch: (text: string, options: SearchOptions) => void;
  goTo: (index: number) => void;
};

type ReplaceJob = { only: CellRef | undefined; nextIndex: number; replacedAt: CellRef | null; closedParents: boolean; replaced: Map<string, Set<string>> };

/** True when a row the plan writes is gone or is another object since the plan was built. */
function patchedRowsChanged(before: { data: readonly unknown[]; getRowId: (row: unknown, index: number) => string }, after: { data: readonly unknown[]; getRowId: (row: unknown, index: number) => string }, plan: ReplacePlan): boolean {
  const ids = new Set(plan.patches.map((patch) => patch.rowId));
  const rowsBefore = new Map<string, unknown>();
  before.data.forEach((row, index) => {
    if (row === undefined) return;
    const id = before.getRowId(row, index);
    if (ids.has(id)) rowsBefore.set(id, row);
  });
  let seen = 0;
  for (let index = 0; index < after.data.length; index++) {
    const row = after.data[index];
    if (row === undefined) continue;
    const id = after.getRowId(row, index);
    if (!rowsBefore.has(id)) continue;
    seen++;
    if (rowsBefore.get(id) !== row) return true;
  }
  return seen < rowsBefore.size;
}

/** Writes `patches` as one replace; `undefined` when a callback of the write threw, which goes to `reportError`. */
function writeReplace<T>(updateCells: (patches: ReplacePlan["patches"], options: { source: "replace"; reorder: "defer" }) => T, patches: ReplacePlan["patches"]): T | undefined {
  try {
    return updateCells(patches, { source: "replace", reorder: "defer" });
  } catch (error) {
    reportCallbackError("a callback threw during the replace, so the replace is cancelled:", error);
    return undefined;
  }
}

function isUsablePlan(plan: unknown, limit: number): plan is ReplacePlan {
  if (!isRecord(plan)) return false;
  const patches = plan["patches"];
  if (!Array.isArray(patches) || patches.length > limit) return false;
  return patches.every((patch: unknown) => isRecord(patch) && typeof patch["rowId"] === "string" && typeof patch["columnId"] === "string");
}

function refOfIndex(s: GridState, index: number): CellRef | null {
  const match = s.searchMatches[index];
  if (!match) return null;
  const dataIndex = dataIndexOf(fullViewOf(s.viewIndex), match.row);
  const row = dataIndex === undefined ? undefined : s.data[dataIndex];
  if (dataIndex === undefined || row === undefined) return null;
  return { rowId: s.getRowId(row, dataIndex), columnId: match.columnId };
}

/** The hit under the active cell, else the hit at `cursor`. */
export function refOfMatch(s: GridState, cursor: number): { ref: CellRef; index: number } | null {
  const active = s.activeCell;
  const activeColumnId = active ? s.visibleColumns[active.col]?.id : undefined;
  const start = pageStartOf(s.viewIndex);
  const activeIndex = active ? s.searchMatches.findIndex((m) => m.row === active.row + start && m.columnId === activeColumnId) : -1;
  const index = activeIndex === -1 ? cursor : activeIndex;
  const ref = refOfIndex(s, index);
  return ref ? { ref, index } : null;
}

function nextHitAfter(after: GridState, replacedAt: CellRef | null, nextIndex: number): number {
  const columnOrder = (columnId: string) => after.visibleColumns.findIndex((c) => c.id === columnId);
  const afterView = fullViewOf(after.viewIndex);
  const replacedRow = replacedAt ? afterView.findIndex((_, viewRow) => {
    const dataIndex = dataIndexOf(afterView, viewRow);
    const row = dataIndex === undefined ? undefined : after.data[dataIndex];
    return dataIndex !== undefined && row !== undefined && after.getRowId(row, dataIndex) === replacedAt.rowId;
  }) : -1;
  const next =
    replacedAt && replacedRow !== -1
      ? after.searchMatches.findIndex((m) => m.row > replacedRow || (m.row === replacedRow && columnOrder(m.columnId) > columnOrder(replacedAt.columnId)))
      : nextIndex;
  return next === -1 ? 0 : next;
}

function finishReplace(ctx: ReplaceCtx, job: ReplaceJob, finalPlan: ReplacePlan, settled: { applied: number; skipped: readonly unknown[] } | null): void {
  const { only, replaced } = job;
  // a dropped or failed write wrote nothing, so the next Replace All plans its cells again
  const wrote = settled === null ? finalPlan.patches.length === 0 : settled.applied > 0 || settled.skipped.length > 0;
  if (!only && finalPlan.remaining && wrote) for (const { rowId, columnId } of finalPlan.patches) replaced.set(rowId, (replaced.get(rowId) ?? new Set()).add(columnId));
  ctx.setStatus({
    kind: "replaced",
    replaced: settled?.applied ?? 0,
    skipped: finalPlan.skipped.length + (settled?.skipped.length ?? 0),
    more: finalPlan.remaining,
    closedParents: job.closedParents,
  });
  ctx.runSearch(ctx.find, ctx.searchOptions);
  if (only) ctx.goTo(nextHitAfter(ctx.api.store.getState(), job.replacedAt, job.nextIndex));
}

function runPlan(ctx: ReplaceCtx, job: ReplaceJob, finalPlan: ReplacePlan): void {
  if (!job.only && !finalPlan.remaining) job.replaced.clear();
  const verdict = finalPlan.patches.length === 0 ? null : writeReplace(ctx.api.actions.updateCells, finalPlan.patches);
  if (verdict === undefined) {
    ctx.setStatus({ kind: "cancelled" });
    return;
  }
  const token = ++ctx.applyTokenRef.current;
  const finish = (settled: { applied: number; skipped: readonly unknown[] } | null) => finishReplace(ctx, job, finalPlan, settled);
  if (verdict?.pending) {
    ctx.setStatus({ kind: "validating" });
    void verdict.settled?.then(
      (settled) => {
        if (token === ctx.applyTokenRef.current) finish(settled);
      },
      () => {
        if (token === ctx.applyTokenRef.current) finish(null);
      },
    );
    return;
  }
  finish(verdict);
}

/** The plan `processReplace` returned, checked against the grid now; `null` cancels the replace. */
function acceptProcessed(latest: GridState, before: GridState, result: ReplacePlan | false, limit: number): ReplacePlan | null {
  if (latest.readOnly || latest.serverHeld || latest.editing !== null || result === false) return null;
  if (!isUsablePlan(result, limit)) {
    if (process.env.NODE_ENV !== "production") warnDevOnce("processReplace returned no plan or more patches than replaceAllLimit; the replace is cancelled. Return a plan with at most replaceAllLimit patches, or false", "[data-grid-find-replace]");
    return null;
  }
  if (latest.data !== before.data && patchedRowsChanged(before, latest, result)) return null;
  const visible = new Set(latest.visibleColumns.map((column) => column.id));
  const hidden = result.patches.filter((patch) => !visible.has(patch.columnId));
  const skipped = [...(Array.isArray(result.skipped) ? result.skipped : []), ...hidden.map(({ rowId, columnId }) => ({ ref: { rowId, columnId }, reason: "hidden" as const }))];
  const shown = hidden.length > 0 ? result.patches.filter((patch) => visible.has(patch.columnId)) : result.patches;
  const parsed = parseReturnedPatches(latest, shown);
  return { patches: parsed.patches, skipped: [...skipped, ...parsed.skipped], remaining: result.remaining === true };
}

type Processing = { job: ReplaceJob; plan: ReplacePlan; before: GridState; processReplace: NonNullable<PanelOptions["processReplace"]> };

function runProcessReplace(ctx: ReplaceCtx, { job, plan, before, processReplace }: Processing): void {
  const { gates, applyTokenRef } = ctx;
  ctx.abortHook();
  const hookRun = gates.begin("processReplace", (now) => now.readOnly || now.serverHeld || now.editing !== null);
  ctx.hookRunRef.current = hookRun;
  const hookToken = ++applyTokenRef.current;
  ctx.setStatus({ kind: "validating" });
  const limit = resolveReplaceLimit(ctx.panelStore.getOptions().replaceAllLimit);
  const current = () => hookToken === applyTokenRef.current && !hookRun.aborted;
  hookRun.signal.addEventListener("abort", () => {
    if (hookToken === applyTokenRef.current) ctx.setStatus({ kind: "cancelled" });
  });
  gates.hold(hookRun);
  void Promise.resolve()
    .then(() => {
      const gate = { signal: hookRun.signal };
      return processReplace(withPayloadSignal({ plan }, gate), gate);
    })
    .then(
      (result) => {
        gates.settle(hookRun);
        if (!current()) return;
        const accepted = acceptProcessed(ctx.api.store.getState(), before, result, limit);
        if (accepted === null) ctx.setStatus({ kind: "cancelled" });
        else runPlan(ctx, job, accepted);
      },
      (error: unknown) => {
        gates.settle(hookRun);
        if (!current()) return;
        reportCallbackError("processReplace threw, so the replace is cancelled:", error);
        ctx.setStatus({ kind: "cancelled" });
      },
    )
    .catch((error: unknown) => {
      reportCallbackError("a callback threw during the replace, so the replace is cancelled:", error);
      if (hookToken === applyTokenRef.current) ctx.setStatus({ kind: "cancelled" });
    });
}

/** Replaces the hit `only`, or every hit when `only` is `undefined`, through `processReplace` when the panel has one. */
export function applyReplace(ctx: ReplaceCtx, only: CellRef | undefined, nextIndex = ctx.cursor): void {
  const s = ctx.api.store.getState();
  if (s.readOnly || s.serverHeld || s.editing !== null || ctx.find.trim() === "") return;
  const replaced = ctx.replacedRef.current;
  const replacedAt = only ? refOfIndex(s, nextIndex) : null;
  const skip = only ? undefined : (ref: CellRef) => replaced.get(ref.rowId)?.has(ref.columnId) === true;
  const closedParents = !only && s.searchMatches.some((match) => match.row < 0);
  const plan = planReplace(s, ctx.find, ctx.replacement, { ...ctx.panelStore.getOptions(), ...ctx.searchOptions, only, skip });
  const job: ReplaceJob = { only, nextIndex, replacedAt, closedParents, replaced };
  const processReplace = ctx.panelStore.getOptions().processReplace;
  if (!processReplace) {
    runPlan(ctx, job, plan);
    return;
  }
  runProcessReplace(ctx, { job, plan, before: s, processReplace });
}
