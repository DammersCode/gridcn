/** Ticks to ramp the estimate to the cap after a fast tick; a slow tick while scrolling decays it, and a settle resets it. */
const VELOCITY_RAMP_TICKS = 3;

/** Multiplicative decay applied per still-scrolling tick whose delta doesn't trigger the ramp — ~2-3 such ticks erode a maxed-out estimate back near the floor. */
const VELOCITY_DECAY_FACTOR = 0.5;

/** Px cap on the leading-edge velocity buffer — the minimum that keeps the blank detector's random
 * 200-1500px thumb-drag deltas reliably covered (measured: 200-trial simulation fails below ~1500px,
 * clean at 1600px+); every px above that is pure full-swap FPS cost with no blank-coverage benefit
 * (a sustained 800px/tick scroll never needs more than its own delta). Exported so
 * {@link useColumnWindow} shares the same cap. */
export const VELOCITY_OVERSCAN_CAP_PX = 1600;

/** Below this, a delta is sub-row jitter (e.g. a 1px scroll-position correction), not drag signal — must not itself trigger the ramp. */
const VELOCITY_TRIGGER_PX = 72;

export type VelocityEstimator = { estimate: number; lastTickAt: number; retryTimer: ReturnType<typeof setTimeout> | null };

export function createVelocityEstimator(): VelocityEstimator {
  return { estimate: 0, lastTickAt: 0, retryTimer: null };
}

/** Idle time before a settle resets the estimate, at least the 150 ms `isScrolling` debounce: Chromium fires `scrollend` after nearly every scripted scroll write, which is no real settle. */
const SETTLE_RESET_MIN_IDLE_MS = 150;

/**
 * Feeds one tick's signed delta + scrolling state in, returns the current estimate (px). A settle
 * observation that arrives before the idle gate has elapsed (native `scrollend` can fire faster
 * than {@link SETTLE_RESET_MIN_IDLE_MS} after a genuinely-final real tick, not just after a
 * synthetic one) schedules exactly one retry for the remaining wait, via `setTimeout`, so a true
 * idle settle is never silently dropped just because it was observed slightly too early — this is
 * what keeps the DOM from getting stuck at fling size indefinitely (the original bug) without
 * reintroducing the "settle looks identical to a 1-tick pause" false positive that caused blanking.
 * `onIdleReset` fires when the retry actually zeroes the estimate with no caller re-observing it —
 * the hook uses it to trigger one more window recompute, since otherwise a reset with no further
 * scroll tick would update the estimate but never repaint the (now too-large) DOM window to match.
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
  const now = typeof performance !== "undefined" ? performance.now() : Date.now();
  if (!isScrolling) {
    const idleMs = now - estimator.lastTickAt;
    if (idleMs >= SETTLE_RESET_MIN_IDLE_MS) {
      estimator.estimate = 0;
      if (estimator.retryTimer !== null) {
        clearTimeout(estimator.retryTimer);
        estimator.retryTimer = null;
      }
    } else if (estimator.retryTimer === null) {
      estimator.retryTimer = setTimeout(() => {
        estimator.retryTimer = null;
        // Re-check, don't blindly zero: a real tick can arrive during the wait and move
        // lastTickAt forward, in which case this is no longer a settle at all.
        if (performance.now() - estimator.lastTickAt >= SETTLE_RESET_MIN_IDLE_MS && estimator.estimate !== 0) {
          estimator.estimate = 0;
          onIdleReset?.();
        }
      }, SETTLE_RESET_MIN_IDLE_MS - idleMs);
    }
    return estimator.estimate;
  }
  estimator.lastTickAt = now;
  // Arm the settle retry from each tick, not only from scrollend: a busy runner can drop the retry of the
  // last scrollend, which parks the window at fling size. The retry still waits for 150ms of idle, so a
  // continued scroll clears it.
  if (estimator.retryTimer !== null) {
    clearTimeout(estimator.retryTimer);
    estimator.retryTimer = null;
  }
  estimator.retryTimer = setTimeout(() => {
    estimator.retryTimer = null;
    if (performance.now() - estimator.lastTickAt >= SETTLE_RESET_MIN_IDLE_MS && estimator.estimate !== 0) {
      estimator.estimate = 0;
      onIdleReset?.();
    }
  }, SETTLE_RESET_MIN_IDLE_MS);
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
