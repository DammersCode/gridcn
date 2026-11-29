"use client";

import { useEffect, useLayoutEffect, useState, type RefObject } from "react";
import { flushSync } from "react-dom";
import { normalizeScrollLeft } from "./direction";

/** Live scroll geometry of a scroll element, shared by the row- and column-virtualization hooks. */
export type ScrollSnapshot = {
  scrollTop: number;
  scrollLeft: number;
  clientWidth: number;
  clientHeight: number;
  /** Carried on the snapshot (not re-read from the element) so consumers like useScrolledEdges never touch the DOM after a same-tick style write invalidates layout — see {@link readGeometry}. */
  scrollWidth: number;
  scrollHeight: number;
  /** True from the first scroll event until 150ms of inactivity (or native `scrollend`) — gates the flushSync anti-blank commit. */
  isScrolling: boolean;
  /** Signed px moved since the previous commit — raw per-tick velocity input for overscan sizing (computeWindow/computeIndices stay pure functions of this, no hidden state). */
  deltaTop: number;
  deltaLeft: number;
  /** Sign of the last nonzero `deltaTop` (-1 up, 1 down, 0 before any move); a tick that does not move keeps it, so a settle never reads as a turn. */
  directionTop: ScrollDirection;
  /** -1 toward the inline start, 1 toward the inline end, from the normalized scrollLeft (in `dir="rtl"` the raw scrollLeft falls as the scroll moves to the end); kept like {@link directionTop}. */
  directionLeft: ScrollDirection;
};

type ScrollDirection = -1 | 0 | 1;

export const INITIAL_SNAPSHOT: ScrollSnapshot = {
  scrollTop: 0,
  scrollLeft: 0,
  clientWidth: 0,
  clientHeight: 0,
  scrollWidth: 0,
  scrollHeight: 0,
  isScrolling: false,
  deltaTop: 0,
  deltaLeft: 0,
  directionTop: 0,
  directionLeft: 0,
};

/** Debounced isScrolling reset, re-armed every scroll tick — the safety net when `scrollend` doesn't fire (Safari has no support; jsdom declares the IDL attribute but never dispatches it). */
const ISSCROLLING_DEBOUNCE_MS = 150;
/** Largest distance (px) between the sticky track's top and the scroll position once the track has moved; Gecko keeps its sticky range and offset arithmetic small this way. */
const STICKY_TRACK_RANGE_PX = 1_000_000;
/** A track anchored at the top of the content is left alone up to this offset, so scroll jumps in grids below it never touch the track. */
const STICKY_TRACK_FREE_PX = 8_000_000;

/** Raw scroll-element geometry, all six properties read once. */
type ScrollGeometry = {
  scrollTop: number;
  scrollLeft: number;
  clientWidth: number;
  clientHeight: number;
  scrollWidth: number;
  scrollHeight: number;
};

/** One read pass over every geometry property `commit()` needs — called once per tick, before any style write, so nothing downstream forces a reflow by reading after a style write has already dirtied layout. */
function readGeometry(element: HTMLElement): ScrollGeometry {
  return {
    scrollTop: element.scrollTop,
    scrollLeft: element.scrollLeft,
    clientWidth: element.clientWidth,
    clientHeight: element.clientHeight,
    scrollWidth: element.scrollWidth,
    scrollHeight: element.scrollHeight,
  };
}

const directionOf = (delta: number, previous: ScrollDirection): ScrollDirection => (delta === 0 ? previous : delta < 0 ? -1 : 1);

function toSnapshot(geometry: ScrollGeometry, isScrolling: boolean, previous: ScrollSnapshot): ScrollSnapshot {
  const { scrollTop, scrollLeft } = geometry;
  const deltaTop = scrollTop - previous.scrollTop;
  const deltaLeft = scrollLeft - previous.scrollLeft;
  return {
    ...geometry,
    isScrolling,
    deltaTop,
    deltaLeft,
    directionTop: directionOf(deltaTop, previous.directionTop),
    directionLeft: directionOf(normalizeScrollLeft(scrollLeft) - normalizeScrollLeft(previous.scrollLeft), previous.directionLeft),
  };
}

/** Deltas and directions excluded on purpose: with equal scrollTop/scrollLeft the deltas are 0 and the directions carry over. */
function snapshotsEqual(a: ScrollSnapshot, b: ScrollSnapshot): boolean {
  return (
    a.scrollTop === b.scrollTop &&
    a.scrollLeft === b.scrollLeft &&
    a.clientWidth === b.clientWidth &&
    a.clientHeight === b.clientHeight &&
    a.scrollWidth === b.scrollWidth &&
    a.scrollHeight === b.scrollHeight &&
    a.isScrolling === b.isScrolling
  );
}

type ElementStore = {
  subscribe: (onChange: () => void) => () => void;
  getSnapshot: () => ScrollSnapshot;
  /** Registers the sticky Viewport element that receives the imperative `--grid-scroll-left` var write. */
  setViewportElement: (el: HTMLElement | null) => void;
  /** Registers the rows canvas, which sits `baseOffset` px below the viewport top and is translated up by the live scrollTop on every tick. */
  setCanvasOffset: (el: HTMLElement | null, baseOffset: number) => void;
  /**
   * Queues a window-change `forceUpdate` to commit once, after every listener in this tick's
   * `notify()` has run — the mechanism that collapses row- and column-window flushSync into a
   * single React commit per scroll tick. Only for listeners whose update is itself gated on a
   * computed value changing (row/column window); plain subscribers (e.g. {@link useElementDimensions})
   * update directly and must never route through this.
   */
  requestFlush: (fn: () => void) => void;
  /** Lowers scrollTop to `maxTop`, rewrites the canvas offset and the sticky track, and returns the refreshed snapshot without notifying the listeners. */
  clampScrollTop: (maxTop: number) => ScrollSnapshot;
  /** Sets scrollTop, rewrites the canvas offset and the sticky track, and returns the refreshed snapshot without notifying the listeners. */
  writeScrollTop: (top: number) => ScrollSnapshot;
};

/** Scroll offsets clamped to the scrollable range, so rubber-band overscroll never moves the canvas past its edges. */
function clampedOffsets(geometry: ScrollGeometry): { top: number; left: number } {
  const maxTop = Math.max(0, geometry.scrollHeight - geometry.clientHeight);
  const maxLeft = Math.max(0, geometry.scrollWidth - geometry.clientWidth);
  return {
    top: Math.min(Math.max(geometry.scrollTop, 0), maxTop),
    // One positive inline-start-relative axis for both directions (`dir="rtl"` reports scrollLeft
    // growing negative); the transform's sign lives in the --grid-dir var, so this write is direction-free.
    left: Math.min(normalizeScrollLeft(geometry.scrollLeft), maxLeft),
  };
}

/** Per-element cached subscribe/getSnapshot so repeated hook calls (row window, column window, …) share one store. */
const elementStores = new WeakMap<HTMLElement, ElementStore>();

/**
 * One shared snapshot + listener Set per element so every
 * subscriber is notified, not just the first, and isScrolling state isn't duplicated per hook.
 * Exported so other virtualization hooks (e.g. {@link useColumnWindow}) share the same element store
 * instead of double-subscribing to scroll/resize.
 */
export function getElementStore(element: HTMLElement): ElementStore {
  let store = elementStores.get(element);
  if (store) return store;

  // Seed "previous" from the element's own current position (not INITIAL_SNAPSHOT's 0,0): a
  // restored/SSR scroll position observed on first read is not scroll velocity, so delta must be 0.
  const seedGeometry = readGeometry(element);
  let snapshot = toSnapshot(seedGeometry, false, { ...INITIAL_SNAPSHOT, scrollTop: seedGeometry.scrollTop, scrollLeft: seedGeometry.scrollLeft });
  const listeners = new Set<() => void>();
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;
  let viewportElement: HTMLElement | null = null;
  let canvasElement: HTMLElement | null = null;
  let canvasBaseOffset = 0;
  let canvasScrollTop = 0;
  let stickyTrackTop = 0;
  let stickyTrackTopWritten = "";
  let scrollLeftWritten = "";
  let offsetsKnown = false;

  // Row/column window listeners enqueue here instead of flushing individually, so a tick makes one
  // commit — drained by a single flushSync/batch right after notify() finishes this tick.
  let pendingFlushes: Set<() => void> | null = null;

  const requestFlush = (fn: () => void) => {
    pendingFlushes ??= new Set();
    pendingFlushes.add(fn);
  };

  const notify = () => listeners.forEach((listener) => listener());

  // Only the horizontal offset is a CSS var (pinned cells read it); a changed inherited var restyles
  // the whole subtree, so a vertical tick must not rewrite it.
  const writeScrollLeft = (left: number) => {
    const value = `${left}px`;
    if (!viewportElement || value === scrollLeftWritten) return;
    scrollLeftWritten = value;
    viewportElement.style.setProperty("--grid-scroll-left", value);
  };

  // `translate` on the canvas only: no inherited property changes, so no subtree restyle per tick.
  const writeCanvasOffset = () => {
    if (canvasElement) canvasElement.style.translate = `0 ${canvasBaseOffset - canvasScrollTop}px`;
  };

  // Firefox places a sticky box at most about 8.9M px below its containing block, so the track follows the scroll position.
  const writeStickyTrackTop = () => {
    const track = viewportElement?.parentElement;
    if (!track) return;
    const offset = canvasScrollTop - stickyTrackTop;
    // Re-anchor a quarter range early on the way up: the viewport sticks only while the track top is above the scroll position.
    const lowerBound = stickyTrackTop === 0 ? 0 : STICKY_TRACK_RANGE_PX / 4;
    if (track.style.getPropertyValue("--grid-track-top") === stickyTrackTopWritten && offset >= lowerBound && offset <= (stickyTrackTop === 0 ? STICKY_TRACK_FREE_PX : STICKY_TRACK_RANGE_PX)) return;
    stickyTrackTop = Math.max(0, canvasScrollTop - STICKY_TRACK_RANGE_PX / 2);
    track.style.setProperty("--grid-track-top", `${stickyTrackTop}px`);
    stickyTrackTopWritten = track.style.getPropertyValue("--grid-track-top");
  };

  const syncOffsets = () => {
    const { top, left } = clampedOffsets(readGeometry(element));
    canvasScrollTop = top;
    offsetsKnown = true;
    writeStickyTrackTop();
    writeCanvasOffset();
    writeScrollLeft(left);
  };

  /** Drains this tick's queued window-change updates into exactly one React commit. */
  const drainPendingFlushes = (sync: boolean) => {
    const pending = pendingFlushes;
    pendingFlushes = null;
    if (!pending || pending.size === 0) return;
    // React batches every setState called inside one flushSync callback into a single commit —
    // this is what collapses row- and column-window updates from two commits into one.
    if (sync) flushSync(() => pending.forEach((fn) => fn()));
    else pending.forEach((fn) => fn());
  };

  // `forceSync`: the final settle runs from an event or timer, never render, and flushes sync to close the blanking window.
  // One geometry read per tick: a read after the style write would force a reflow. The write runs before `notify()`,
  // so the transform and pinned insets move before any listener re-renders; after it, the rows tear.
  const commit = (isScrolling: boolean, forceSync = false) => {
    const geometry = readGeometry(element);
    const { top, left } = clampedOffsets(geometry);
    canvasScrollTop = top;
    offsetsKnown = true;
    writeStickyTrackTop();
    writeCanvasOffset();
    writeScrollLeft(left);
    const next = toSnapshot(geometry, isScrolling, snapshot);
    if (!snapshotsEqual(next, snapshot)) {
      snapshot = next;
      notify();
      drainPendingFlushes(isScrolling || forceSync);
    }
  };

  const onScroll = () => {
    // Always re-arm the debounce as a safety net (not gated on scrollend "support" — real
    // scrollend cancels it first, so this only fires when scrollend never arrives).
    if (debounceTimer !== null) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      // The scrollend-fallback commit fires from a real timer callback (never render), so a
      // synchronous flush here is safe and closes the async-commit blanking window.
      commit(false, true);
    }, ISSCROLLING_DEBOUNCE_MS);
    commit(true);
  };

  const onScrollEnd = () => {
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    // Fires from the native `scrollend` event, never from render — safe to flush synchronously.
    commit(false, true);
  };

  const onResize = () => commit(snapshot.isScrolling);

  const writeScrollTop = (top: number) => {
    if (element.scrollTop !== top) element.scrollTop = top;
    syncOffsets();
    snapshot = toSnapshot(readGeometry(element), snapshot.isScrolling, snapshot);
    return snapshot;
  };

  let cleanup: (() => void) | null = null;

  store = {
    subscribe(onChange) {
      listeners.add(onChange);
      if (!cleanup) {
        element.addEventListener("scroll", onScroll, { passive: true });
        element.addEventListener("scrollend", onScrollEnd, { passive: true });
        // ResizeObserver is absent in jsdom/SSR; scroll events still drive the window there.
        const resizeObserver = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(onResize);
        resizeObserver?.observe(element);
        commit(snapshot.isScrolling);
        cleanup = () => {
          element.removeEventListener("scroll", onScroll);
          element.removeEventListener("scrollend", onScrollEnd);
          resizeObserver?.disconnect();
          if (debounceTimer !== null) clearTimeout(debounceTimer);
          // No listeners remain to notify; reset so a later re-subscribe doesn't inherit a stuck isScrolling=true.
          snapshot = { ...snapshot, isScrolling: false };
        };
      }
      return () => {
        listeners.delete(onChange);
        if (listeners.size === 0 && cleanup) {
          cleanup();
          cleanup = null;
        }
      };
    },
    getSnapshot() {
      return snapshot;
    },
    setViewportElement(el) {
      viewportElement = el;
      scrollLeftWritten = "";
      stickyTrackTopWritten = "";
      if (el) syncOffsets();
    },
    setCanvasOffset(el, baseOffset) {
      canvasElement = el;
      canvasBaseOffset = baseOffset;
      if (!el) return;
      if (offsetsKnown) writeCanvasOffset();
      else syncOffsets();
    },
    requestFlush,
    clampScrollTop(maxTop) {
      return writeScrollTop(Math.min(element.scrollTop, maxTop));
    },
    writeScrollTop,
  };
  elementStores.set(element, store);
  return store;
}

/**
 * Subscribes to only an element's `clientWidth`/`clientHeight` (resize-rate, not scroll-rate) —
 * for consumers that only need viewport sizing and must NOT re-render on every scroll tick (the
 * element store notifies on every scroll pixel and `isScrolling` flip; forwarding all of that
 * through React would re-render the whole grid tree every tick, defeating virtualization).
 */
export function useElementDimensions(scrollRef: RefObject<HTMLElement | null>): {
  clientWidth: number;
  clientHeight: number;
} {
  const [element, setElement] = useState<HTMLElement | null>(null);
  const [dimensions, setDimensions] = useState({ clientWidth: 0, clientHeight: 0 });

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (el === element) return;
    setElement(el);
    if (!el) return;
    const { clientWidth, clientHeight } = getElementStore(el).getSnapshot();
    setDimensions({ clientWidth, clientHeight });
  });

  useEffect(() => {
    if (!element) return;
    const store = getElementStore(element);

    // Equality-gated functional update: the store notifies on every scroll pixel, so an
    // unconditional set would re-render the consumer per tick — bail on unchanged size.
    const checkForResize = () => {
      const snap = store.getSnapshot();
      setDimensions((prev) =>
        prev.clientWidth === snap.clientWidth && prev.clientHeight === snap.clientHeight
          ? prev
          : { clientWidth: snap.clientWidth, clientHeight: snap.clientHeight },
      );
    };

    checkForResize();
    return store.subscribe(checkForResize);
  }, [element]);

  return dimensions;
}

/**
 * Registers the sticky Viewport element as the target of the scroll element's imperative
 * `--grid-scroll-left` var write. One write per horizontal scroll tick moves the header layer and
 * pinned-cell insets atomically, with zero React involvement between row/column window changes.
 */
export function useViewportElement(
  scrollRef: RefObject<HTMLElement | null>,
  viewportRef: RefObject<HTMLElement | null>,
): void {
  const [element, setElement] = useState<HTMLElement | null>(null);
  const [viewport, setViewport] = useState<HTMLElement | null>(null);

  useLayoutEffect(() => {
    const el = scrollRef.current;
    const vp = viewportRef.current;
    if (el !== element) setElement(el);
    if (vp !== viewport) setViewport(vp);
  });

  useEffect(() => {
    if (!element || !viewport) return;
    const store = getElementStore(element);
    store.setViewportElement(viewport);
    return () => store.setViewportElement(null);
  }, [element, viewport]);
}

/** Keeps the parent of `anchorRef` (the rows canvas) `baseOffset` px below the viewport top and translated up by the live scrollTop; the scroll element's store writes it on every tick. */
export function useCanvasOffset(element: HTMLElement | null, anchorRef: RefObject<HTMLElement | null>, baseOffset: number): void {
  // Layout effect: the base offset changes in the same commit that moves the rows, so the write must land before paint.
  useLayoutEffect(() => {
    const canvas = anchorRef.current?.parentElement;
    if (!element || !canvas) return;
    const store = getElementStore(element);
    store.setCanvasOffset(canvas, baseOffset);
    return () => store.setCanvasOffset(null, 0);
  }, [element, anchorRef, baseOffset]);
}
