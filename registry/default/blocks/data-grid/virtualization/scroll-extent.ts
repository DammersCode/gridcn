/** Real and content scroll ranges of one tick: `realMax` is scrollHeight - clientHeight, `virtualMax` the same for the uncapped content. */
export type ScrollExtent = { realMax: number; virtualMax: number; viewport: number };

/** Maps the capped real scrollTop of one scroll element to the content offset, and keeps the drift between the two. */
export type ScrollScaler = {
  /** The content top for this tick's real top. */
  read: (real: number, extent: ScrollExtent) => number;
  /** The real top for a content target; the next `read` returns the target, or the end of the range when the real top lands on it. */
  toReal: (virtual: number, extent: ScrollExtent) => number;
  /** Moves the content top by `delta` px without a real scroll. */
  shift: (delta: number) => void;
  /** The real top that folds the drift back in at a settle, or null when the drift is under one real px. */
  settleTarget: (real: number, extent: ScrollExtent) => number | null;
  detach: () => void;
};

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);
const gainOf = ({ realMax, virtualMax }: ScrollExtent) => (realMax > 0 ? virtualMax / realMax : 1);

/** The drift-free content top of a real top. */
export function baseVirtual(real: number, extent: ScrollExtent): number {
  if (real <= 0) return 0;
  if (real >= extent.realMax) return extent.virtualMax;
  return Math.round(real * gainOf(extent));
}

export function createScrollScaler(element: HTMLElement): ScrollScaler {
  // Every tick from a wheel or touch input until the next settle moves the content 1:1, also the late ticks of a smooth scroll or a fling.
  let inGesture = false;
  // A settle can land between a wheel event and its scroll; that scroll still belongs to the gesture.
  let unreadInput = false;
  let lastReal = element.scrollTop;
  let lastVirtual = 0;
  let lastExtent: ScrollExtent | null = null;
  let pending: number | null = null;
  const stamp = () => {
    inGesture = true;
    unreadInput = true;
  };
  // A sideways wheel or pan scrolls no row, so no read would clear its flag.
  const wheel = ({ deltaY, shiftKey }: WheelEvent) => {
    inGesture = true;
    if (deltaY !== 0 && !shiftKey) unreadInput = true;
  };
  const lift = () => {
    unreadInput = false;
  };
  element.addEventListener("wheel", wheel, { passive: true });
  element.addEventListener("touchmove", stamp, { passive: true });
  element.addEventListener("touchend", lift, { passive: true });
  element.addEventListener("touchcancel", lift, { passive: true });

  const read = (real: number, extent: ScrollExtent) => {
    const { realMax, virtualMax, viewport } = extent;
    const delta = real - lastReal;
    let virtual: number;
    if (pending === null && delta !== 0) unreadInput = false;
    if (pending !== null) virtual = pending;
    else if (!lastExtent) virtual = baseVirtual(real, extent);
    else if (delta === 0 || lastExtent.realMax !== realMax || lastExtent.virtualMax !== virtualMax) virtual = lastVirtual;
    else if (inGesture && Math.abs(delta) < viewport) {
      // Near an edge the gain lands the content on the edge together with the real top; the zone grows with the drift, so the gain stays near k + 1.
      const room = delta > 0 ? realMax - lastReal : lastReal;
      const zone = Math.max(viewport, Math.abs(lastVirtual - baseVirtual(lastReal, extent)));
      virtual = Math.round(lastVirtual + (room <= zone ? (delta * (delta > 0 ? virtualMax - lastVirtual : lastVirtual)) / Math.max(1, room) : delta));
    } else virtual = baseVirtual(real, extent);
    if (real <= 0) virtual = 0;
    else if (real >= realMax) virtual = virtualMax;
    pending = null;
    lastReal = real;
    lastVirtual = clamp(virtual, 0, virtualMax);
    lastExtent = extent;
    return lastVirtual;
  };

  return {
    read,
    toReal(virtual, extent) {
      pending = clamp(virtual, 0, extent.virtualMax);
      return pending >= extent.virtualMax ? extent.realMax : clamp(Math.round(pending / gainOf(extent)), 0, extent.realMax);
    },
    shift(delta) {
      lastVirtual += delta;
      if (pending !== null) pending += delta;
    },
    settleTarget(real, extent) {
      inGesture = unreadInput;
      if (Math.abs(lastVirtual - baseVirtual(real, extent)) < gainOf(extent)) return null;
      const target = lastVirtual >= extent.virtualMax ? extent.realMax : clamp(Math.round(lastVirtual / gainOf(extent)), 0, extent.realMax);
      return target === Math.round(real) ? null : target;
    },
    detach() {
      element.removeEventListener("wheel", wheel);
      element.removeEventListener("touchmove", stamp);
      element.removeEventListener("touchend", lift);
      element.removeEventListener("touchcancel", lift);
    },
  };
}
