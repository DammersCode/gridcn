"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import type { Resolved } from "../types";
import type { RowGeometry } from "./row-geometry";
import { anchoredScrollTop } from "./scroll-anchor";
import { getElementStore, INITIAL_SNAPSHOT, type ScrollSnapshot } from "./use-scroll-snapshot";
import { createVelocityEstimator, resumeSettleRetry, updateVelocityEstimate, VELOCITY_OVERSCAN_CAP_PX, type VelocityEstimator } from "./velocity-estimator";

const sameWindow = (a: RowWindow, b: RowWindow) => a.start === b.start && a.end === b.end && a.inView?.start === b.inView?.start && a.inView?.end === b.inView?.end;

/** Inclusive-exclusive data-row window: rows `[start, end)` renders, plus its px top. */
export type RowWindow = {
  start: number;
  end: number;
  windowTop: number;
  /**
   * False only for the one render before the scroll element is attached and its mount effect has
   * measured it (`computeWindow`'s `!element` fallback) — that render's `{start,end}` is a guess
   * (empty on a client mount, a 30-row preview on the server and during hydration), and is always immediately
   * superseded by a real one in the same effect flush. Consumers gating `onRenderedRowsChange` on this
   * skip notifying for it, so a fresh mount fires the callback once (the real window),
   * not twice (guess, then correction) — same data either way, just the transient guess suppressed.
   */
  measured: boolean;
  /** The scroll element this window is measured against; null until it attaches. */
  element: HTMLElement | null;
  /** With `overscan: Infinity`, the rows a virtualized grid would render: `onRenderedRowsChange` reports these, so a server source fetches only them. */
  inView?: { start: number; end: number } | undefined;
};

/** {@link useRowWindow} options. */
export type UseRowWindowOptions = {
  rowCount: number;
  rowHeight: number;
  /** Height of the sticky header track plus any pinned-top band; data row `i` starts at `dataRowTop + offsetOf(i)`. */
  dataRowTop: number;
  /** Pinned-bottom band height (px) — shrinks the effective viewport bottom so the row window never renders rows the band would cover. 0 when there's no pinned-bottom band. */
  bottomInset?: number | undefined;
  /** Extra rows rendered beyond the visible viewport on each side; `Infinity` renders every row. */
  overscan?: number | undefined;
  /** Row offsets when rows differ in height; without it, or when uniform, rows are `rowHeight` apart. */
  rowGeometry?: RowGeometry | undefined;
};

type WindowOpts = Resolved<Omit<UseRowWindowOptions, "rowGeometry">> & { rowGeometry: RowGeometry | undefined };

/** The geometry when rows differ in height; null keeps the uniform arithmetic. */
const variableOf = (geometry: RowGeometry | undefined) => (geometry && geometry.uniform === null ? geometry : null);

/** Cap on the rendered rows of a virtualized window; `overscan: Infinity` renders every row. The root bounds an unbounded-height grid, so only a huge viewport reaches it. */
export const MAX_RENDERED_ROWS = 200;

/** Sub-pixel scroll offsets past the end, such as under fractional zoom, are not a shrink. */
const CLAMP_TOLERANCE_PX = 1;

/** Rows rendered while the measured viewport height is 0 (a test environment without layout, or a hidden grid). */
const ZERO_HEIGHT_ROWS = 10;

/** Rows the server renders (and the client hydrates) before the scroll element's height is known. */
const SERVER_PREVIEW_ROWS = 30;

const subscribeNever = () => () => {};

/** True while the server renders and while the client hydrates that HTML; false for a client-only mount. */
function useServerPass(): boolean {
  return useSyncExternalStore(subscribeNever, () => false, () => true);
}

/** The largest scrollTop the content allows; it matches the content height the root sets. */
function maxScrollTop({ rowCount, rowHeight, dataRowTop, bottomInset, rowGeometry }: WindowOpts, clientHeight: number): number {
  const rowsHeight = variableOf(rowGeometry)?.total ?? rowCount * rowHeight;
  return Math.max(0, dataRowTop + rowsHeight + bottomInset - clientHeight);
}

/**
 * The scroll position the rows had before this commit: the live scrollTop, which also holds direct
 * writes such as scroll-into-view, unless the browser already clamped it to shorter content; then
 * the store snapshot from the last scroll event.
 */
function scrollTopBeforeCommit(element: HTMLElement, maxTop: number): number {
  const live = getElementStore(element).readVirtualTop();
  const snapshotTop = getElementStore(element).getSnapshot().scrollTop;
  return live < snapshotTop && live >= maxTop - CLAMP_TOLERANCE_PX ? snapshotTop : live;
}

/**
 * The scroll top that keeps the rows in place across a commit, or `null`. A height change above the first visible row
 * shifts it by the offset delta; a scrolled grid also shifts by a change of the space above data row 0, such as the error bar.
 */
function anchorTarget(input: { element: HTMLElement; snapshot: ScrollSnapshot; previousGeometry: RowGeometry | undefined; rowGeometry: RowGeometry | undefined; maxTop: number; topShift: number; viewport: number }): number | null {
  const { element, snapshot, previousGeometry, rowGeometry, maxTop, topShift } = input;
  // Checked before the scrollTop read, which forces layout: a uniform geometry is new on every row-count change.
  const mayMove = previousGeometry !== rowGeometry && (previousGeometry?.uniform === null || rowGeometry?.uniform === null);
  if (mayMove) return anchoredScrollTop(previousGeometry, rowGeometry, scrollTopBeforeCommit(element, maxTop), snapshot.isScrolling && snapshot.directionTop < 0 ? input.viewport : 0);
  const top = topShift === 0 ? 0 : scrollTopBeforeCommit(element, maxTop);
  return top > 0 ? top + topShift : null;
}

/** Leading velocity rows and the window edges for rows of different heights: each px distance resolves through `indexAt`. */
function variableWindow(geometry: RowGeometry, top: number, bottom: number, velocityPx: number, overscan: number, scrollingUp: boolean) {
  const { indexAt } = geometry;
  const first = indexAt(top);
  const last = indexAt(bottom);
  const reach = Math.min(Math.max(2 * (bottom - top), VELOCITY_OVERSCAN_CAP_PX), velocityPx);
  const velocityRows = Math.max(0, (scrollingUp ? first - indexAt(top - reach) : indexAt(bottom + reach) - last) - 1);
  const startOverscan = overscan + (scrollingUp ? velocityRows : 0);
  const endOverscan = overscan + (scrollingUp ? 0 : velocityRows);
  return { start: Math.max(0, first - startOverscan), end: last + 1 + endOverscan };
}

function computeWindow(
  element: HTMLElement | null,
  snapshot: ScrollSnapshot,
  opts: WindowOpts,
  velocityPx: number,
  previewRows = 0,
): RowWindow {
  const { rowCount, rowHeight, dataRowTop, bottomInset, overscan, rowGeometry } = opts;
  if (overscan === Infinity) {
    const inView = computeWindow(element, snapshot, { ...opts, overscan: 1 }, velocityPx, previewRows);
    return { start: 0, end: rowCount, windowTop: 0, measured: inView.measured, element, inView: { start: inView.start, end: inView.end } };
  }
  if (!element) {
    return { start: 0, end: Math.min(rowCount, previewRows), windowTop: 0, measured: false, element: null };
  }
  const { clientHeight: rawClientHeight, directionTop } = snapshot;
  // A shrunken row count leaves the snapshot past the end until the browser clamps the scroll.
  const scrollTop = Math.min(snapshot.scrollTop, maxScrollTop(opts, rawClientHeight));
  const clientHeight = rawClientHeight === 0 ? ZERO_HEIGHT_ROWS * rowHeight : Math.max(0, rawClientHeight - bottomInset);
  const variable = variableOf(rowGeometry);
  if (variable) {
    const edges = variableWindow(variable, scrollTop - dataRowTop, scrollTop + clientHeight - dataRowTop, velocityPx, overscan, directionTop < 0);
    const end = Math.min(rowCount, edges.end, edges.start + MAX_RENDERED_ROWS);
    return { start: edges.start, end: Math.max(edges.start, end), windowTop: variable.offsetOf(edges.start), measured: true, element };
  }
  // Velocity overscan widens the leading edge only; -1 row, so sub-row jitter adds nothing beyond the base `overscan`.
  // The cap is in px: a small viewport would otherwise cap below the worst-case thumb-drag delta (about 1500px).
  const maxVelocityRows = Math.max(
    Math.ceil((clientHeight / rowHeight) * 2), // >= 2 viewports of buffer
    Math.ceil(VELOCITY_OVERSCAN_CAP_PX / rowHeight),
  );
  const velocityRows = Math.min(maxVelocityRows, Math.max(0, Math.ceil(velocityPx / rowHeight) - 1));
  const leadingOverscan = overscan + velocityRows;
  const scrollingUp = directionTop < 0;
  const startOverscan = scrollingUp ? leadingOverscan : overscan;
  const endOverscan = scrollingUp ? overscan : leadingOverscan;
  const start = Math.max(0, Math.floor((scrollTop - dataRowTop) / rowHeight) - startOverscan);
  let end = Math.min(rowCount, Math.ceil((scrollTop + clientHeight - dataRowTop) / rowHeight) + endOverscan);
  if (end - start > MAX_RENDERED_ROWS) {
    end = start + MAX_RENDERED_ROWS;
  }
  return { start, end: Math.max(start, end), windowTop: start * rowHeight, measured: true, element };
}

/**
 * Computes the virtualized data-row range `[start, end)` to render, driven by an element's live
 * scroll position + size. The header is in-flow inside the scroll container, so data row `i`
 * sits at `dataRowTop + offsetOf(i)` (`i * rowHeight` without a variable `rowGeometry`).
 *
 * Commit timing avoids blank frames: the store listener recomputes the row window and only triggers a re-render when `{start,end}`
 * actually changed (scrolling within the overscan buffer is a no-op). A changed window is queued
 * via {@link ElementStore.requestFlush} rather than flushed here directly — the store drains every
 * listener's queued update (this hook's + {@link useColumnWindow}'s) into a single `flushSync` once
 * per tick, so a diagonal scroll that moves both windows in the same event still commits once. The
 * new rows land synchronously inside the scroll event — before the compositor's next paint — instead
 * of risking a deferred React commit that lets the compositor reveal unrendered rows.
 *
 * Render-phase notes (React Compiler): the element, the velocity estimate, and the scroll
 * snapshot are all state (a render-time ref read bails compilation; a render-time getSnapshot()
 * call would be memoized per element identity and serve a stale snapshot on tick re-renders).
 * The render-time useMemo is the heal: an element attach, an opts change, or a flushed tick
 * (new snapshot state) all recompute the window in the SAME render, so nothing can lag a
 * change that shrinks the grid below a committed window.
 */
export function useRowWindow(scrollRef: RefObject<HTMLElement | null>, opts: UseRowWindowOptions): RowWindow {
  // The canvas transform tracks every scroll pixel, so overscan only needs to
  // cover the gap between a scroll tick and the next window recompute — 1 row is enough.
  const { rowCount, rowHeight, dataRowTop, bottomInset = 0, overscan = 1, rowGeometry } = opts;
  const resolvedOpts = { rowCount, rowHeight, dataRowTop, bottomInset, overscan, rowGeometry };

  // Tracked in state (a render-time ref read bails the compiler); the watcher below picks up the
  // element on any render after it attaches, so a ref that sets post-mount still heals.
  const [element, setElement] = useState<HTMLElement | null>(null);

  // State, not a render-time read: the compiler memoizes getSnapshot() per element and would serve a stale snapshot.
  // The token recomputes the memo on a write with unchanged values, such as a velocity-cap plateau.
  const [tick, setTick] = useState<{ estimate: number; snapshot: ScrollSnapshot | null; token: number }>({
    estimate: 0,
    snapshot: null,
    token: 0,
  });

  // oxlint-disable-next-line react-hooks/exhaustive-deps -- no deps on purpose: ref.current changes are invisible to deps, and the guarded setState converges
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (el !== element) {
      setElement(el);
      setTick((prev) => ({ estimate: prev.estimate, snapshot: el ? getElementStore(el).getSnapshot() : null, token: prev.token + 1 }));
    }
  });

  // Inline opts object (not the per-render `resolvedOpts`): every value the memo callback reads
  // must be a declared dep for the React Compiler to preserve the manual memoization.
  const previewRows = useServerPass() ? SERVER_PREVIEW_ROWS : 0;
  const rowWindow = useMemo(
    () => computeWindow(element, element ? (tick.snapshot ?? INITIAL_SNAPSHOT) : INITIAL_SNAPSHOT, { rowCount, rowHeight, dataRowTop, bottomInset, overscan, rowGeometry }, tick.estimate, previewRows),
    [element, tick, rowCount, rowHeight, dataRowTop, bottomInset, overscan, rowGeometry, previewRows],
  );

  // The listener's skip-compare cache: the last committed window, synced post-commit (pre-paint)
  // so a tick never compares against a window a render has already superseded.
  const windowRef = useRef<RowWindow | null>(null);
  useLayoutEffect(() => {
    windowRef.current = rowWindow;
  });

  // The browser clamps a shrunken scroll after this commit, so the clamp lands here before paint.
  // Only a shrink clamps; an overscroll bounce or a sub-pixel zoom offset stays with the browser.
  // A height change above the first visible row shifts the scroll by its offset delta.
  const maxTopRef = useRef<number | null>(null);
  const anchorGeometryRef = useRef(rowGeometry);
  const anchorDataRowTopRef = useRef(dataRowTop);
  // oxlint-disable-next-line react-hooks/exhaustive-deps -- no deps on purpose: ref.current changes are invisible to deps, and the guarded setState converges
  useLayoutEffect(() => {
    const snapshot = tick.snapshot;
    const previousGeometry = anchorGeometryRef.current;
    anchorGeometryRef.current = rowGeometry;
    const topShift = dataRowTop - anchorDataRowTopRef.current;
    anchorDataRowTopRef.current = dataRowTop;
    if (!element || !snapshot) return;
    const maxTop = maxScrollTop({ rowCount, rowHeight, dataRowTop, bottomInset, overscan, rowGeometry }, snapshot.clientHeight);
    const previous = maxTopRef.current;
    maxTopRef.current = maxTop;
    const anchored = anchorTarget({ element, snapshot, previousGeometry, rowGeometry, maxTop, topShift, viewport: snapshot.clientHeight - dataRowTop - bottomInset });
    if (anchored !== null) {
      const moved = getElementStore(element).anchorScrollTop(anchored, maxTop);
      setTick((prev) => ({ estimate: prev.estimate, snapshot: moved, token: prev.token + 1 }));
      return;
    }
    if (previous === null || maxTop >= previous || snapshot.scrollTop <= maxTop + CLAMP_TOLERANCE_PX) return;
    const clamped = getElementStore(element).clampScrollTop(maxTop);
    // The scroll event of the clamp finds the window unchanged, so the snapshot a later growth reads is set here.
    setTick((prev) => ({ estimate: prev.estimate, snapshot: clamped, token: prev.token + 1 }));
  });

  // One estimator per hook instance: state lives in the hook, not the shared element store,
  // since the store is per-element and several row-window consumers can tune overscan apart.
  // Fed only from the listener/heal paths below, so a snapshot's delta is never counted twice.
  const velocityRef = useRef<VelocityEstimator>(createVelocityEstimator());

  useEffect(() => {
    if (!element) return;
    const store = getElementStore(element);

    // The retry timer fires this when an idle reset has no scroll tick to ride on. A plain setTick: the timer runs outside notify(),
    // and the re-render recomputes the shrunken window in the memo.
    const onIdleReset = () => {
      const est = velocityRef.current.estimate;
      const snap = store.getSnapshot();
      const next = computeWindow(element, snap, resolvedOpts, est);
      const prev = windowRef.current;
      if (prev && sameWindow(prev, next)) return;
      setTick((prevTick) => ({ estimate: est, snapshot: snap, token: prevTick.token + 1 }));
    };

    const recompute = () => {
      const snap = store.getSnapshot();
      const est = updateVelocityEstimate(velocityRef.current, snap.deltaTop, snap.isScrolling, onIdleReset, Math.max(0, snap.clientHeight - resolvedOpts.bottomInset));
      const next = computeWindow(element, snap, resolvedOpts, est);
      const prev = windowRef.current;
      if (prev && sameWindow(prev, next)) return;
      // Enqueue instead of flushing directly — the store drains every listener's queued update
      // (row window + column window) into one flushSync after this tick's notify() finishes.
      store.requestFlush(() => setTick((prevTick) => ({ estimate: est, snapshot: snap, token: prevTick.token + 1 })));
    };

    const unsubscribe = store.subscribe(recompute);
    const velocity = velocityRef.current;
    // The previous run cleared a pending retry; without a new one the window parks at fling size.
    resumeSettleRetry(velocity, onIdleReset);
    return () => {
      unsubscribe();
      // Unmounting mid-wait must not fire setTick on a gone component after teardown.
      const pendingRetry = velocity.retryTimer;
      if (pendingRetry !== null) {
        clearTimeout(pendingRetry);
        velocity.retryTimer = null;
      }
    };
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [element, rowCount, rowHeight, dataRowTop, bottomInset, overscan, rowGeometry]);

  return rowWindow;
}
