import { useEffect, useState } from "react";
import { reportCallbackError } from "../store/write-ack";

/** A hook that loads the default export of `load` on first use: null while it loads, false after a failed load; the next use after a failure loads again. */
export function lazyPart<Part>(load: () => Promise<{ default: Part }>, failure: string): () => Part | null | false {
  let loaded: Part | null = null;
  let pending: Promise<unknown> | null = null;
  const start = () =>
    (pending ??= load().then(
      (module) => (loaded = module.default),
      (error: unknown) => {
        pending = null;
        reportCallbackError(failure, error);
      },
    ));
  return function useLazyPart() {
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
  };
}
