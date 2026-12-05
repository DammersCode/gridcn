import type { Dispatch, SetStateAction } from "react";
import type { DataChange, RowRange, ServerSpec } from "@/registry/default/blocks/data-grid/data-grid";
import type { FetchReason, WithRowId } from "./read-answer";
import type { ProtectedRows, useRefreshGuard } from "./refresh-guard";
import { pruneIds, unionIds } from "./refresh-guard";
import { DEFAULT_MAX_LOADED_ROWS, readFetchLimits, type FetchLimits } from "./fetch-hygiene";
import { DEFAULT_BLOCK_SIZE, DEFAULT_OVERSCAN, createCore, forgetDisplacedWhenIdle, oldestMark, positiveInteger, type Core, type Guard } from "./scroll-core";
import type { ScrollSeed } from "./scroll-seed";
import { isolate, type ServerSpecState } from "./server-state";
import type { UseDataGridServerRowsScrollOptions } from "./scroll-blocks";
declare const process: { env: { NODE_ENV?: string | undefined } };

type Ref<T> = { current: T };
type Rows<TData> = readonly (TData | undefined)[];

/** The latest props of the hook, read by the engine at call time. */
export type LiveScroll<TData, TCursor> = {
  options: WithRowId<UseDataGridServerRowsScrollOptions<TData, TCursor>, TData>;
  spec: ServerSpec;
  refreshElsewhere: ServerSpecState["refreshElsewhere"];
  gridStores: ServerSpecState["gridStores"];
  retry: () => void;
};

/** The state of the hook the engine reads and writes: its refs, its state setters, and its refresh guard. Every member keeps its identity. */
export type ScrollEnv<TData, TCursor> = {
  coreRef: Ref<Core<TData> | null>;
  live: Ref<LiveScroll<TData, TCursor>>;
  holding: Ref<boolean>;
  /** Rows a user wrote while the old rows were held: the answers asked for before the write keep the written values. */
  heldEdits: Ref<Set<string>>;
  seeding: Ref<boolean>;
  shown: Ref<{ rows: Rows<TData>; count: number | null }>;
  seedRef: Ref<ScrollSeed<TData, TCursor> | null>;
  refreshRef: Ref<(reason: FetchReason) => void>;
  guard: ReturnType<typeof useRefreshGuard>;
  setRows: Dispatch<SetStateAction<Rows<TData>>>;
  setCount: Dispatch<SetStateAction<number | null>>;
  setLoadedCount: Dispatch<SetStateAction<number>>;
  setSkeletons: Dispatch<SetStateAction<number | null>>;
  setLoading: Dispatch<SetStateAction<boolean>>;
  setError: Dispatch<SetStateAction<unknown>>;
  setHeld: Dispatch<SetStateAction<{ rows: Rows<TData>; count: number | null } | null>>;
};

export const coreOf = <TData, TCursor>(env: ScrollEnv<TData, TCursor>): Core<TData> => (env.coreRef.current ??= createCore<TData>());

export function warnOnce<TData, TCursor>(env: ScrollEnv<TData, TCursor>, kind: string, message: string): void {
  const core = coreOf(env);
  if (process.env.NODE_ENV === "production" || core.warned.has(kind)) return;
  core.warned.add(kind);
  console.warn(`[data-grid-server] ${message}`);
}

export const blockSizeOf = <TData, TCursor>(env: ScrollEnv<TData, TCursor>): number => positiveInteger(env.live.current.options.blockSize, DEFAULT_BLOCK_SIZE, 1);
export const overscanOf = <TData, TCursor>(env: ScrollEnv<TData, TCursor>): number => positiveInteger(env.live.current.options.overscan, DEFAULT_OVERSCAN, 0);

export function limitsOf<TData, TCursor>(env: ScrollEnv<TData, TCursor>): FetchLimits {
  const read = readFetchLimits(blockSizeOf(env), env.live.current.options);
  if (process.env.NODE_ENV !== "production" && read.maxLoadedRowsInvalid) warnOnce(env, "maxLoadedRows", `maxLoadedRows must be a number of rows or Infinity, so the hook uses ${DEFAULT_MAX_LOADED_ROWS}`);
  return read;
}

export function notifyLoaded<TData, TCursor>(env: ScrollEnv<TData, TCursor>, start: number, end: number): void {
  if (env.seeding.current) return;
  const onLoaded = env.live.current.options.onLoaded;
  if (end > start && onLoaded) isolate("onLoaded", () => onLoaded({ start, end }));
}

// A copy: a commit reads the set later, inside its state update, when the hold can already have cleared it.
export const guardedNow = <TData, TCursor>(env: ScrollEnv<TData, TCursor>): ProtectedRows =>
  unionIds(env.guard.protectedRows(), env.heldEdits.current.size > 0 ? new Set(env.heldEdits.current) : null);

export function protectedFromEviction<TData, TCursor>(env: ScrollEnv<TData, TCursor>): ProtectedRows {
  const mark = oldestMark(coreOf(env));
  return unionIds(env.guard.evictionProtected(), mark === null ? null : env.guard.savedSince(mark));
}

export function releaseSettled<TData, TCursor>(env: ScrollEnv<TData, TCursor>, core: Core<TData>): void {
  const { guard } = env;
  forgetDisplacedWhenIdle(core, guardedNow(env));
  guard.pruneSaves(oldestMark(core));
  if (oldestMark(core) === null) {
    pruneIds(core.deleted, guard.savingRows());
    pruneIds(core.absent, guard.savingRows());
  }
}

export function abortRequests<TData>(core: Core<TData>): void {
  for (const { controller } of core.inFlight.values()) controller.abort();
  core.inFlight.clear();
}

/** The steps of scroll mode over one stable environment; each keeps its identity for the life of the hook. */
export type ScrollEngine<TData, TCursor> = {
  env: ScrollEnv<TData, TCursor>;
  commit: () => void;
  commitSoon: () => void;
  unloadSlots: (ranges: readonly RowRange[], reportAfter?: boolean) => void;
  dropBlocks: (size: number) => void;
  land: (range: RowRange, answer: unknown, sentCursor: unknown, guard: Guard) => void;
  releaseHold: (force?: boolean) => void;
  runFetch: (range: RowRange, cursor?: unknown) => void;
  pump: () => void;
  leaveKeepRange: (keep: RowRange) => void;
  reportRange: (range: RowRange, immediate: boolean) => void;
  evictRange: (range: RowRange) => void;
  retry: () => void;
  applyUnloaded: () => void;
  startSpec: (specKey: string) => () => void;
  followRowOperations: (change: DataChange<TData>) => void;
};
