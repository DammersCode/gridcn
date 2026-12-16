import type { DataChange, RowRange } from "@/registry/default/blocks/data-grid/data-grid";
import { blockOf, evictBlock, type GroupStore, type RowsList } from "./group-lists";
import type { FetchReason } from "./read-answer";
import { groupListsAbove, groupSaveScope } from "./group-save-scope";
import type { SaveRefreshReportOf } from "./save-refresh";
import { reopenFailedParents, startRefresh, treeSaveLists } from "./tree-lists";
import { abortAll, idOf, publish, pump, pumpSoon, schedulePublish, seedStore, syncError, wantedBlocks, type GroupApi, type GroupEnv } from "./group-engine";
// file-local declaration, so the literal below typechecks in consumers without @types/node
declare const process: { env: { NODE_ENV?: string | undefined } };

function reset<TData, TCursor>(env: GroupEnv<TData, TCursor>) {
  const engine = env.getEngine();
  abortAll(env);
  if (engine.pumpTimer !== null) clearTimeout(engine.pumpTimer);
  engine.pumpTimer = null;
  engine.cancelFrame?.();
  engine.cancelFrame = null;
  const saving = env.guard.protectedRows();
  if (engine.store && saving) {
    for (const list of engine.store.lists.values()) {
      if (list.kind !== "rows") continue;
      list.entries.forEach((row, offset) => row !== undefined && saving.has(idOf(env, row, offset)) && engine.displaced.set(idOf(env, row, offset), row));
    }
  }
  engine.store = null;
  engine.view = null;
  engine.idIndex = null;
  engine.failed.clear();
  engine.stale.clear();
  engine.landed = [];
  engine.reason = "load";
  env.guard.pruneSaves(null);
  env.setError(null);
}

function staleGroupBlocks<TData, TCursor>(env: GroupEnv<TData, TCursor>) {
  const engine = env.getEngine();
  if (!engine.store) return;
  for (const list of engine.store.lists.values()) if (list.kind === "groups") for (const block of list.blocks.keys()) engine.stale.add(`${list.id}|${block}`);
  pump(env);
}

function refreshForSaves<TData, TCursor>(env: GroupEnv<TData, TCursor>, report: SaveRefreshReportOf<TData>) {
  if (!env.live.current.active) return void env.specState.refreshElsewhere?.();
  const engine = env.getEngine();
  const store = engine.store;
  const total = report.saved + report.rejected + report.failed;
  const scope = report.rejected + report.failed > 0 || total > report.changes.length ? "all" : groupSaveScope(report.changes, env.live.current.spec);
  if (!store || scope === "all") return refreshFor(env, "save");
  if (!store.tree && scope === "none") return;
  const index = engine.idIndex ?? indexRows(store, (row: TData, index: number) => idOf(env, row, index));
  engine.idIndex = index;
  const lists = store.tree ? treeSaveLists(report.changes, index, (row, rowId) => env.live.current.options.getParentId?.(row, index.get(rowId)?.offset ?? 0) || null) : groupListsAbove(scope, index);
  if (lists === "all") return refreshFor(env, "save");
  engine.reason = "save";
  for (const id of lists) for (const block of store.lists.get(id)?.blocks.keys() ?? []) engine.stale.add(`${id}|${block}`);
  pump(env);
}

function refreshFor<TData, TCursor>(env: GroupEnv<TData, TCursor>, reason: FetchReason) {
  // While the flat engine answers the spec, a save settling here refreshes that engine.
  if (!env.live.current.active) return void env.specState.refreshElsewhere?.();
  const engine = env.getEngine();
  env.cancelReshape();
  env.restartClock();
  engine.reason = reason;
  abortAll(env);
  engine.failed.clear();
  engine.stale.clear();
  syncError(env);
  const store = engine.store;
  if (store) {
    if (store.pivot) store.pivot = { ...store.pivot, pending: true };
    const keep = wantedBlocks(env, store);
    for (const list of store.lists.values()) {
      startRefresh(list, keep);
      // An empty child list is stale after a refresh, so the parent's hasChildren answer counts again.
      if (store.tree && list.parentId !== undefined && list.count === 0 && store.lists.delete(list.id)) continue;
      for (const block of Array.from(list.blocks.keys())) {
        const key = `${list.id}|${block}`;
        if (list.kind === "groups" || keep.has(key)) engine.stale.add(key);
        else evictBlock(store, list, block);
      }
    }
    engine.idIndex = null;
  }
  pump(env);
  schedulePublish(env);
}

function retryFailed<TData, TCursor>(env: GroupEnv<TData, TCursor>, listId?: string) {
  const engine = env.getEngine();
  const reopened = listId === undefined ? reopenFailedParents(env.live.current.expanded, engine.failed, env.live.current.isOpen) : null;
  if (reopened) env.live.current.setExpanded(reopened);
  for (const [key, failure] of engine.failed) if (listId === undefined || failure.listId === listId) engine.failed.delete(key);
  syncError(env);
  engine.reason = "retry";
  pump(env);
  schedulePublish(env);
}

function evictRange<TData, TCursor>(env: GroupEnv<TData, TCursor>, range: RowRange) {
  const engine = env.getEngine();
  const store = engine.store;
  const laid = engine.view;
  if (!store || !laid) return;
  for (let row = Math.max(0, range.start); row < Math.min(range.end, laid.data.length); row++) {
    const list = laid.owners[row];
    const offset = laid.offsets[row];
    if (list?.kind === "rows" && offset !== undefined) evictBlock(store, list, blockOf(offset, store.blockSize));
  }
  engine.idIndex = null;
  publish(env);
}

/** Writes the updates into the held view, and keeps a user write as the local copy that the answers of the new spec keep. */
function holdUpdates<TData, TCursor>(env: GroupEnv<TData, TCursor>, change: DataChange<TData>) {
  const engine = env.getEngine();
  const rowOf = env.guard.updateRowOf(change);
  const updates = new Map(change.ops.flatMap((op) => (op.type === "update" ? [[op.rowId, op] as const] : [])));
  if (updates.size === 0) return;
  if (change.source !== "stream") {
    for (const [id, op] of updates) {
      engine.displaced.set(id, op.row);
      engine.heldEdits.add(id);
    }
  }
  env.setView((prev) => {
    if (!prev.held) return prev;
    const groupRows = new Set(prev.slots.map((slot) => slot.viewRow));
    const data = prev.data.map((row, index) => {
      if (row === undefined || groupRows.has(index)) return row;
      const op = updates.get(idOf(env, row, index));
      return op ? (rowOf ? rowOf(op, row) : op.row) : row;
    });
    return { ...prev, data };
  });
}

function applyUpdates<TData, TCursor>(env: GroupEnv<TData, TCursor>, change: DataChange<TData>, next?: readonly TData[]) {
  const engine = env.getEngine();
  if (engine.holding) holdUpdates(env, change);
  const store = engine.store;
  if (!store) return;
  const index = engine.idIndex ?? indexRows(store, (row: TData, index: number) => idOf(env, row, index));
  engine.idIndex = index;
  const rowOf = env.guard.updateRowOf(change);
  let written = false;
  for (const op of change.ops) {
    if (op.type !== "update") {
      if (process.env.NODE_ENV !== "production") env.warn("rows-ignored", "an insert, delete, or move reached a grouped source and was ignored; the server places rows while the grid is grouped");
      continue;
    }
    const at = index.get(op.rowId);
    if (!at) continue;
    const prev = at.list.entries[at.offset];
    at.list.entries[at.offset] = rowOf && prev !== undefined ? rowOf(op, prev) : op.row;
    written = true;
  }
  if (written) publish(env, next);
  if (change.source === "stream" && change.ops.some((op) => op.type !== "update")) env.requestReshape("soon");
}

/** The steps of one render, bound to its environment. */
export function groupApiOf<TData, TCursor>(env: GroupEnv<TData, TCursor>): GroupApi<TData> {
  return {
    seedStore: () => seedStore(env),
    pump: () => pump(env),
    pumpSoon: (immediate) => pumpSoon(env, immediate),
    publish: () => publish(env),
    reset: () => reset(env),
    refreshFor: (reason) => refreshFor(env, reason),
    refreshForSaves: (report) => refreshForSaves(env, report),
    staleGroupBlocks: () => staleGroupBlocks(env),
    retry: (listId) => retryFailed(env, listId),
    applyUpdates: (change, next) => applyUpdates(env, change, next),
    evictRange: (range) => evictRange(env, range),
  };
}

function indexRows<TData>(store: GroupStore<TData>, idOf: (row: TData, index: number) => string) {
  const index = new Map<string, { list: RowsList<TData>; offset: number }>();
  for (const list of store.lists.values()) {
    if (list.kind !== "rows") continue;
    list.entries.forEach((row, offset) => {
      if (row !== undefined) index.set(idOf(row, offset), { list, offset });
    });
  }
  return index;
}
