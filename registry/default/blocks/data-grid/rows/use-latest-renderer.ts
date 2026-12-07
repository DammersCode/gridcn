"use client";

import { useCallback, useLayoutEffect, useRef, useState } from "react";

/**
 * A stable-identity wrapper that calls the latest `renderer`. An inline renderer then leaves the
 * memoized rows and the root context alone; its output refreshes when its row or header re-renders.
 */
export function useLatestRenderer<Ctx>(renderer: ((ctx: Ctx) => React.ReactNode) | undefined): ((ctx: Ctx) => React.ReactNode) | undefined {
  const latest = useRef(renderer);
  useLayoutEffect(() => {
    latest.current = renderer;
  }, [renderer]);
  // latest is set only after the rows render, so a renderer passed after mount falls back to the one this wrapper was made for
  const [base, setBase] = useState(() => renderer);
  if ((renderer === undefined) !== (base === undefined)) setBase(() => renderer);
  const stable = useCallback((ctx: Ctx) => (latest.current ?? base)?.(ctx), [base]);
  return renderer === undefined ? undefined : stable;
}
