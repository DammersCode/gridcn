"use client";

import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import type { DataChange, SaveAck, SaveContext } from "@/registry/default/blocks/data-grid/data-grid";
import { callIsolated, isThenable } from "@/registry/default/blocks/data-grid/data-grid-sdk";
// file-local declaration, so the literal below typechecks in consumers without @types/node
declare const process: { env: { NODE_ENV?: string | undefined } };

const warnedPolicies = new WeakSet<object>();

/** What `refreshAfterSave` sees when it decides: the saves that settled since the last refresh. */
export type SaveRefreshReport = {
  /** Saves the server accepted (`onSave` returned a promise that resolved with nothing or without `rejected`). */
  saved: number;
  /** Saves that resolved with `{ rejected }`. */
  rejected: number;
  /** Saves whose `onSave` threw or whose promise rejected. */
  failed: number;
  /** The changes of those saves, oldest first, at most 100, for a policy that decides per change. */
  changes: readonly DataChange<unknown>[];
  /** Saves still in flight when the decision runs; above 0 only when the 10 second wait forced it. */
  pending: number;
};

/** The report as the hook sees it, with the changes typed by the row. */
export type SaveRefreshReportOf<TData> = Omit<SaveRefreshReport, "changes"> & { changes: readonly DataChange<TData>[] };

type SaveState<TData> = {
  inflight: number;
  counts: { saved: number; rejected: number; failed: number };
  changes: DataChange<TData>[];
  scheduled: boolean;
  settleTimer: ReturnType<typeof setTimeout> | null;
  mounted: boolean;
  waitExpired: boolean;
  maxWait: ReturnType<typeof setTimeout> | null;
};

/**
 * When the hook fetches again after `onSave` settles.
 * - `"settled"`: once, after every save in flight has settled (or after 10 seconds, so one stuck save cannot stop the refresh). A burst of saves costs one request. After the 10 seconds, each save still in flight refreshes when it settles, until a new save starts a new wait.
 * - `"each"`: after saves settle, without waiting for the saves still in flight. Saves that settle in the same task share one refresh.
 * - `false`: never. Call `refresh()` yourself.
 * - a function: once after every save in flight has settled (or after the same 10 seconds), when it returns `true`. A throw counts as `false`.
 *
 * Only a promise from `onSave` counts as a save: a handler that returns nothing has not told the grid when the server has the change, so it never triggers a refresh (call `refresh()` yourself). A refresh needs at least one save the server answered; saves that all threw skip it.
 */
export type SaveRefreshPolicy = false | "each" | "settled" | ((report: SaveRefreshReport) => boolean);

/** The save options of the server rows hooks: the save handler and when the hook fetches again after it. */
export type SaveRefreshOptions<TData> = {
  /** Saves a change. Spread through `gridProps.onSave`; it behaves as the `DataGridProvider` prop of the same name. */
  onSave?: ((change: DataChange<TData>, ctx: SaveContext) => void | Promise<SaveAck<TData>>) | undefined;
  /** Default `"settled"` while `onSave` is set. */
  refreshAfterSave?: SaveRefreshPolicy | undefined;
};

/** Longest wait for saves in flight before the `"settled"` policies decide anyway, so one save that never settles cannot stop every later refresh. */
export const SAVE_REFRESH_MAX_WAIT_MS = 10_000;

type SaveFn<TData> = (change: DataChange<TData>, ctx: SaveContext) => void | Promise<SaveAck<TData>>;

/**
 * Wraps the caller's `onSave` so the hook refreshes after saves settle by the caller's policy. `onSave` is `undefined` without an
 * `onSave` option, so spreading `gridProps` never overrides a provider `onSave` of your own. `wrapSave` tracks a provider `onSave` the same way.
 */
export function useSaveRefresh<TData>(options: SaveRefreshOptions<TData> = {}, refresh: (report: SaveRefreshReportOf<TData>) => void): { onSave: SaveFn<TData> | undefined; wrapSave: (save: SaveFn<TData>) => SaveFn<TData> } {
  const live = useRef({ options, refresh });
  useLayoutEffect(() => {
    live.current = { options, refresh };
  });
  const state = useRef<SaveState<TData>>({ inflight: 0, counts: { saved: 0, rejected: 0, failed: 0 }, changes: [], scheduled: false, settleTimer: null, mounted: true, waitExpired: false, maxWait: null });
  useEffect(() => {
    const current = state.current;
    current.mounted = true;
    return () => {
      current.mounted = false;
      if (current.maxWait !== null) clearTimeout(current.maxWait);
      if (current.settleTimer !== null) clearTimeout(current.settleTimer);
      current.maxWait = null;
      current.settleTimer = null;
      current.scheduled = false;
    };
  }, []);

  const decide = useCallback((force = false) => {
    const current = state.current;
    current.scheduled = false;
    current.settleTimer = null;
    if (current.maxWait !== null && (force || current.inflight === 0)) {
      clearTimeout(current.maxWait);
      current.maxWait = null;
    }
    if (!current.mounted) return;
    const policy = live.current.options.refreshAfterSave ?? "settled";
    if (policy === false) {
      current.counts = { saved: 0, rejected: 0, failed: 0 };
      current.changes = [];
      return;
    }
    if (policy !== "each" && current.inflight > 0 && !force) return;
    if (current.counts.saved + current.counts.rejected === 0) {
      current.counts = { saved: 0, rejected: 0, failed: 0 };
      current.changes = [];
      if (force) current.waitExpired = true;
      return;
    }
    current.waitExpired = (force || current.waitExpired) && current.inflight > 0;
    const report: SaveRefreshReportOf<TData> = { ...current.counts, changes: current.changes, pending: current.inflight };
    current.counts = { saved: 0, rejected: 0, failed: 0 };
    current.changes = [];
    if (typeof policy === "function") {
      let wanted: unknown = false;
      callIsolated("refreshAfterSave threw:", () => (wanted = policy(report)), "[data-grid-server]");
      if (process.env.NODE_ENV !== "production" && isThenable(wanted) && !warnedPolicies.has(policy)) {
        warnedPolicies.add(policy);
        console.warn("[data-grid-server] refreshAfterSave returned a promise, so the grid refreshes without waiting for it. Return a boolean synchronously.");
      }
      if (!wanted) return;
    }
    live.current.refresh(report);
  }, []);

  const settle = useCallback(
    (kind: "saved" | "rejected" | "failed", change: DataChange<TData>) => {
      const current = state.current;
      current.counts[kind] += 1;
      if (current.changes.length < 100) current.changes.push(change);
      if (current.scheduled) return;
      current.scheduled = true;
      current.settleTimer = setTimeout(() => decide(current.waitExpired), 0); // after the grid has settled the row, so the refresh sees it as saved
    },
    [decide],
  );

  const hasSave = options.onSave !== undefined;
  const track = useCallback(
    (run: SaveFn<TData>, change: DataChange<TData>, ctx: SaveContext): void | Promise<SaveAck<TData>> => {
      let result: void | Promise<SaveAck<TData>>;
      try {
        result = run(change, ctx);
      } catch (error) {
        settle("failed", change);
        throw error;
      }
      if (!isThenable(result)) return result;
      state.current.inflight += 1;
      if (state.current.maxWait === null) {
        state.current.waitExpired = false;
        state.current.maxWait = setTimeout(() => decide(true), SAVE_REFRESH_MAX_WAIT_MS);
      }
      return Promise.resolve(result).then(
        (ack) => {
          state.current.inflight -= 1;
          settle(ack && (ack.rejected?.length ?? 0) > 0 ? "rejected" : "saved", change);
          return ack;
        },
        (error: unknown) => {
          state.current.inflight -= 1;
          settle("failed", change);
          throw error;
        },
      );
    },
    [settle, decide],
  );
  const onSave = useCallback(
    (change: DataChange<TData>, ctx: SaveContext) => {
      const run = live.current.options.onSave;
      return run ? track(run, change, ctx) : undefined;
    },
    [track],
  );
  const wrapSave = useCallback((save: SaveFn<TData>): SaveFn<TData> => (change, ctx) => track(save, change, ctx), [track]);
  return { onSave: hasSave ? onSave : undefined, wrapSave };
}
