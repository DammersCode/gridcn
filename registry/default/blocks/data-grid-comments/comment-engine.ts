import { emitAddonError, reportCallbackError, type GridErrorInput } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import type { DataChange } from "@/registry/default/blocks/data-grid/data-grid";
import { confirmedSnapshot, MAX_REMOTE_BATCH, type DraftInput, type Emit } from "./comment-state";
import { callSafely, dispatchEvent, isBusy, labelsOf, refreshBounds, userState, type EngineBase, type EngineCtx } from "./comment-context";
import { createFetchScheduler, type FetchScheduler } from "./comment-fetch";
import { observeDataChange } from "./comment-observe";
import { createDraftActions, createWriteActions } from "./comment-writes";
import { authorLabelName } from "./default-gate";
import { createCommentStore, type CommentStore } from "./comment-store";
import { createWriteIdGenerator } from "./create-id";
import type { DataGridCommentsLabels, GridCommentsLabelLayer } from "./labels";
import type { ApplyRemoteVerdict, CellComment, CommentAuthor, CommentChange, CommentRejectedCtx, CommentRejectReason, UseDataGridCommentsOptions } from "./types";
import { resolveBounds, validateChange, type Bounds } from "./validate";
// file-local declaration, so the literal below typechecks in consumers without @types/node
declare const process: { env: { NODE_ENV?: string | undefined } };

const EXPIRE_INTERVAL_MS = 60_000;

/** What the engine needs to know about the grid it is mounted in; the Mount component supplies it. */
export type GridAdapter = {
  readOnly(): boolean;
  /** `"saving"` while the row's `onSave` promise is pending. */
  saveStatus(rowId: string): string | undefined;
  /** Scrolls to the cell, makes it active, and opens the popover once the cell renders; `false` for a hole, a filtered-out row, or a hidden column. */
  open(ref: { rowId: string; columnId: string }, by: "keyboard" | "pointer" | "menu"): boolean;
  /** The grid's locale and its `labels.comments` overrides. */
  gridLabels(): GridCommentsLabelLayer;
  /** Sends an operational failure to the grid's `onError`; without one, runs `fallback` or writes the development warning. */
  reportError?(input: GridErrorInput, fallback?: () => void): void;
};

/** The writer: none (anonymous), a valid user, or a present but invalid `currentUser`. */
export type CommentUserState = { kind: "anonymous" } | { kind: "user"; user: CommentAuthor } | { kind: "invalid" };

export type WriteResult =
  | { ok: true; settled: Promise<void> }
  | { ok: false; reason: CommentRejectReason | "pending" };

export type WriteBase = { version: number; writeId: string | undefined };

export type CommentEngine = {
  store: CommentStore;
  attachGrid(adapter: GridAdapter | null): () => void;
  bounds(): Bounds;
  applyRemote(changes: readonly CommentChange[]): ApplyRemoteVerdict;
  getComments(): readonly CellComment[];
  removeComments(rowIds: readonly string[]): number;
  refetch(rowIds?: readonly string[]): void;
  syncProp(next: readonly CellComment[]): void;
  create(input: { rowId: string; columnId: string; text: string }): Promise<WriteResult>;
  edit(id: string, text: string, base?: WriteBase): Promise<WriteResult>;
  remove(id: string, base?: WriteBase): Promise<WriteResult>;
  setResolved(id: string, resolved: boolean, base?: WriteBase): Promise<WriteResult>;
  retry(id: string, text?: string): Promise<WriteResult>;
  saveMine(id: string, text: string): Promise<WriteResult>;
  discard(id: string): void;
  setDraft(draft: DraftInput & { key?: string | undefined }): void;
  discardDraft(key: string): void;
  isRowBusy(rowId: string): boolean;
  fetchState(rowId: string): "idle" | "loading" | "failed" | "ready";
  retryFetch(rowId: string): void;
  observeDataChange(next: readonly unknown[], change: DataChange<unknown>, ctx: { getRowId(row: unknown, index: number): string }): void;
  kickFetch(): void;
  noteRowsRendered(rowIds: readonly string[]): void;
  currentUser(): CommentUserState;
  /** The comments labels: defaults, then the grid's locale and `labels.comments`, then the hook's `labels`. */
  labels(): DataGridCommentsLabels;
  /** Applies a function seed once after mount; a controlled engine ignores it. */
  seed(records: readonly CellComment[]): void;
  isDisposed(): boolean;
  openComments(ref: { rowId: string; columnId: string }, by?: "keyboard" | "pointer" | "menu"): boolean;
  start(): void;
  dispose(): void;
};

export type EngineConfig = {
  getOptions(): UseDataGridCommentsOptions;
  now?: (() => number) | undefined;
  initialComments?: readonly CellComment[] | undefined;
  controlled: boolean;
};

function createWarnOnce(): (key: string, message: string) => void {
  const warned = new Set<string>();
  return (key, message) => {
    if (process.env.NODE_ENV === "production" || warned.has(key)) return;
    warned.add(key);
    console.warn(`[data-grid-comments] ${message}`);
  };
}

function createEmitQueue(handle: (emit: Emit) => void): (emits: readonly Emit[]) => void {
  const queue: Emit[] = [];
  let firing = false;
  return (emits) => {
    queue.push(...emits);
    if (firing) return;
    firing = true;
    try {
      for (let emit = queue.shift(); emit !== undefined; emit = queue.shift()) handle(emit);
    } finally {
      firing = false;
    }
  };
}

function handleEmit(ctx: EngineCtx, emit: Emit): void {
  const o = ctx.optionsOf();
  switch (emit.t) {
    case "change": {
      noteRemoteAdded(ctx, emit);
      if (o.onCommentsChange) {
        const handler = o.onCommentsChange;
        const next = confirmedSnapshot(ctx.core);
        callSafely(() => handler(next, { changes: emit.changes, source: emit.source }));
      }
      return;
    }
    case "local":
      if (o.onCommentLocalChange) {
        const handler = o.onCommentLocalChange;
        callSafely(() => handler(emit.change));
      }
      return;
    case "rejected":
      if (o.onCommentRejected) {
        const handler = o.onCommentRejected;
        callSafely(() => handler(emit.ctx));
      } else reportSaveFailure(ctx, emit.ctx);
      return;
    case "refetch":
      ctx.fetcher.clearFailed(emit.rowIds);
      ctx.fetcher.schedule();
      return;
    case "warn":
      if (!(emit.unlessFetch && o.fetchComments)) ctx.warnOnce(emit.message, emit.message);
  }
}

function reportSaveFailure(ctx: EngineCtx, rejected: CommentRejectedCtx): void {
  // a save that fails after unmount has no grid to show it
  if (ctx.disposed) return;
  const failed = rejected.error !== undefined;
  const change = rejected.change;
  if (change === undefined) return;
  const { rowId, columnId } = change.kind === "delete" ? change : change.comment;
  const input: GridErrorInput = { code: "comments-save-failed", message: labelsOf(ctx).saveFailed, rowIds: [rowId], columnId, error: failed ? rejected.error : null };
  // a throw or a rejection of onCommentSave is a fault of the app, so it outlives production builds
  const fallback = failed ? () => reportCallbackError("onCommentSave failed, so the comment rolls back:", rejected.error, "[data-grid-comments]") : undefined;
  reportFailure(ctx, input, fallback);
}

/** Sends a failure to the `onError` of the comments, else through the grid adapter to the grid's `onError`. */
function reportFailure(ctx: EngineBase, input: GridErrorInput, fallback?: () => void): void {
  const { onError } = ctx.optionsOf();
  if (!onError && ctx.grid?.reportError) ctx.grid.reportError(input, fallback);
  else emitAddonError(onError, null, input, fallback);
}

function noteRemoteAdded(ctx: EngineCtx, emit: Extract<Emit, { t: "change" }>): void {
  if (emit.source !== "remote" && emit.source !== "fetch") return;
  const open = ctx.store.ui.getState().open;
  if (!open) return;
  for (const change of emit.changes) {
    if (change.kind !== "upsert") continue;
    const c = change.comment;
    if (c.rowId !== open.rowId || c.columnId !== open.columnId) continue;
    if (c.version !== 1) continue;
    const labels = labelsOf(ctx);
    ctx.store.announce(labels.announceAdded(authorLabelName(c.author, labels.unknownAuthor)));
    return;
  }
}

function applySeed(ctx: EngineCtx, records: readonly CellComment[]): void {
  if (records.length === 0) return;
  const { core } = ctx;
  dispatchEvent(ctx, { type: "propChange", next: records, now: 0 });
  if (!ctx.config.controlled) {
    core.propRaw = new Map();
    core.rawOf = new Map();
  }
  if (process.env.NODE_ENV !== "production" && core.dropped > 0) ctx.warnOnce("seed-dropped", `${core.dropped} seed record(s) were dropped (invalid or over a bound)`);
}

function createFetcher(ctx: EngineBase): FetchScheduler {
  const fetcher = createFetchScheduler({
    store: ctx.store,
    controlled: ctx.config.controlled,
    now: ctx.now,
    optionsOf: ctx.optionsOf,
    dispatch: (event) => dispatchEvent(ctx, event),
    refreshBounds: () => refreshBounds(ctx),
    isBusy: (rowId) => isBusy(ctx, rowId),
    isDisposed: () => ctx.disposed,
    warn: ctx.warnOnce,
    callSafely,
    reportFetchError: (rowIds, error) => {
      if (!ctx.optionsOf().onError && !ctx.grid?.reportError) return;
      reportFailure(ctx, { code: "comments-load-failed", message: labelsOf(ctx).loadFailed, rowIds, error, retry: () => {
        for (const rowId of rowIds) fetcher.retryFetch(rowId);
      } });
    },
  });
  return fetcher;
}

/** The comment set as a whole: remote changes, the prop, removal, and refetch. */
function createSyncActions(ctx: EngineCtx): Pick<CommentEngine, "applyRemote" | "getComments" | "removeComments" | "refetch" | "syncProp"> {
  const { core, store } = ctx;
  return {
    applyRemote(changes) {
      const b = refreshBounds(ctx);
      const list = Array.isArray(changes) ? changes : [];
      const batch = list.slice(0, MAX_REMOTE_BATCH);
      const valid: { index: number; change: CommentChange }[] = [];
      const invalid: number[] = [];
      batch.forEach((raw, index) => {
        const change = validateChange(raw, b);
        if (change) valid.push({ index, change });
        else invalid.push(index);
      });
      if (process.env.NODE_ENV !== "production" && invalid.length > 0) ctx.warnOnce("remote-invalid", `${invalid.length} remote change(s) were dropped (invalid)`);
      const result = dispatchEvent(ctx, { type: "remote", changes: valid, invalid, truncated: Math.max(0, list.length - batch.length), now: ctx.now() });
      if (result.verdict === undefined) throw new RangeError("[data-grid-comments] a remote dispatch returned no verdict");
      return result.verdict;
    },
    getComments() {
      return confirmedSnapshot(core).slice(0, ctx.bounds.maxComments);
    },
    removeComments(rowIds) {
      const list = rowIds.slice(0, MAX_REMOTE_BATCH);
      const open = store.ui.getState().open;
      const result = dispatchEvent(ctx, { type: "remove", rowIds: list, now: ctx.now() });
      if (open && list.includes(open.rowId)) store.close();
      return result.removed ?? 0;
    },
    refetch(rowIds) {
      ctx.fetcher.refetch(rowIds ? rowIds.slice(0, MAX_REMOTE_BATCH) : null);
    },
    syncProp(next) {
      refreshBounds(ctx);
      dispatchEvent(ctx, { type: "propChange", next, now: ctx.now() });
      if (process.env.NODE_ENV !== "production" && core.dropped > 0) ctx.warnOnce("prop-dropped", `${core.dropped} record(s) of the comments prop were dropped (invalid or over a bound)`);
    },
  };
}

/** The grid link and the life of the engine: attach, fetch state, start, and dispose. */
function createGridActions(ctx: EngineCtx): Omit<CommentEngine, "store" | keyof ReturnType<typeof createSyncActions> | keyof ReturnType<typeof createWriteActions> | keyof ReturnType<typeof createDraftActions>> {
  const { config, store, fetcher } = ctx;
  return {
    attachGrid(adapter) {
      ctx.grid = adapter;
      return () => {
        if (ctx.grid === adapter) ctx.grid = null;
      };
    },
    bounds: () => ctx.bounds,
    isRowBusy: (rowId) => isBusy(ctx, rowId),
    fetchState: (rowId) => fetcher.fetchState(rowId),
    retryFetch: (rowId) => fetcher.retryFetch(rowId),
    observeDataChange: observeDataChange(ctx),
    kickFetch: () => fetcher.schedule(),
    noteRowsRendered(rowIds) {
      store.setVisibleRowIds(rowIds);
    },
    currentUser: () => userState(ctx),
    labels: () => labelsOf(ctx),
    seed: (records) => {
      if (!config.controlled) applySeed(ctx, records);
    },
    isDisposed: () => ctx.disposed,
    openComments: (ref, by = "pointer") => ctx.grid?.open(ref, by) ?? false,
    start() {
      ctx.disposed = false;
      if (ctx.expireTimer === null && typeof setInterval !== "undefined") ctx.expireTimer = setInterval(() => dispatchEvent(ctx, { type: "expire", now: ctx.now() }), EXPIRE_INTERVAL_MS);
      store.onVisibleChange = fetcher.onVisibleChange;
      fetcher.schedule();
    },
    dispose() {
      ctx.disposed = true;
      fetcher.dispose();
      if (ctx.expireTimer !== null) clearInterval(ctx.expireTimer);
      ctx.expireTimer = null;
      for (const controller of ctx.gateControllers.values()) controller.abort();
      ctx.gateControllers.clear();
      store.onVisibleChange = null;
    },
  };
}

export function createCommentEngine(config: EngineConfig): CommentEngine {
  const optionsOf = (): UseDataGridCommentsOptions => config.getOptions();
  const bounds = resolveBounds(optionsOf());
  const store = createCommentStore(bounds, config.controlled);
  const base: EngineBase = {
    config,
    now: config.now ?? (() => Date.now()),
    optionsOf,
    store,
    core: store.core,
    bounds,
    grid: null,
    disposed: false,
    busyRows: new Set<string>(),
    gateControllers: new Map<string, AbortController>(),
    nextWriteId: createWriteIdGenerator(),
    warnOnce: createWarnOnce(),
    fire: createEmitQueue((emit) => handleEmit(ctx, emit)),
    expireTimer: null,
  };
  const ctx: EngineCtx = Object.assign(base, { fetcher: createFetcher(base) });
  if (config.initialComments) applySeed(ctx, config.initialComments);
  store.onVisibleChange = ctx.fetcher.onVisibleChange;
  return { store, ...createSyncActions(ctx), ...createWriteActions(ctx), ...createDraftActions(ctx), ...createGridActions(ctx) };
}
