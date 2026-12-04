import { useEffect, useRef } from "react";

/**
 * Guards a one-shot commit against StrictMode double-invoke and Enter-then-blur double-commit;
 * `tryCommit` returns false after the first call. `reset` re-arms it — used after an ASYNC
 * Standard Schema commit resolves with issues (editing stays open, see use-async-validate.ts):
 * without a reset, the guard would silently swallow every retry for the rest of that edit session.
 * Pass the editor's `rejectionCount` to re-arm it on each rejection; `onRejected` runs then too.
 */
export function useCommitGuard(options?: { rejectionCount?: number | undefined; onRejected?: (() => void) | undefined }) {
  const firedRef = useRef(false);
  const count = options?.rejectionCount ?? 0;
  const onRejected = options?.onRejected;
  const lastCount = useRef(count);
  // A rejection, not pending turning false: Escape clears pending right before unmount, and the unmount's blur would commit again.
  useEffect(() => {
    if (count !== lastCount.current) {
      firedRef.current = false;
      onRejected?.();
    }
    lastCount.current = count;
  }, [count, onRejected]);
  return {
    tryCommit: () => {
      if (firedRef.current) return false;
      firedRef.current = true;
      return true;
    },
    reset: () => {
      firedRef.current = false;
    },
  };
}
