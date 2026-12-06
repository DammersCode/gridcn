/** Resolves with the element once it exists and lays out taller than its box, or `null` when the signal aborts. */
export function waitForScrollElement(find: () => HTMLElement | null, signal: AbortSignal): Promise<HTMLElement | null> {
  return new Promise((resolve) => {
    function poll() {
      if (signal.aborted) return resolve(null);
      const el = find();
      if (el && el.scrollHeight > el.clientHeight) return resolve(el);
      requestAnimationFrame(poll);
    }
    poll();
  });
}
