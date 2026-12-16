import { isThenable, reportCallbackError, withPayloadSignal } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { discardConflict, discardDraft, editDraftKey, newDraftKey, putDraft, type AckOutcome, type Conflict } from "./comment-state";
import { callSafely, dispatchEvent, isBusy, refreshBounds, userOf, userState, type EngineCtx } from "./comment-context";
import type { CommentEngine, WriteBase, WriteResult } from "./comment-engine";
import { defaultCanModify } from "./default-gate";
import { defaultCreateId } from "./create-id";
import type { CellComment, CommentAction, CommentAuthor, CommentChange, CommentRejectedCtx, CommentRejectReason, UseDataGridCommentsOptions } from "./types";
import { cleanText, isSafeId, parseSaveAnswer } from "./validate";

type WriteSpec = {
  action: CommentAction;
  rowId: string;
  columnId: string;
  id?: string | undefined;
  text?: string | undefined;
  base?: WriteBase | undefined;
  reuse?: Conflict | undefined;
  forceBase?: number | undefined;
};

/** One checked write: the comment, its text, and the confirmed record it builds on. */
type WriteDraft = { commentId: string; text: string | undefined; ts: number; writeId: string; baseVersion: number; base: CellComment | undefined; user: CommentAuthor | undefined };
type BuiltWrite = { record: CellComment; change: CommentChange };
type GateVerdict = boolean | "error" | "superseded";

function writeIsBlocked(ctx: EngineCtx, rowId: string): CommentRejectReason | null {
  const o = ctx.optionsOf();
  if (o.readOnly === true) return "readOnly";
  if (ctx.grid?.readOnly() && !o.allowWhenReadOnly) return "readOnly";
  if (userState(ctx).kind === "invalid") return "invalid";
  if (isBusy(ctx, rowId)) return "row-busy";
  return null;
}

export function rejectBeforeWrite(ctx: EngineCtx, action: CommentAction, reason: CommentRejectReason, change?: CommentChange): WriteResult {
  const handler = ctx.optionsOf().onCommentRejected;
  if (handler) {
    const rejected: CommentRejectedCtx = { action, reason };
    if (change) rejected.change = change;
    callSafely(() => handler(rejected));
  }
  return { ok: false, reason };
}

const gateKey = (spec: WriteSpec): string => spec.id ?? newDraftKey(spec.rowId, spec.columnId);

function askGate(o: UseDataGridCommentsOptions, spec: WriteSpec, who: { user: CommentAuthor | undefined; prev: CellComment | undefined; signal: AbortSignal }): boolean | Promise<boolean> | "error" {
  const { user, prev: comment } = who;
  const ctx = { signal: who.signal };
  if (spec.action === "create") return o.canCreate ? o.canCreate(withPayloadSignal({ rowId: spec.rowId, columnId: spec.columnId, user }, ctx), ctx) : true;
  if (comment === undefined) return "error";
  if (spec.action === "update" || spec.action === "delete") {
    const gate = spec.action === "update" ? o.canEdit : o.canDelete;
    return gate ? gate(withPayloadSignal({ comment, action: spec.action, user }, ctx), ctx) : defaultCanModify(comment, user);
  }
  return o.canResolve ? o.canResolve(withPayloadSignal({ comment, action: spec.action, user }, ctx), ctx) : true;
}

async function runGate(ctx: EngineCtx, spec: WriteSpec, user: CommentAuthor | undefined, prev: CellComment | undefined): Promise<GateVerdict> {
  const o = ctx.optionsOf();
  const key = gateKey(spec);
  ctx.gateControllers.get(key)?.abort();
  const controller = new AbortController();
  ctx.gateControllers.set(key, controller);
  try {
    const verdict = askGate(o, spec, { user, prev, signal: controller.signal });
    if (verdict === "error") return "error";
    const result = isThenable(verdict) ? await verdict : verdict;
    if (controller.signal.aborted) return ctx.disposed ? false : "superseded";
    return result === true;
  } catch (error) {
    if (!controller.signal.aborted) reportCallbackError("a comments gate failed, so the action is refused:", error, "[data-grid-comments]");
    return "error";
  } finally {
    if (ctx.gateControllers.get(key) === controller) ctx.gateControllers.delete(key);
  }
}

function refuseEarly(ctx: EngineCtx, spec: WriteSpec, o: UseDataGridCommentsOptions, prev: CellComment | undefined): WriteResult | null {
  if (spec.action !== "create" && !prev) return rejectBeforeWrite(ctx, spec.action, "invalid");
  if (spec.id && ctx.core.pending.has(spec.id)) return { ok: false, reason: "pending" };
  const blocked = writeIsBlocked(ctx, spec.rowId);
  if (blocked) return rejectBeforeWrite(ctx, spec.action, blocked);
  if ((spec.action === "resolve" || spec.action === "reopen") && o.enableResolve === false) return rejectBeforeWrite(ctx, spec.action, "forbidden");
  if ((spec.action === "update" && o.enableEdit === false) || (spec.action === "delete" && o.enableDelete === false)) return rejectBeforeWrite(ctx, spec.action, "forbidden");
  return null;
}

function resolveId(ctx: EngineCtx, spec: WriteSpec, o: UseDataGridCommentsOptions): string | WriteResult {
  let id = spec.id;
  if (spec.action === "create") {
    try {
      id = spec.reuse ? spec.reuse.id : (o.createId ?? defaultCreateId)();
    } catch (error) {
      reportCallbackError("createId threw, so the comment is refused:", error, "[data-grid-comments]");
      return rejectBeforeWrite(ctx, "create", "error");
    }
    if (!isSafeId(id) || ctx.core.confirmed.has(id) || ctx.core.tombstones.has(id) || ctx.core.pending.has(id)) return rejectBeforeWrite(ctx, "create", "invalid");
  }
  return id === undefined ? rejectBeforeWrite(ctx, spec.action, "invalid") : id;
}

function writeText(ctx: EngineCtx, spec: WriteSpec, o: UseDataGridCommentsOptions): string | undefined | WriteResult {
  if (spec.text === undefined) return undefined;
  if (spec.text.length > ctx.bounds.maxTextLength * 4) return rejectBeforeWrite(ctx, spec.action, "limit");
  let normalized = spec.text;
  if (o.normalizeText) {
    try {
      normalized = o.normalizeText(spec.text);
    } catch (error) {
      reportCallbackError("normalizeText threw, so the comment is refused:", error, "[data-grid-comments]");
      return rejectBeforeWrite(ctx, spec.action, "error");
    }
  }
  const text = cleanText(normalized);
  if (text.length < 1) return rejectBeforeWrite(ctx, spec.action, "invalid");
  if (text.length > ctx.bounds.maxTextLength) return rejectBeforeWrite(ctx, spec.action, "limit");
  return text;
}

function refuseByVerdict(ctx: EngineCtx, action: CommentAction, verdict: GateVerdict): WriteResult | null {
  if (ctx.disposed) return { ok: false, reason: "error" };
  if (verdict === "superseded") return { ok: false, reason: "pending" };
  if (verdict === "error") return rejectBeforeWrite(ctx, action, "error");
  if (verdict === false) return rejectBeforeWrite(ctx, action, "forbidden");
  return null;
}

// after the await: re-read the store and re-check
function refuseAfterGate(ctx: EngineCtx, spec: WriteSpec, commentId: string): WriteResult | null {
  const blockedLate = writeIsBlocked(ctx, spec.rowId);
  if (blockedLate) return rejectBeforeWrite(ctx, spec.action, blockedLate);
  const { core } = ctx;
  if (spec.action !== "create" && !core.confirmed.get(commentId)) return rejectBeforeWrite(ctx, spec.action, "invalid");
  if (core.pending.has(commentId)) return { ok: false, reason: "pending" };
  if (spec.action === "create" && (core.confirmed.has(commentId) || core.tombstones.has(commentId))) return rejectBeforeWrite(ctx, "create", "invalid");
  return null;
}

function buildUpsert(ctx: EngineCtx, action: CommentAction, d: WriteDraft, base: CellComment): BuiltWrite | WriteResult {
  const next: CellComment = { ...base, updatedAt: d.ts, version: d.baseVersion + 1, writeId: d.writeId };
  if (action === "update") {
    if (d.text === undefined) return rejectBeforeWrite(ctx, "update", "invalid");
    next.text = d.text;
  } else if (action === "resolve") {
    next.resolved = true;
    if (d.user) next.resolvedBy = d.user;
    else delete next.resolvedBy;
    next.resolvedAt = d.ts;
  } else {
    next.resolved = false;
    delete next.resolvedBy;
    delete next.resolvedAt;
  }
  const record = Object.freeze(next);
  return { record, change: Object.freeze({ kind: "upsert" as const, comment: record, baseVersion: d.baseVersion }) };
}

function buildWrite(ctx: EngineCtx, spec: WriteSpec, d: WriteDraft): BuiltWrite | WriteResult {
  if (spec.reuse) return { record: spec.reuse.record, change: spec.reuse.change };
  if (spec.action === "create") {
    if (d.text === undefined) return rejectBeforeWrite(ctx, "create", "invalid");
    const record: CellComment = Object.freeze({ id: d.commentId, rowId: spec.rowId, columnId: spec.columnId, text: d.text, ...(d.user ? { author: d.user } : {}), createdAt: d.ts, updatedAt: d.ts, version: 1, writeId: d.writeId, resolved: false });
    return { record, change: Object.freeze({ kind: "upsert" as const, comment: record, baseVersion: 0 }) };
  }
  if (d.base === undefined) return rejectBeforeWrite(ctx, spec.action, "invalid");
  if (spec.action !== "delete") return buildUpsert(ctx, spec.action, d, d.base);
  const record = d.base;
  return { record, change: Object.freeze({ kind: "delete" as const, id: d.commentId, rowId: record.rowId, columnId: record.columnId, version: d.baseVersion + 1, writeId: d.writeId, baseVersion: d.baseVersion }) };
}

// the draft base against the confirmed record: a mismatch is a stale conflict, never an overwrite
function recordStale(ctx: EngineCtx, spec: WriteSpec, d: WriteDraft, { record, change }: BuiltWrite): WriteResult | null {
  const { base, commentId, text } = d;
  const shown = spec.base;
  if (!shown || !base || spec.reuse || (shown.version === base.version && shown.writeId === base.writeId)) return null;
  const stale: Conflict = {
    id: commentId,
    rowId: record.rowId,
    columnId: record.columnId,
    action: spec.action,
    reason: "stale",
    writeId: d.writeId,
    baseVersion: d.baseVersion,
    baseWriteId: base.writeId,
    change,
    record,
    thrown: false,
    text: spec.action === "update" ? text : undefined,
    shownVersion: base.version,
    discardOnly: false,
  };
  ctx.core.conflicts.set(commentId, stale);
  if (text !== undefined && spec.action === "update") {
    putDraft(ctx.core, { key: editDraftKey(commentId), kind: "edit", commentId, rowId: record.rowId, columnId: record.columnId, text, baseVersion: shown.version, baseWriteId: shown.writeId });
  }
  ctx.store.bumpDrafts();
  return rejectBeforeWrite(ctx, spec.action, "stale", change);
}

function settleWrite(ctx: EngineCtx, action: CommentAction, d: WriteDraft, change: CommentChange): Promise<void> {
  const o = ctx.optionsOf();
  const settle = (outcome: AckOutcome): void => {
    dispatchEvent(ctx, { type: "ack", id: d.commentId, writeId: d.writeId, outcome, now: ctx.now() });
  };
  if (!o.onCommentSave) {
    settle({ kind: "void", server: false });
    return Promise.resolve();
  }
  let result: unknown;
  try {
    result = o.onCommentSave({ action, change, prev: d.base });
  } catch (error) {
    settle({ kind: "throw", error });
    return Promise.resolve();
  }
  if (!isThenable(result)) {
    settle(parseSaveAnswer(result, refreshBounds(ctx)));
    return Promise.resolve();
  }
  return Promise.resolve(result).then(
    (value) => settle(parseSaveAnswer(value, refreshBounds(ctx))),
    (error: unknown) => settle({ kind: "throw", error }),
  );
}

function commitWrite(ctx: EngineCtx, spec: WriteSpec, d: WriteDraft, built: BuiltWrite): WriteResult {
  const applied = dispatchEvent(ctx, { type: "localWrite", action: spec.action, change: built.change, record: built.record, baseWriteId: d.base?.writeId, now: d.ts });
  if (!applied.ok) return rejectBeforeWrite(ctx, spec.action, "limit", built.change);
  if (spec.action === "create") discardDraft(ctx.core, newDraftKey(spec.rowId, spec.columnId));
  else if (spec.action === "update") discardDraft(ctx.core, editDraftKey(d.commentId));
  return { ok: true, settled: settleWrite(ctx, spec.action, d, built.change) };
}

async function execute(ctx: EngineCtx, spec: WriteSpec): Promise<WriteResult> {
  const o = ctx.optionsOf();
  refreshBounds(ctx);
  const prev = spec.id ? ctx.core.confirmed.get(spec.id) : undefined;
  const early = refuseEarly(ctx, spec, o, prev);
  if (early) return early;
  const user = userOf(userState(ctx));
  const commentId = resolveId(ctx, spec, o);
  if (typeof commentId !== "string") return commentId;
  const text = writeText(ctx, spec, o);
  if (typeof text === "object") return text;

  const verdict = await runGate(ctx, { ...spec, id: spec.action === "create" ? undefined : commentId }, user, prev);
  const late = refuseByVerdict(ctx, spec.action, verdict) ?? refuseAfterGate(ctx, spec, commentId);
  if (late) return late;
  const userNow = userOf(userState(ctx));
  const base = ctx.core.confirmed.get(commentId);
  const ts = ctx.now();
  const writeId = spec.reuse ? spec.reuse.writeId : ctx.nextWriteId();
  const baseVersion = spec.reuse ? spec.reuse.baseVersion : (spec.forceBase ?? base?.version ?? 0);
  const d: WriteDraft = { commentId, text, ts, writeId, baseVersion, base, user: userNow };
  const built = buildWrite(ctx, spec, d);
  if ("ok" in built) return built;
  return recordStale(ctx, spec, d, built) ?? commitWrite(ctx, spec, d, built);
}

/** The writes of one comment: create, edit, delete, and resolve. */
export function createWriteActions(ctx: EngineCtx): Pick<CommentEngine, "create" | "edit" | "remove" | "setResolved"> {
  const { core } = ctx;
  return {
    create: (input) => execute(ctx, { action: "create", rowId: input.rowId, columnId: input.columnId, text: input.text }),
    edit: (id, text, base) => {
      const c = core.confirmed.get(id);
      return c ? execute(ctx, { action: "update", id, rowId: c.rowId, columnId: c.columnId, text, base }) : Promise.resolve(rejectBeforeWrite(ctx, "update", "invalid"));
    },
    remove: (id, base) => {
      const c = core.confirmed.get(id);
      return c ? execute(ctx, { action: "delete", id, rowId: c.rowId, columnId: c.columnId, base }) : Promise.resolve(rejectBeforeWrite(ctx, "delete", "invalid"));
    },
    setResolved: (id, resolved, base) => {
      const c = core.confirmed.get(id);
      return c ? execute(ctx, { action: resolved ? "resolve" : "reopen", id, rowId: c.rowId, columnId: c.columnId, base }) : Promise.resolve(rejectBeforeWrite(ctx, resolved ? "resolve" : "reopen", "invalid"));
    },
  };
}

/** The conflict and draft actions: retry or overwrite a refused write, discard it, and keep drafts. */
export function createDraftActions(ctx: EngineCtx): Pick<CommentEngine, "retry" | "saveMine" | "discard" | "setDraft" | "discardDraft"> {
  const { core, store } = ctx;
  return {
    retry(id, text) {
      const conflict = core.conflicts.get(id);
      if (!conflict) return Promise.resolve({ ok: false as const, reason: "invalid" as const });
      const unchanged = conflict.text === undefined || text === undefined || text === conflict.text;
      discardConflict(core, id);
      store.bumpDrafts();
      const target = { action: conflict.action, id: conflict.action === "create" ? undefined : id, rowId: conflict.rowId, columnId: conflict.columnId };
      if (conflict.thrown && unchanged) return execute(ctx, { ...target, reuse: conflict });
      return execute(ctx, { ...target, text: text ?? conflict.text, base: conflict.action === "create" ? undefined : { version: conflict.baseVersion, writeId: conflict.baseWriteId } });
    },
    saveMine(id, text) {
      const conflict = core.conflicts.get(id);
      if (!conflict) return Promise.resolve({ ok: false as const, reason: "invalid" as const });
      discardConflict(core, id);
      store.bumpDrafts();
      const base = core.confirmed.get(id);
      return execute(ctx, { action: conflict.action, id: conflict.action === "create" ? undefined : id, rowId: conflict.rowId, columnId: conflict.columnId, text, forceBase: conflict.shownVersion ?? base?.version });
    },
    discard(id) {
      const conflict = core.conflicts.get(id);
      discardConflict(core, id);
      if (conflict) discardDraft(core, conflict.action === "create" ? newDraftKey(conflict.rowId, conflict.columnId) : editDraftKey(id));
      store.bumpDrafts();
    },
    setDraft(draft) {
      putDraft(core, { ...draft, key: draft.key ?? (draft.kind === "new" ? newDraftKey(draft.rowId, draft.columnId) : editDraftKey(draft.commentId)) });
      store.bumpDrafts();
    },
    discardDraft(key) {
      discardDraft(core, key);
      store.bumpDrafts();
    },
  };
}
