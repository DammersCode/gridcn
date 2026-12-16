import type { Dispatch, SetStateAction } from "react";
import { isDefined } from "@/registry/default/blocks/data-grid/data-grid-sdk-shared";
import { serverSpecKey, type DataChange, type RowRange, type ServerSpec } from "@/registry/default/blocks/data-grid/data-grid";
import { applyChangeWith } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { readRevalidateInterval } from "./fetch-hygiene";
import { activeRequestSpec, readAnswer, type FetchReason, type ReadAnswer, type ServerFetchAnswer, type WithRowId } from "./read-answer";
import { isGroupsAnswer } from "./group-pages";
import { emittedWhenSame, keepProtectedRows, pruneIds, trackDeletes, unionIds, type ProtectedRows, type useRefreshGuard } from "./refresh-guard";
import { isolate, scheduleFrame } from "./server-state";
import type { UseDataGridServerRowsGroupOptions } from "./use-group-blocks";
import type { UseDataGridServerRowsOptions } from "./use-data-grid-server-rows";
// file-local declaration, so the literal below typechecks in consumers without @types/node
declare const process: { env: { NODE_ENV?: string | undefined } };

type Ref<T> = { current: T };
type Guard = ReturnType<typeof useRefreshGuard>;
type PagesOptions<TData, TCursor> = WithRowId<UseDataGridServerRowsOptions<TData, TCursor> & UseDataGridServerRowsGroupOptions, TData>;

/** The latest props and request flags of the pages hook, read at call time. */
export type PagesLive<TData, TCursor> = { options: PagesOptions<TData, TCursor>; spec: ServerSpec; page: number; pageSize: number; settledOnce: boolean; requested: boolean; error: unknown; leftInitial: boolean };

export type CursorChain<TCursor> = { key: string; cursors: Map<number, TCursor | undefined> };

const furthestPage = (cursors: ReadonlyMap<number, unknown>) => [...cursors.keys()].reduce((a, b) => Math.max(a, b), 1);

function resetChain<TCursor>(chain: CursorChain<TCursor>, key: string) {
  if (chain.key === key) return;
  chain.key = key;
  chain.cursors.clear();
  chain.cursors.set(1, undefined);
}

/** Stores the cursor of the page after `page`, and drops the cursors that hung off the old one. */
function recordCursor<TCursor>(cursors: Map<number, TCursor | undefined>, page: number, nextCursor: TCursor | null) {
  if (!cursors.has(page) || Object.is(cursors.get(page + 1), nextCursor)) return;
  for (const known of cursors.keys()) if (known > page) cursors.delete(known);
  if (nextCursor !== null) cursors.set(page + 1, nextCursor);
}

export type Settled<TData> = { key: string; view: string; rows: readonly TData[]; totalRowCount: number | null; hasMore: boolean; error: unknown; chainKey: string; furthestPage: number; cursorSource: boolean };

const PREFETCH_MAX_AGE = 30_000;

/** A landed prefetch waiting for the pager to reach its page. */
export type Landed<TData, TCursor> = { view: string; rows: TData[]; read: ReadAnswer<TData, TCursor>; guard: ProtectedRows; mark: number };

/** The page request after the current page. `adopted` is set when the user reached the page while the request ran. */
export type PrefetchEntry = {
  view: string;
  controller: AbortController;
  guard: ProtectedRows;
  mark: number;
  landed: boolean;
  expiry: ReturnType<typeof setTimeout> | null;
  adopted: { key: string } | null;
};

type Initial<TData, TCursor> = { read: ReadAnswer<TData, TCursor>; view: string; key: string; page: number };
type Landing = { key: string; view: string; page: number; start: number; guard: ProtectedRows; mark: number };
type Marks = { main: number | null; prefetch: number | null };

export function readInitial<TData, TCursor>(options: PagesOptions<TData, TCursor>, spec: ServerSpec, wantedPage: number, pageSize: number): Initial<TData, TCursor> | null {
  if (options.initialAnswer === undefined || isGroupsAnswer(options.initialAnswer)) return null;
  const start = (wantedPage - 1) * pageSize;
  const read = readAnswer<TData, TCursor>(options.initialAnswer, { start, end: start + pageSize }, (_, message) => process.env.NODE_ENV !== "production" && console.warn(`[data-grid-server] ${message}`), options.getRowId);
  const view = `${serverSpecKey(spec)}|${wantedPage}|${pageSize}`;
  return { read, view, key: `${view}|0`, page: wantedPage };
}

export function initialSettled<TData, TCursor>(initial: Initial<TData, TCursor> | null, chainKey: string): Settled<TData> {
  const empty: Settled<TData> = { key: "", view: "", rows: [], totalRowCount: null, hasMore: false, error: null, chainKey: "", furthestPage: 1, cursorSource: false };
  if (initial === null) return empty;
  const { read } = initial;
  const cursorAnswer = read.nextCursor !== undefined;
  const rows = read.rows.filter(isDefined);
  // A fresh chain knows only page 1, so only a first-page cursor answer reaches page 2.
  const furthest = cursorAnswer && initial.page === 1 && read.nextCursor !== null ? 2 : 1;
  return { ...empty, key: initial.key, view: initial.view, rows, totalRowCount: read.totalRowCount ?? null, hasMore: cursorAnswer ? read.nextCursor !== null : read.hasMore, chainKey, furthestPage: furthest, cursorSource: cursorAnswer };
}

type LandingCtx<TData, TCursor> = {
  live: Ref<PagesLive<TData, TCursor>>; chain: Ref<CursorChain<TCursor>>; deleted: Ref<Set<string>>; setSettled: Dispatch<SetStateAction<Settled<TData>>>; chainKey: string;
  savedSince: Guard["savedSince"]; protectedRows: Guard["protectedRows"]; overlayPushed: Guard["overlayPushed"];
};

export function landPage<TData, TCursor>(ctx: LandingCtx<TData, TCursor>, read: ReadAnswer<TData, TCursor>, landing: Landing) {
  const { live, chain, deleted, chainKey } = ctx;
  live.current.settledOnce = true;
  const cursorAnswer = read.nextCursor !== undefined;
  if (read.nextCursor !== undefined) recordCursor(chain.current.cursors, landing.page, read.nextCursor);
  const furthest = furthestPage(chain.current.cursors);
  const guarded = unionIds(unionIds(landing.guard, ctx.savedSince(landing.mark)), ctx.protectedRows());
  const gone = deleted.current.size > 0 ? new Set(deleted.current) : deleted.current;
  const answerRows = ctx.overlayPushed(read.rows.filter(isDefined), landing.mark, 0, live.current.options.getRowId);
  ctx.setSettled((prev) => ({
    key: landing.key,
    view: landing.view,
    rows: keepProtectedRows(answerRows, prev.rows, guarded, gone, prev.view === landing.view, live.current.options.getRowId),
    totalRowCount: read.totalRowCount === undefined ? prev.totalRowCount : read.totalRowCount,
    hasMore: cursorAnswer ? read.nextCursor !== null : read.hasMore,
    error: null,
    chainKey,
    furthestPage: furthest,
    cursorSource: cursorAnswer,
  }));
  const onLoaded = live.current.options.onLoaded;
  if (onLoaded) isolate("onLoaded", () => onLoaded({ start: landing.start, end: landing.start + read.rows.length }));
}

type RequestCtx<TData, TCursor> = {
  key: string; view: string; spec: ServerSpec; chainKey: string; initial: Initial<TData, TCursor> | null;
  live: Ref<PagesLive<TData, TCursor>>; chain: Ref<CursorChain<TCursor>>; deleted: Ref<Set<string>>; prefetch: Ref<PrefetchEntry | null>; openMarks: Ref<Marks>; adoptedKey: Ref<string | null>; nextReason: Ref<FetchReason>;
  savingRows: Guard["savingRows"]; saveMark: Guard["saveMark"]; releaseMarks: () => void; dropPrefetch: () => void;
  commitLanding: (read: ReadAnswer<TData, TCursor>, landing: Landing) => void; failRequest: (requestKey: string, error: unknown) => void; warn: (kind: string, message: string) => void;
};

/** Starts the request of the page `key` names, unless the initial answer or a prefetch already covers it; returns the cleanup. */
export function requestPage<TData, TCursor>(ctx: RequestCtx<TData, TCursor>): (() => void) | undefined {
  const { key, view, initial, live, chain, prefetch, openMarks } = ctx;
  const reason = ctx.nextReason.current;
  ctx.nextReason.current = "load";
  const adoptedRequest = ctx.adoptedKey.current === key;
  ctx.adoptedKey.current = null;
  if (adoptedRequest) return;
  if (initial !== null && !live.current.leftInitial && key === initial.key) {
    if (initial.read.nextCursor !== undefined) recordCursor(chain.current.cursors, initial.page, initial.read.nextCursor);
    live.current.settledOnce = true;
    live.current.requested = true;
    return;
  }
  live.current.leftInitial = true;
  const ahead = prefetch.current;
  if (ahead !== null && ahead.view === view && !ahead.landed) {
    ahead.adopted = { key };
    live.current.requested = true;
    return () => {
      if (prefetch.current !== ahead || ahead.adopted?.key !== key) return;
      ahead.controller.abort();
      prefetch.current = null;
      openMarks.current.prefetch = null;
      ctx.releaseMarks();
    };
  }
  if (ahead !== null) ctx.dropPrefetch();
  return sendRequest(ctx, reason);
}

function sendRequest<TData, TCursor>(ctx: RequestCtx<TData, TCursor>, reason: FetchReason): () => void {
  const { key, view, live, chain, openMarks } = ctx;
  const controller = new AbortController();
  const { page: requestPage, pageSize: requestSize } = live.current;
  const requestSpec = activeRequestSpec(ctx.spec);
  resetChain(chain.current, ctx.chainKey);
  const protectedAtStart = ctx.savingRows();
  const markAtStart = ctx.saveMark();
  openMarks.current.main = markAtStart;
  ctx.releaseMarks();
  pruneIds(ctx.deleted.current, protectedAtStart);
  const start = (requestPage - 1) * requestSize;
  const range: RowRange = { start, end: start + requestSize };
  const settleMountState = live.current.requested ? Promise.resolve() : new Promise<void>((resolve) => setTimeout(resolve, 0));
  live.current.requested = true;
  // A state restored in a mount effect (URL state) replaces this request before it leaves.
  settleMountState
    .then(() => {
      if (controller.signal.aborted) return Promise.reject(controller.signal.reason);
      return live.current.options.fetchRows({ spec: requestSpec, page: requestPage, pageSize: requestSize, start, end: range.end, cursor: chain.current.cursors.get(requestPage), reason, signal: controller.signal });
    })
    .then((answer) => {
      if (controller.signal.aborted) return;
      const read = readAnswer<TData, TCursor>(answer, range, ctx.warn, live.current.options.getRowId);
      ctx.commitLanding(read, { key, view, page: requestPage, start, guard: protectedAtStart, mark: markAtStart });
      openMarks.current.main = null;
      ctx.releaseMarks();
    })
    .catch((error: unknown) => {
      if (controller.signal.aborted) return;
      openMarks.current.main = null;
      ctx.releaseMarks();
      ctx.failRequest(key, error);
    });
  return () => controller.abort();
}

type PrefetchCtx<TData, TCursor> = Omit<RequestCtx<TData, TCursor>, "key" | "view" | "spec" | "chainKey" | "initial" | "deleted" | "adoptedKey" | "nextReason"> & { setLanded: Dispatch<SetStateAction<Landed<TData, TCursor> | null>> };

export function prefetchNext<TData, TCursor>(ctx: PrefetchCtx<TData, TCursor>) {
  const { live, prefetch, openMarks, savingRows } = ctx;
  const { page: current, pageSize: size, spec: currentSpec } = live.current;
  const ahead = `${serverSpecKey(currentSpec)}|${current + 1}|${size}`;
  if (prefetch.current?.view === ahead || savingRows() !== null) return;
  ctx.dropPrefetch();
  const controller = new AbortController();
  const entry: PrefetchEntry = { view: ahead, controller, guard: savingRows(), mark: ctx.saveMark(), landed: false, expiry: null, adopted: null };
  prefetch.current = entry;
  openMarks.current.prefetch = entry.mark;
  const start = current * size;
  const range: RowRange = { start, end: start + size };
  new Promise<ServerFetchAnswer<TData, TCursor>>((resolve) => resolve(live.current.options.fetchRows({ spec: activeRequestSpec(currentSpec), page: current + 1, pageSize: size, start, end: range.end, cursor: ctx.chain.current.cursors.get(current + 1), reason: "load", signal: controller.signal })))
    .then((answer) => {
      if (controller.signal.aborted) return;
      const read = readAnswer<TData, TCursor>(answer, range, ctx.warn, live.current.options.getRowId);
      entry.landed = true;
      if (entry.adopted !== null) {
        ctx.commitLanding(read, { key: entry.adopted.key, view: ahead, page: current + 1, start, guard: entry.guard, mark: entry.mark });
        prefetch.current = null;
        openMarks.current.prefetch = null;
        ctx.releaseMarks();
        return;
      }
      const maxAge = readRevalidateInterval(live.current.options.revalidateIntervalMs).interval ?? PREFETCH_MAX_AGE;
      entry.expiry = setTimeout(ctx.dropPrefetch, maxAge);
      ctx.setLanded({ view: ahead, rows: read.rows.filter(isDefined), read, guard: entry.guard, mark: entry.mark });
    })
    .catch((error: unknown) => {
      if (controller.signal.aborted) return;
      if (entry.adopted === null) {
        ctx.dropPrefetch();
        return;
      }
      prefetch.current = null;
      openMarks.current.prefetch = null;
      ctx.releaseMarks();
      ctx.failRequest(entry.adopted.key, error);
    });
}

/** The rows on screen: the settled page, or a landed prefetch of the page the pager just reached. */
export function shownPage<TData, TCursor>(settled: Settled<TData>, adoptable: Landed<TData, TCursor> | null, key: string, view: string): Settled<TData> {
  if (adoptable === null) return settled;
  return { key, view, rows: adoptable.rows, totalRowCount: adoptable.read.totalRowCount === undefined ? settled.totalRowCount : adoptable.read.totalRowCount, hasMore: adoptable.read.nextCursor !== undefined ? adoptable.read.nextCursor !== null : adoptable.read.hasMore, error: null, chainKey: settled.chainKey, furthestPage: settled.furthestPage, cursorSource: settled.cursorSource };
}

export function abortPrefetch(prefetch: Ref<PrefetchEntry | null>) {
  const entry = prefetch.current;
  prefetch.current = null;
  if (entry === null) return;
  if (entry.expiry !== null) clearTimeout(entry.expiry);
  entry.controller.abort();
}

type AdoptCtx<TData, TCursor> = Pick<RequestCtx<TData, TCursor>, "key" | "view" | "live" | "deleted" | "prefetch" | "openMarks" | "adoptedKey" | "savingRows" | "releaseMarks" | "commitLanding"> & { setLanded: Dispatch<SetStateAction<Landed<TData, TCursor> | null>> };

/** The pager reached the prefetched page: the landing runs without a request. */
export function adoptLanded<TData, TCursor>(ctx: AdoptCtx<TData, TCursor>, adoptable: Landed<TData, TCursor> | null) {
  const { key, view, live, prefetch } = ctx;
  const entry = prefetch.current;
  if (adoptable === null || entry === null || entry.view !== adoptable.view) return;
  ctx.adoptedKey.current = key;
  if (entry.expiry !== null) clearTimeout(entry.expiry);
  prefetch.current = null;
  pruneIds(ctx.deleted.current, ctx.savingRows());
  const { page: landedPage, pageSize: landedSize } = live.current;
  ctx.commitLanding(adoptable.read, { key, view, page: landedPage, start: (landedPage - 1) * landedSize, guard: adoptable.guard, mark: adoptable.mark });
  ctx.openMarks.current.prefetch = null;
  ctx.releaseMarks();
  ctx.setLanded(null);
}

type SettleCtx<TData, TCursor> = { setSettleListener: Guard["setSettleListener"]; live: Ref<PagesLive<TData, TCursor>>; keyRef: Ref<string>; refreshRef: Ref<(reason: FetchReason) => void> };

/** A settled insert or delete moves rows between pages; one frame later the page loads again, unless a request of its own already ran. */
export function refreshOnSettle<TData, TCursor>({ setSettleListener, live, keyRef, refreshRef }: SettleCtx<TData, TCursor>): () => void {
  let cancel: (() => void) | null = null;
  setSettleListener(() => {
    if (cancel !== null || live.current.options.refreshAfterSave === false) return;
    const keyAtSettle = keyRef.current;
    cancel = scheduleFrame(() => {
      cancel = null;
      if (keyRef.current === keyAtSettle) refreshRef.current("save");
    });
  });
  return () => {
    setSettleListener(null);
    cancel?.();
  };
}

type ChangeCtx<TData, TCursor> = {
  handledChanges: Ref<WeakSet<object>>; deleted: Ref<Set<string>>; live: Ref<PagesLive<TData, TCursor>>; setSettled: Dispatch<SetStateAction<Settled<TData>>>;
  dropPrefetch: () => void; requestReshape: (when: "soon") => void; updateRowOf: Guard["updateRowOf"];
};

export function applyPageChange<TData, TCursor>(ctx: ChangeCtx<TData, TCursor>, next: readonly TData[], change: DataChange<TData>) {
  const { handledChanges, live } = ctx;
  if (handledChanges.current.has(change)) return;
  handledChanges.current.add(change);
  trackDeletes(ctx.deleted.current, change);
  // oxlint-disable-next-line typescript/no-useless-default-assignment -- a change from plain JS can come without `ops`
  const { ops = [] } = change;
  if (ops.some((op) => op.type !== "update")) ctx.dropPrefetch();
  // `next` is the grid's snapshot and can predate a page that landed since; replaying the operations on the latest rows keeps it.
  ctx.setSettled((prev) => ({ ...prev, rows: ops.length ? emittedWhenSame(applyChangeWith(prev.rows, change, live.current.options.getRowId, { rowOfUpdate: ctx.updateRowOf(change) }), next) : next }));
  if (change.source === "stream" && ops.some((op) => op.type === "delete")) ctx.requestReshape("soon");
  live.current.options.onDataChange?.(next, change);
}
