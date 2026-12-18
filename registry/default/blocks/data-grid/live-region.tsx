"use client";

import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useDataGridLabels, useDataGridLiveAnnouncement, useDataGridRowMoveAnnouncement, type LiveAnnouncement } from "./store";

/** Trailing pause before the region reads the latest announcement; a rapid run (marker range drag, fast filter edits) collapses into its last one. */
const ANNOUNCEMENT_DEBOUNCE_MS = 500;

export function LiveRegion(): ReactNode {
  const record = useDataGridLiveAnnouncement();
  const { grid, grouping, detail } = useDataGridLabels();
  const rowMoveText = useDataGridRowMoveAnnouncement();
  const [shown, setShown] = useState<LiveAnnouncement | null>(null);
  // role="status" must not live inside role="grid" (axe aria-required-children), so the region portals to <body> after mount.
  const [target, setTarget] = useState<HTMLElement | null>(null);
  useEffect(() => {
    setTarget(document.body);
  }, []);
  // Emptying the region first makes a repeated text read again.
  useEffect(() => {
    setShown(null);
    if (!record) return;
    const t = setTimeout(() => setShown(record), ANNOUNCEMENT_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [record]);

  const text = shown && (shown.kind === "rowMove" ? rowMoveText : shown.kind === "viewStale" ? grid.viewStale : shown.kind === "saveRejected" ? grid.saveRejected(shown.count) : shown.kind === "historyBlocked" ? (shown.partial ? grid.historyRowsNotLoaded : grid.historyRowsGone) : shown.kind === "historyIdTaken" ? grid.historyIdTaken : shown.kind === "groupExpanded" ? (shown.count < 0 ? grouping.expandedUncounted(shown.label ?? "") : grouping.expanded(shown.label ?? "", shown.count)) : shown.kind === "groupCollapsed" ? grouping.collapsed(shown.label ?? "") : shown.kind === "groupFailed" ? grouping.loadFailed(shown.label ?? "") : shown.kind === "groupTooManyOpen" ? grouping.tooManyOpen : shown.kind === "tooManyCells" ? grid.tooManyCells : shown.kind === "writeHeld" ? grid.writeHeld : shown.kind === "columnMoved" ? grid.columnMoved(shown.label ?? "", shown.count) : shown.kind === "columnResized" ? grid.columnResized(shown.label ?? "", shown.count) : shown.kind === "rowMoveSkipped" ? (shown.label ?? "") :shown.kind === "clipboardTruncated" ? grid.clipboardTruncated : shown.kind === "checkedRowsUnloaded" ? grid.checkedRowsUnloaded : shown.kind === "detailOpened" ? detail.opened(shown.label ?? "") : shown.kind === "detailClosed" ? detail.closed(shown.label ?? "") :shown.kind === "rowsChecked" ? (shown.partial ? grid.allMatchingChecked : grid.rowsChecked(shown.count)) : shown.partial ? grid.resultsCountLoaded(shown.count) : shown.count === 0 ? grid.noResults : grid.resultsCount(shown.count));
  if (!target) return null;
  return createPortal(
    <div aria-live="polite" role="status" data-grid-live-region="" className="sr-only">
      {text}
    </div>,
    target,
  );
}
