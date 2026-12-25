"use client";

import type { ColumnPin, Resolved } from "../types";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { getElementStore, type ScrollSnapshot } from "./use-scroll-snapshot";
import { createVelocityEstimator, resumeSettleRetry, updateVelocityEstimate, VELOCITY_OVERSCAN_CAP_PX, type VelocityEstimator } from "./velocity-estimator";
import { at } from "../lib/typed";

/** {@link useColumnWindow} options. */
export type UseColumnWindowOptions = {
  /** Resolved px width per visible column, in display order. */
  widths: number[];
  /** Pin state per visible column, in the same display order as `widths`. */
  pins: (ColumnPin | undefined)[];
  /** Extra unpinned columns rendered beyond the visible viewport on each side. */
  overscan?: number | undefined;
  /** Marker column width (px), 0 when `rowMarkers` is 'none'; shifts the viewport band into the real DOM coordinate space, which includes the marker track (`layout.totalWidth`). */
  markerWidth?: number | undefined;
  /** Full content width (px, includes the marker track) — clamps the trailing viewport edge to match pin-right's `min(viewport, content)` anchor so the window never renders past the pinned cell's visual position. */
  contentWidth?: number | undefined;
};

/** SSR-safe / no-element preview: first N unpinned columns plus all pinned ones. */
const INITIAL_PREVIEW_COUNT = 20;

function cumulativeRights(widths: number[]): number[] {
  const rights = new Array<number>(widths.length);
  let acc = 0;
  for (let i = 0; i < widths.length; i++) {
    acc += at(widths, i);
    rights[i] = acc;
  }
  return rights;
}

/** First index whose cumulative right edge exceeds `x` (binary search over sorted `rights`). */
function findFirstIndexPast(rights: number[], x: number): number {
  let lo = 0;
  let hi = rights.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (at(rights, mid) <= x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** First index whose cumulative right edge is >= `x` (lower bound) — the last column still intersecting `x`. */
function findLastIndexAt(rights: number[], x: number): number {
  let lo = 0;
  let hi = rights.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (at(rights, mid) < x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function buildIndices(
  widths: number[],
  pins: (ColumnPin | undefined)[],
  unpinnedStart: number,
  unpinnedEnd: number,
): number[] {
  const indices: number[] = [];
  for (let i = 0; i < widths.length; i++) {
    if (pins[i] === "start") indices.push(i);
  }
  for (let i = Math.max(0, unpinnedStart); i < Math.min(widths.length, unpinnedEnd); i++) {
    if (pins[i] === undefined) indices.push(i);
  }
  for (let i = 0; i < widths.length; i++) {
    if (pins[i] === "end") indices.push(i);
  }
  return indices;
}

function initialIndices(widths: number[], pins: (ColumnPin | undefined)[]): number[] {
  return buildIndices(widths, pins, 0, Math.min(widths.length, INITIAL_PREVIEW_COUNT));
}

function computeIndices(snapshot: ScrollSnapshot, opts: Resolved<UseColumnWindowOptions>, velocityPx: number): number[] {
  const { widths, pins, overscan, markerWidth, contentWidth } = opts;
  if (widths.length === 0) return [];

  let pinnedLeftWidth = 0;
  let pinnedRightWidth = 0;
  for (let i = 0; i < widths.length; i++) {
    if (pins[i] === "start") pinnedLeftWidth += at(widths, i);
    if (pins[i] === "end") pinnedRightWidth += at(widths, i);
  }

  // dir="rtl" scroll containers report scrollLeft <= 0 growing negative as the user scrolls;
  // normalize to the same rightward-positive axis the cumulative widths are built on.
  // Blank columns follow the content, so the scroll can pass it: the window then stays at the last columns.
  const scrollLeft = Math.min(Math.abs(snapshot.scrollLeft), contentWidth > 0 && snapshot.clientWidth > 0 ? Math.max(0, contentWidth - snapshot.clientWidth) : Infinity);

  // When content is narrower than the viewport, the trailing edge is the content's own edge, not the viewport's.
  const effectiveClientWidth = contentWidth > 0 ? Math.min(snapshot.clientWidth, contentWidth) : snapshot.clientWidth;

  // `rights` excludes the marker track; that nets out on the start side but not on viewEnd, which needs an explicit -markerWidth.
  const viewStart = scrollLeft + pinnedLeftWidth;
  const viewEnd = scrollLeft + effectiveClientWidth - pinnedRightWidth - markerWidth;

  const rights = cumulativeRights(widths);
  const startIndex = findFirstIndexPast(rights, viewStart);
  // Lower-bound search + 1: the column at findLastIndexAt is still partially visible at viewEnd.
  const endIndex = findLastIndexAt(rights, viewEnd) + 1;

  // Velocity overscan biases the leading edge only, like useRowWindow. Columns differ in width, so the
  // px-to-column count divides by the average width of the visible band. A coarse count is enough: the
  // guarantee is that the transform never scrolls past rendered content.
  const visibleCount = Math.max(1, endIndex - startIndex);
  const avgColWidth = Math.max(1, (rights[endIndex - 1] ?? effectiveClientWidth) - (rights[startIndex - 1] ?? 0)) / visibleCount;
  // Same px cap as useRowWindow, so a narrow viewport does not undershoot the worst single-tick delta.
  const maxVelocityCols = Math.max(Math.ceil((effectiveClientWidth / avgColWidth) * 2), Math.ceil(VELOCITY_OVERSCAN_CAP_PX / avgColWidth));
  const velocityCols = Math.min(maxVelocityCols, Math.max(0, Math.ceil(velocityPx / avgColWidth) - 1));
  const scrollingToStart = snapshot.directionLeft < 0;
  const startOverscan = scrollingToStart ? overscan + velocityCols : overscan;
  const endOverscan = scrollingToStart ? overscan : overscan + velocityCols;

  return buildIndices(widths, pins, startIndex - startOverscan, endIndex + endOverscan);
}

function indicesEqual(a: number[], b: number[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/**
 * Computes the virtualized column-index set (display order) to render, driven by the scroll
 * element's live horizontal scroll position + width. Mirrors {@link useRowWindow}'s
 * SSR-safe-initial / binary-search / requestFlush-while-scrolling machinery, on the column axis:
 * all pinned-left indices, then the contiguous unpinned window intersecting the visible
 * (non-pinned) viewport band `[scrollLeft + pinnedLeftWidth, scrollLeft + min(clientWidth, contentWidth) - pinnedRightWidth]`
 * with `+-overscan`, then all pinned-right indices. Pinned columns always render (they're in
 * the set by construction, independent of scrollLeft), so they never blank or lose focus.
 * `scrollLeft` is normalized with `Math.abs` so `dir="rtl"` containers (which report it <= 0)
 * compute the same band as LTR, and the band's trailing edge includes any column it only
 * partially intersects, so the viewport's last pixel column is never dropped. The `min(clientWidth,
 * contentWidth)` clamp mirrors pin-right's visual anchor so the window never renders a
 * column past where the pinned-right cell actually sits when content is narrower than the viewport.
 *
 * Render-phase notes (React Compiler): same as {@link useRowWindow} — element, estimate, and
 * snapshot are state (a render-time getSnapshot() call would be memoized per element identity
 * and serve a stale snapshot on tick re-renders), and the render-time useMemo is the heal, so a
 * widths/pins change (hide, resize, pin) recomputes the index set in the same render instead of
 * one frame after.
 */
export function useColumnWindow(
  scrollRef: RefObject<HTMLElement | null>,
  opts: UseColumnWindowOptions,
): { indices: number[] } {
  // The horizontal scroll var tracks every pixel like the row canvas, so the
  // window only needs to cover the gap to the next recompute — 1 column of overscan is enough.
  const { widths, pins, overscan = 1, markerWidth = 0, contentWidth = 0 } = opts;
  const resolvedOpts = { widths, pins, overscan, markerWidth, contentWidth };

  // Tracked in state (a render-time ref read bails the compiler); the watcher below picks up the
  // element on any render after it attaches, so a ref that sets post-mount still heals.
  const [element, setElement] = useState<HTMLElement | null>(null);

  // The scroll snapshot is state: the React Compiler memoizes a render-time getSnapshot() per element and
  // serves a stale one on tick re-renders. The token forces a recompute when a write leaves the values
  // unchanged, such as at a velocity-cap plateau.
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
  const computed = useMemo(
    () =>
      tick.snapshot
        ? computeIndices(tick.snapshot, { widths, pins, overscan, markerWidth, contentWidth }, tick.estimate)
        : overscan === Infinity ? buildIndices(widths, pins, 0, widths.length) : initialIndices(widths, pins),
    [tick, widths, pins, overscan, markerWidth, contentWidth],
  );
  // A width change that keeps the same columns keeps the array, so the memoized rows skip a column resize step.
  const [kept, setKept] = useState(computed);
  const unchanged = kept === computed || indicesEqual(kept, computed);
  if (!unchanged) setKept(computed);
  const indices = unchanged ? kept : computed;

  // The listener's skip-compare cache: the last committed index set, synced post-commit
  // (pre-paint) so a tick never compares against a set a render has already superseded.
  const indicesRef = useRef<number[] | null>(null);
  useLayoutEffect(() => {
    indicesRef.current = indices;
  });

  // A scroll that leaves the columns alone keeps the old snapshot, so columns that arrive later need the live position.
  useLayoutEffect(() => {
    if (!element) return;
    const snapshot = getElementStore(element).getSnapshot();
    const next = computeIndices(snapshot, { widths, pins, overscan, markerWidth, contentWidth }, 0);
    const shown = new Set(indicesRef.current);
    if (next.some((index) => !shown.has(index))) setTick((prev) => ({ estimate: prev.estimate, snapshot, token: prev.token + 1 }));
  }, [element, widths, pins, overscan, markerWidth, contentWidth]);

  // Own estimator instance: state lives per hook, not in the shared element store.
  // Same feed discipline as useRowWindow: only the listener/heal paths below update it.
  const velocityRef = useRef<VelocityEstimator>(createVelocityEstimator());

  useEffect(() => {
    if (!element) return;
    const store = getElementStore(element);

    // The retry timer fires this outside a store notify() cycle, so it calls setTick, never flushSync or requestFlush.
    const onIdleReset = () => {
      const est = velocityRef.current.estimate;
      const snap = store.getSnapshot();
      const next = computeIndices(snap, resolvedOpts, est);
      const prev = indicesRef.current;
      if (prev && indicesEqual(prev, next)) return;
      setTick((prevTick) => ({ estimate: est, snapshot: snap, token: prevTick.token + 1 }));
    };

    const recompute = () => {
      const snap = store.getSnapshot();
      const est = updateVelocityEstimate(velocityRef.current, snap.deltaLeft, snap.isScrolling, onIdleReset);
      const next = computeIndices(snap, resolvedOpts, est);
      const prev = indicesRef.current;
      if (prev && indicesEqual(prev, next)) return;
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
  }, [element, widths, pins, overscan, markerWidth, contentWidth]);

  return { indices };
}
