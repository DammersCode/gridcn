/** Resolves with the element once it exists and has a laid-out box, or `null` when the signal aborts. */
export function waitForScrollElement(find: () => HTMLElement | null, signal: AbortSignal): Promise<HTMLElement | null> {
  return new Promise((resolve) => {
    function poll() {
      if (signal.aborted) return resolve(null);
      const el = find();
      // A collapsed tree does not overflow, so a laid-out box is the readiness signal.
      if (el && el.clientHeight > 0) return resolve(el);
      requestAnimationFrame(poll);
    }
    poll();
  });
}
