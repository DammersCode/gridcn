"use client";

import { useState } from "react";
import { MAX_RENDERED_ROWS } from "./use-row-window";

type ContentHeightInput = {
  /** Where data row 0 starts: the header track plus the pinned-top band. */
  effectiveHeaderHeight: number;
  pinnedBottomHeight: number;
  rowCount: number;
  rowHeight: number;
  clientHeight: number;
  loading: boolean;
  hasError: boolean;
};

/** The root's scroll extent, its loading skeleton and bar, and the latch that caps an unbounded viewport. */
export function useContentHeight({ effectiveHeaderHeight, pinnedBottomHeight, rowCount, rowHeight, clientHeight, loading, hasError }: ContentHeightInput) {
  // Full scroll extent includes both pinned bands: the top band sits above row 0 (part of
  // effectiveHeaderHeight already), the bottom band needs its own extra room reserved past the
  // last data row so the native scrollbar's range still covers exactly the data rows plus both bands.
  const contentHeight = effectiveHeaderHeight + rowCount * rowHeight + pinnedBottomHeight;

  // loading+empty: enough skeleton rows to fill the viewport below the header, plus
  // one so a partial row is visible at the bottom edge like the real virtualized body would show.
  const showLoadingSkeleton = loading && rowCount === 0 && !hasError;
  const skeletonRowCount = showLoadingSkeleton ? Math.max(1, Math.ceil((clientHeight - effectiveHeaderHeight) / rowHeight) + 1) : 0;
  const showLoadingBar = loading && rowCount > 0;

  const [unbounded, setUnbounded] = useState(false);
  if (!unbounded && clientHeight / rowHeight > MAX_RENDERED_ROWS) setUnbounded(true);

  return { contentHeight, showLoadingSkeleton, skeletonRowCount, showLoadingBar, unbounded };
}
