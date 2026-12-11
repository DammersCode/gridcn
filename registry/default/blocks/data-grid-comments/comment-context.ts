import { callIsolated } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import type { Emit } from "./comment-state";
import type { FetchScheduler } from "./comment-fetch";
import type { CommentStore } from "./comment-store";
import type { CommentUserState, EngineConfig, GridAdapter } from "./comment-engine";
import { resolveCommentsLabels, type DataGridCommentsLabels } from "./labels";
import type { CommentAuthor, UseDataGridCommentsOptions } from "./types";
import { resolveBounds, validateAuthor, type Bounds } from "./validate";
// file-local declaration, so the literal below typechecks in consumers without @types/node
declare const process: { env: { NODE_ENV?: string | undefined } };

/** The state one comment engine shares with its actions; `bounds`, `grid`, `disposed` and `expireTimer` change over its life. */
export type EngineCtx = EngineBase & { fetcher: FetchScheduler };
/** The engine state its fetch scheduler is built from. */
export type EngineBase = {
  config: EngineConfig;
  now: () => number;
  optionsOf: () => UseDataGridCommentsOptions;
  store: CommentStore;
  core: CommentStore["core"];
  bounds: Bounds;
  grid: GridAdapter | null;
  disposed: boolean;
  busyRows: Set<string>;
  gateControllers: Map<string, AbortController>;
  nextWriteId: () => string;
  warnOnce: (key: string, message: string) => void;
  fire: (emits: readonly Emit[]) => void;
  expireTimer: ReturnType<typeof setInterval> | null;
};

export function callSafely(fn: () => unknown): void {
  callIsolated("a comments callback threw:", fn, "[data-grid-comments]");
}

export function refreshBounds(ctx: EngineBase): Bounds {
  const { bounds } = ctx;
  const next = resolveBounds(ctx.optionsOf());
  if (next.maxTextLength !== bounds.maxTextLength || next.maxCommentsPerCell !== bounds.maxCommentsPerCell || next.maxComments !== bounds.maxComments || next.maxCachedRows !== bounds.maxCachedRows) {
    ctx.bounds = next;
    ctx.core.bounds = next;
  }
  return ctx.bounds;
}

export function dispatchEvent(ctx: EngineBase, event: Parameters<CommentStore["dispatch"]>[0]): ReturnType<CommentStore["dispatch"]> {
  const result = ctx.store.dispatch(event);
  ctx.fire(result.emits);
  return result;
}

export function isBusy(ctx: EngineBase, rowId: string): boolean {
  if (!ctx.busyRows.has(rowId)) return false;
  if (ctx.grid?.saveStatus(rowId) === "saving") return true;
  ctx.busyRows.delete(rowId);
  return false;
}

export function userState(ctx: EngineCtx): CommentUserState {
  const user = ctx.optionsOf().currentUser;
  if (user === undefined) return { kind: "anonymous" };
  const valid = validateAuthor(user);
  if (valid) return { kind: "user", user: valid };
  if (process.env.NODE_ENV !== "production") ctx.warnOnce("invalid-user", "`currentUser` is present but invalid (`id` must be 1..128 characters without control characters); every comment write is refused");
  return { kind: "invalid" };
}

export const userOf = (state: CommentUserState): CommentAuthor | undefined => (state.kind === "user" ? state.user : undefined);

export const labelsOf = (ctx: EngineBase): DataGridCommentsLabels => resolveCommentsLabels(ctx.grid?.gridLabels(), ctx.optionsOf().labels);
