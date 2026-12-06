import { useLayoutEffect, useRef, type ReactNode } from "react";

/** Calls `onCommit` once per commit of the calling component; StrictMode's second render and its remount of a mount count once. */
export function useOnCommit(onCommit: () => void): void {
  const renders = useRef(0);
  const counted = useRef(0);
  renders.current++;
  useLayoutEffect(() => {
    if (counted.current === renders.current) return;
    counted.current = renders.current;
    onCommit();
  });
}

/** Renders `children` and calls `onCommit` once per commit, for a render function such as `renderCell` that cannot hold a hook. */
export function CommitProbe({ onCommit, children }: { onCommit: () => void; children?: ReactNode }): ReactNode {
  useOnCommit(onCommit);
  return children;
}
