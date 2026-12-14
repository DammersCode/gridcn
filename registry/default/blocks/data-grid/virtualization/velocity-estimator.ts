/** Ticks to ramp the estimate to the cap after a fast tick; a slow tick while scrolling decays it, and a settle resets it. */
const VELOCITY_RAMP_TICKS = 3;

/** Multiplicative decay applied per still-scrolling tick whose delta doesn't trigger the ramp — ~2-3 such ticks erode a maxed-out estimate back near the floor. */
const VELOCITY_DECAY_FACTOR = 0.5;

/** Px cap on the leading-edge velocity buffer; {@link useColumnWindow} shares it. */
export const VELOCITY_OVERSCAN_CAP_PX = 1600;

/** Below this, a delta is sub-row jitter (e.g. a 1px scroll-position correction), not drag signal — must not itself trigger the ramp. */
const VELOCITY_TRIGGER_PX = 72;

export type VelocityEstimator = { estimate: number; lastTickAt: number; retryTimer: ReturnType<typeof setTimeout> | null };

export function createVelocityEstimator(): VelocityEstimator {
  return { estimate: 0, lastTickAt: 0, retryTimer: null };
}

/** Idle time before a settle resets the estimate, at least the 150 ms `isScrolling` debounce: Chromium fires `scrollend` after nearly every scripted scroll write, which is no real settle. */
const SETTLE_RESET_MIN_IDLE_MS = 150;

const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());

/** Replaces the pending settle retry with one that resets the estimate after `waitMs`, unless a tick came in meanwhile. */
function armSettleRetry(estimator: VelocityEstimator, waitMs: number, onIdleReset: (() => void) | undefined): void {
  if (estimator.retryTimer !== null) clearTimeout(estimator.retryTimer);
  estimator.retryTimer = setTimeout(() => {
    estimator.retryTimer = null;
    // Every tick re-arms the timer, so firing proves the idle wait; a coarsened now() can read it 0.1 ms short.
    if (estimator.estimate !== 0) {
      estimator.estimate = 0;
      onIdleReset?.();
    }
  }, waitMs);
}

/** Re-arms the settle retry for the idle time left, after an effect re-run cleared it with a non-zero estimate. */
export function resumeSettleRetry(estimator: VelocityEstimator, onIdleReset: () => void): void {
  if (estimator.estimate === 0) return;
  armSettleRetry(estimator, Math.max(0, SETTLE_RESET_MIN_IDLE_MS - (now() - estimator.lastTickAt)), onIdleReset);
}

/**
 * Feeds one tick's signed delta and scroll state; returns the estimate in px. A settle resets it
 * after {@link SETTLE_RESET_MIN_IDLE_MS} of idle, and `onIdleReset` fires when a timer does the
 * reset, so the hook can repaint the window with no further scroll tick.
 *
 * @param viewportPx Viewport height in px; a single-tick jump beyond `viewportPx` plus the overscan cap is a teleport and resets the estimate to 0.
 */
export function updateVelocityEstimate(
  estimator: VelocityEstimator,
  delta: number,
  isScrolling: boolean,
  onIdleReset?: () => void,
  viewportPx = Infinity,
): number {
  const tickAt = now();
  if (!isScrolling) {
    const idleMs = tickAt - estimator.lastTickAt;
    if (idleMs >= SETTLE_RESET_MIN_IDLE_MS) {
      estimator.estimate = 0;
      if (estimator.retryTimer !== null) {
        clearTimeout(estimator.retryTimer);
        estimator.retryTimer = null;
      }
    } else if (estimator.retryTimer === null) {
      armSettleRetry(estimator, SETTLE_RESET_MIN_IDLE_MS - idleMs, onIdleReset);
    }
    return estimator.estimate;
  }
  estimator.lastTickAt = tickAt;
  // Arm the settle retry from each tick, not only from scrollend: a busy runner can drop the retry of the
  // last scrollend, which parks the window at fling size.
  armSettleRetry(estimator, SETTLE_RESET_MIN_IDLE_MS, onIdleReset);
  const magnitude = Math.abs(delta);
  if (magnitude > viewportPx + VELOCITY_OVERSCAN_CAP_PX) {
    estimator.estimate = 0;
  } else if (magnitude >= VELOCITY_TRIGGER_PX) {
    const rampStep = VELOCITY_OVERSCAN_CAP_PX / VELOCITY_RAMP_TICKS;
    // Jumps below viewport + cap clamp to the cap; larger jumps reset the estimate above.
    estimator.estimate = Math.min(VELOCITY_OVERSCAN_CAP_PX, Math.max(magnitude, estimator.estimate + rampStep));
  } else {
    estimator.estimate *= VELOCITY_DECAY_FACTOR;
  }
  return estimator.estimate;
}
