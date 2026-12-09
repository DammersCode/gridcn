import { useEffect, useState } from "react";
import { reportCallbackError } from "../store/write-ack";

/** A hook that loads the default export of `load` on first use: null while it loads, false after a failed load; the next use after a failure loads again. `preload` starts the load once in idle time on the client. */
export function lazyPart<Part>(load: () => Promise<{ default: Part }>, failure: string): (() => Part | null | false) & { preload(): void } {
  let loaded: Part | null = null;
  let pending: Promise<unknown> | null = null;
  let preloading = false;
  const start = () =>
    (pending ??= load().then(
      (module) => (loaded = module.default),
      (error: unknown) => {
        pending = null;
        reportCallbackError(failure, error);
      },
    ));
  const preload = () => {
    if (preloading || typeof window === "undefined") return;
    preloading = true;
    const run = () => void start();
    if (typeof requestIdleCallback === "function") requestIdleCallback(run);
    else setTimeout(run);
  };
  function useLazyPart() {
    const [part, setPart] = useState<Part | null | false>(() => loaded);
    useEffect(() => {
      if (part !== null) return;
      let alive = true;
      void start().then(() => {
        if (alive) setPart(() => loaded ?? false);
      });
      return () => {
        alive = false;
      };
    }, [part]);
    return part;
  }
  return Object.assign(useLazyPart, { preload });
}
