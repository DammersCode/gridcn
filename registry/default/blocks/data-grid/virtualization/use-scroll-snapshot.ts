"use client";

import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { flushSync } from "react-dom";
import { normalizeScrollLeft } from "./direction";
import { createScrollScaler, type ScrollExtent, type ScrollScaler } from "./scroll-extent";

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
  /** Moves the rows and pinned cells before the scroll event, so a popup opening in this tick measures the new place; a scaled grid moves them sideways only. */
  syncOffsets: () => void;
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
  /** Lowers the content top to `maxTop`, rewrites the canvas offset and the sticky track, and returns the refreshed snapshot without notifying the listeners. */
  clampScrollTop: (maxTop: number) => ScrollSnapshot;
  /** Sets the content top, rewrites the canvas offset and the sticky track, and returns the refreshed snapshot without notifying the listeners. */
  writeScrollTop: (top: number) => ScrollSnapshot;
  /**
   * Moves the content top to `top`, at most `maxTop`, for a scroll anchor and returns the refreshed snapshot without notifying the listeners.
   * During a scroll it moves only the content, and the settle writes scrollTop: a write ends momentum scrolling. A target past
   * the end is kept and lands after the content grows, unless the user scrolls first.
   */
  anchorScrollTop: (top: number, maxTop: number) => ScrollSnapshot;
  /** The live content top: the scaled top while the scroll range is scaled, else scrollTop. */
  readVirtualTop: () => number;
  /** Scrolls to a content top; the scroll event commits it like a user tick. */
  scrollToVirtual: (top: number) => void;
  /** Scales the scroll range when `scaled`, and sets the uncapped content height; the content top stays put. */
  setScaling: (scaled: boolean, contentHeight: number) => void;
};

/** `scrollHeight` and `clientHeight` are whole px, but at a fractional device pixel ratio the last scroll offset is not: a cut to whole px would put every line between two device pixels. */
const clampToEnd = (offset: number, max: number): number => (offset - max < 1 ? offset : max);

/** Scroll offsets clamped to the scrollable range, so rubber-band overscroll never moves the canvas past its edges. */
function clampedOffsets(geometry: ScrollGeometry): { top: number; left: number } {
  const maxTop = Math.max(0, geometry.scrollHeight - geometry.clientHeight);
  const maxLeft = Math.max(0, geometry.scrollWidth - geometry.clientWidth);
  return {
    top: clampToEnd(Math.max(geometry.scrollTop, 0), maxTop),
    // One positive inline-start-relative axis for both directions (`dir="rtl"` reports scrollLeft
    // growing negative); the transform's sign lives in the --grid-dir var, so this write is direction-free.
    left: clampToEnd(normalizeScrollLeft(geometry.scrollLeft), maxLeft),
  };
}

/** The mutable state of one element store, shared by its writers, its commit, and its methods. */
type StoreState = {
  snapshot: ScrollSnapshot;
  listeners: Set<() => void>;
  debounceTimer: ReturnType<typeof setTimeout> | null;
  viewportElement: HTMLElement | null;
  canvasElement: HTMLElement | null;
  canvasBaseOffset: number;
  canvasScrollTop: number;
  realScrollTop: number;
  scaler: ScrollScaler | null;
  // Uncapped content height; read only while scaled.
  contentHeight: number;
  // Content px an anchor moved the unscaled content during a scroll; the settle writes it.
  anchorOffset: number;
  // The content target of `scrollToVirtual` until its scroll event commits.
  writtenTop: number | null;
  writtenReal: number;
  // An anchor target past the end, and the real top its clamped write left.
  retryTop: number | null;
  retryReal: number;
  stickyTrackTop: number;
  stickyTrackTopWritten: string;
  scrollLeftWritten: string;
  offsetsKnown: boolean;
  // Row/column window listeners enqueue here instead of flushing individually, so a tick makes one
  // commit — drained by a single flushSync/batch right after notify() finishes this tick.
  pendingFlushes: Set<() => void> | null;
  cleanup: (() => void) | null;
};

/** A moved layer does not snap its lines, so an offset between two device pixels would blur each of them over two pixels. */
function toDevicePixels(px: number): number {
  const scale = window.devicePixelRatio || 1;
  return Math.round(px * scale) / scale;
}

/** The style writes of one geometry read: the canvas offset, the sticky track, and the horizontal scroll var. */
function createOffsetWrites(element: HTMLElement, st: StoreState) {
  // Only the horizontal offset is a CSS var (pinned cells read it); a changed inherited var restyles
  // the whole subtree, so a vertical tick must not rewrite it.
  const writeScrollLeft = (left: number) => {
    const value = `${toDevicePixels(left)}px`;
    if (!st.viewportElement || value === st.scrollLeftWritten) return;
    st.scrollLeftWritten = value;
    st.viewportElement.style.setProperty("--grid-scroll-left", value);
  };

  // `translate` on the canvas only: no inherited property changes, so no subtree restyle per tick.
  const writeCanvasOffset = () => {
    if (st.canvasElement) st.canvasElement.style.translate = `0 ${toDevicePixels(st.canvasBaseOffset - st.canvasScrollTop)}px`;
  };

  // Firefox places a sticky box at most about 8.9M px below its containing block, so the track follows the scroll position.
  const writeStickyTrackTop = () => {
    const track = st.viewportElement?.parentElement;
    if (!track) return;
    const offset = st.realScrollTop - st.stickyTrackTop;
    // Re-anchor a quarter range early on the way up: the viewport sticks only while the track top is above the scroll position.
    const lowerBound = st.stickyTrackTop === 0 ? 0 : STICKY_TRACK_RANGE_PX / 4;
    if (track.style.getPropertyValue("--grid-track-top") === st.stickyTrackTopWritten && offset >= lowerBound && offset <= (st.stickyTrackTop === 0 ? STICKY_TRACK_FREE_PX : STICKY_TRACK_RANGE_PX)) return;
    st.stickyTrackTop = Math.max(0, st.realScrollTop - STICKY_TRACK_RANGE_PX / 2);
    track.style.setProperty("--grid-track-top", `${st.stickyTrackTop}px`);
    st.stickyTrackTopWritten = track.style.getPropertyValue("--grid-track-top");
  };

  const extentOf = (geometry: ScrollGeometry): ScrollExtent => ({
    realMax: Math.max(0, geometry.scrollHeight - geometry.clientHeight),
    virtualMax: Math.max(0, st.contentHeight - geometry.clientHeight),
    viewport: geometry.clientHeight,
  });

  /** Writes the offsets of one geometry read and returns the geometry in content px: the scaled top and the uncapped height while scaled. */
  const applyGeometry = (geometry: ScrollGeometry): ScrollGeometry => {
    const { top, left } = clampedOffsets(geometry);
    const extent = extentOf(geometry);
    st.realScrollTop = top;
    st.writtenTop = null;
    st.canvasScrollTop = st.scaler ? st.scaler.read(top, extent) : clampToEnd(Math.max(0, top + st.anchorOffset), extent.realMax);
    st.offsetsKnown = true;
    writeStickyTrackTop();
    writeCanvasOffset();
    writeScrollLeft(left);
    if (st.scaler) return { ...geometry, scrollTop: st.canvasScrollTop, scrollHeight: st.contentHeight };
    return st.anchorOffset ? { ...geometry, scrollTop: st.canvasScrollTop } : geometry;
  };

  const applyCurrentGeometry = () => applyGeometry(readGeometry(element));
  return { writeScrollLeft, writeCanvasOffset, extentOf, applyGeometry, applyCurrentGeometry };
}

type OffsetWrites = ReturnType<typeof createOffsetWrites>;

/** The listener notify, and the drain of this tick's queued window-change updates into exactly one React commit. */
function createNotify(st: StoreState) {
  const notify = () => st.listeners.forEach((listener) => listener());

  const drainPendingFlushes = (sync: boolean) => {
    const pending = st.pendingFlushes;
    st.pendingFlushes = null;
    if (!pending || pending.size === 0) return;
    // React batches every setState called inside one flushSync callback into a single commit —
    // this is what collapses row- and column-window updates from two commits into one.
    if (sync) flushSync(() => pending.forEach((fn) => fn()));
    else pending.forEach((fn) => fn());
  };
  return { notify, drainPendingFlushes };
}

/** The content-top writes: a direct write, an anchor that keeps momentum scrolling, and the live content top. */
function createScrollTopWrites(element: HTMLElement, st: StoreState, { extentOf, applyCurrentGeometry }: OffsetWrites) {
  function writeScrollTop(top: number) {
    st.anchorOffset = 0;
    st.retryTop = null;
    st.writtenReal = st.scaler ? st.scaler.toReal(top, extentOf(readGeometry(element))) : top;
    if (element.scrollTop !== st.writtenReal) element.scrollTop = st.writtenReal;
    st.snapshot = toSnapshot(applyCurrentGeometry(), st.snapshot.isScrolling, st.snapshot);
    return st.snapshot;
  }

  const readVirtualTop = () => st.writtenTop ?? (st.scaler ? st.snapshot.scrollTop : element.scrollTop + st.anchorOffset);

  const anchorScrollTop = (top: number, maxTop: number) => {
    if (st.snapshot.isScrolling) {
      const delta = top - readVirtualTop();
      if (st.scaler) st.scaler.shift(delta);
      else st.anchorOffset += delta;
      st.snapshot = toSnapshot(applyCurrentGeometry(), true, st.snapshot);
      return st.snapshot;
    }
    // While scaled, the content height the root sets lags this commit until its layout effect runs.
    const max = st.scaler ? Math.min(maxTop, extentOf(readGeometry(element)).virtualMax) : maxTop;
    const moved = writeScrollTop(Math.min(top, max));
    if (top > max) {
      st.retryTop = top;
      st.retryReal = st.writtenReal;
    }
    return moved;
  };
  return { writeScrollTop, readVirtualTop, anchorScrollTop };
}

type StoreOps = OffsetWrites & ReturnType<typeof createNotify> & ReturnType<typeof createScrollTopWrites>;

/** The commit of one scroll, settle, or resize tick, and the event handlers that drive it. */
function createScrollCommit(element: HTMLElement, st: StoreState, { applyGeometry, extentOf, notify, drainPendingFlushes, writeScrollTop }: StoreOps) {
  // `forceSync`: the final settle runs from an event or timer, never render, and flushes sync to close the blanking window.
  // One geometry read per tick: a read after the style write would force a reflow. The write runs before `notify()`,
  // so the transform and pinned insets move before any listener re-renders; after it, the rows tear.
  const commit = (isScrolling: boolean, forceSync = false) => {
    const geometry = readGeometry(element);
    const view = applyGeometry(geometry);
    const resync = !isScrolling && ((st.scaler?.settleTarget(st.realScrollTop, extentOf(geometry)) ?? null) !== null || st.anchorOffset !== 0);
    const next = toSnapshot(view, isScrolling, st.snapshot);
    if (!snapshotsEqual(next, st.snapshot)) {
      st.snapshot = next;
      notify();
      drainPendingFlushes(isScrolling || forceSync);
    }
    // The settle writes the drift and an anchor's offset into scrollTop; the content stays where it is.
    if (resync) writeScrollTop(view.scrollTop);
  };

  const onScroll = () => {
    if (st.retryTop !== null && Math.abs(element.scrollTop - st.retryReal) > 1) st.retryTop = null;
    // Always re-arm the debounce as a safety net (not gated on scrollend "support" — real
    // scrollend cancels it first, so this only fires when scrollend never arrives).
    if (st.debounceTimer !== null) clearTimeout(st.debounceTimer);
    st.debounceTimer = setTimeout(() => {
      st.debounceTimer = null;
      // The scrollend-fallback commit fires from a real timer callback (never render), so a
      // synchronous flush here is safe and closes the async-commit blanking window.
      commit(false, true);
    }, ISSCROLLING_DEBOUNCE_MS);
    commit(true);
  };

  const onScrollEnd = () => {
    if (st.debounceTimer !== null) {
      clearTimeout(st.debounceTimer);
      st.debounceTimer = null;
    }
    // Fires from the native `scrollend` event, never from render — safe to flush synchronously.
    commit(false, true);
  };

  const onResize = () => commit(st.snapshot.isScrolling);
  return { commit, onScroll, onScrollEnd, onResize };
}

type CommitOps = ReturnType<typeof createScrollCommit>;

/** `subscribe`: the first listener attaches the scroll, scrollend, and resize handlers; the last one detaches them. */
function createSubscribe(element: HTMLElement, st: StoreState, { commit, onScroll, onScrollEnd, onResize }: CommitOps): ElementStore["subscribe"] {
  return (onChange) => {
    st.listeners.add(onChange);
    if (!st.cleanup) {
      element.addEventListener("scroll", onScroll, { passive: true });
      element.addEventListener("scrollend", onScrollEnd, { passive: true });
      // ResizeObserver is absent in jsdom/SSR; scroll events still drive the window there.
      const resizeObserver = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(onResize);
      resizeObserver?.observe(element);
      // a zoom changes the device pixels that the offsets round to, also under a grid of a fixed size
      window.addEventListener("resize", onResize);
      commit(st.snapshot.isScrolling);
      st.cleanup = () => {
        element.removeEventListener("scroll", onScroll);
        element.removeEventListener("scrollend", onScrollEnd);
        resizeObserver?.disconnect();
        window.removeEventListener("resize", onResize);
        if (st.debounceTimer !== null) clearTimeout(st.debounceTimer);
        // No listeners remain to notify; reset so a later re-subscribe doesn't inherit a stuck isScrolling=true.
        st.snapshot = { ...st.snapshot, isScrolling: false };
      };
    }
    return () => {
      st.listeners.delete(onChange);
      if (st.listeners.size === 0 && st.cleanup) {
        st.cleanup();
        st.cleanup = null;
      }
    };
  };
}

/** The store methods that set the viewport, the canvas, the content top, and the scaling. */
function createStoreSetters(element: HTMLElement, st: StoreState, ops: StoreOps & CommitOps): Omit<ElementStore, "subscribe" | "getSnapshot" | "requestFlush" | "writeScrollTop" | "anchorScrollTop" | "readVirtualTop"> {
  const { writeScrollLeft, writeCanvasOffset, extentOf, applyCurrentGeometry, notify, drainPendingFlushes, writeScrollTop, readVirtualTop, anchorScrollTop, commit } = ops;
  return {
    setViewportElement(el) {
      st.viewportElement = el;
      st.scrollLeftWritten = "";
      st.stickyTrackTopWritten = "";
      if (el) applyCurrentGeometry();
    },
    setCanvasOffset(el, baseOffset) {
      st.canvasElement = el;
      st.canvasBaseOffset = baseOffset;
      if (!el) return;
      if (st.offsetsKnown) writeCanvasOffset();
      else applyCurrentGeometry();
    },
    clampScrollTop(maxTop) {
      return writeScrollTop(Math.min(readVirtualTop(), maxTop));
    },
    syncOffsets() {
      // shortcut: a scaled grid moves only sideways here, because reading its scaled top has side effects; its rows follow on the scroll event. Upgrade: a side-effect-free read of the scaled top.
      if (st.scaler) writeScrollLeft(clampedOffsets(readGeometry(element)).left);
      else applyCurrentGeometry();
    },
    scrollToVirtual(top) {
      st.anchorOffset = 0;
      st.retryTop = null;
      const before = element.scrollTop;
      if (st.scaler) {
        const extent = extentOf(readGeometry(element));
        element.scrollTop = st.scaler.toReal(top, extent);
        st.writtenTop = Math.min(Math.max(0, top), extent.virtualMax);
      } else element.scrollTop = top;
      // An unchanged scrollTop fires no scroll event, so the target commits here.
      if (element.scrollTop === before) commit(st.snapshot.isScrolling);
    },
    setScaling(scaled, height) {
      const toggled = scaled !== (st.scaler !== null);
      // read only on a toggle: the scrollTop read forces a layout, on every mount too
      const keep = toggled ? readVirtualTop() : 0;
      const resized = height !== st.contentHeight;
      st.contentHeight = height;
      if (toggled) {
        st.scaler?.detach();
        st.scaler = scaled ? createScrollScaler(element) : null;
      }
      if (st.retryTop !== null && resized) anchorScrollTop(st.retryTop, Math.max(0, height - st.snapshot.clientHeight));
      else if (toggled) writeScrollTop(keep);
      else if (scaled && resized) st.snapshot = toSnapshot(applyCurrentGeometry(), st.snapshot.isScrolling, st.snapshot);
      else return;
      notify();
      drainPendingFlushes(false);
    },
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
  const st: StoreState = {
    snapshot: toSnapshot(seedGeometry, false, { ...INITIAL_SNAPSHOT, scrollTop: seedGeometry.scrollTop, scrollLeft: seedGeometry.scrollLeft }),
    listeners: new Set(),
    debounceTimer: null,
    viewportElement: null,
    canvasElement: null,
    canvasBaseOffset: 0,
    canvasScrollTop: 0,
    realScrollTop: 0,
    scaler: null,
    contentHeight: 0,
    anchorOffset: 0,
    writtenTop: null,
    writtenReal: 0,
    retryTop: null,
    retryReal: 0,
    stickyTrackTop: 0,
    stickyTrackTopWritten: "",
    scrollLeftWritten: "",
    offsetsKnown: false,
    pendingFlushes: null,
    cleanup: null,
  };
  const writes = createOffsetWrites(element, st);
  const ops = { ...writes, ...createNotify(st), ...createScrollTopWrites(element, st, writes) };
  const commitOps = createScrollCommit(element, st, ops);
  const { writeScrollTop, anchorScrollTop, readVirtualTop } = ops;

  store = {
    subscribe: createSubscribe(element, st, commitOps),
    getSnapshot() {
      return st.snapshot;
    },
    requestFlush(fn) {
      st.pendingFlushes ??= new Set();
      st.pendingFlushes.add(fn);
    },
    writeScrollTop,
    anchorScrollTop,
    readVirtualTop,
    ...createStoreSetters(element, st, { ...ops, ...commitOps }),
  };
  elementStores.set(element, store);
  return store;
}

/** Scrolls the rows of a grid's scroll element by `delta` px, also while the scroll range is scaled, where a direct `scrollTop` step moves the rows farther. True when the rows moved. */
export function scrollContentBy(scrollElement: HTMLElement, delta: number): boolean {
  const store = getElementStore(scrollElement);
  const before = store.readVirtualTop();
  store.scrollToVirtual(before + delta);
  return store.readVirtualTop() !== before;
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
  const requested = useRef(dimensions);

  // oxlint-disable-next-line react-hooks/exhaustive-deps -- no deps on purpose: ref.current changes are invisible to deps, and the guarded setState converges
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (el === element) return;
    setElement(el);
    if (!el) return;
    const { clientWidth, clientHeight } = getElementStore(el).getSnapshot();
    requested.current = { clientWidth, clientHeight };
    setDimensions(requested.current);
  });

  useEffect(() => {
    if (!element) return;
    const store = getElementStore(element);

    // Gated before setState: React queues every bailed-out update on a fiber that does not re-render, so a scroll tick must not call it.
    const checkForResize = () => {
      const { clientWidth, clientHeight } = store.getSnapshot();
      if (clientWidth === requested.current.clientWidth && clientHeight === requested.current.clientHeight) return;
      requested.current = { clientWidth, clientHeight };
      setDimensions(requested.current);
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

  // oxlint-disable-next-line react-hooks/exhaustive-deps -- no deps on purpose: ref.current changes are invisible to deps, and the guarded setState converges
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
