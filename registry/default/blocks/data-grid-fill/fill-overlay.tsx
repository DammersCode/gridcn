"use client";

import type { CSSProperties, ReactNode } from "react";
import type { GridRect, OverlayPluginCtx } from "@/registry/default/blocks/data-grid/data-grid";
import { BLANK_COLUMN_WIDTH, GRID_LAYER, hasAnyPin } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { cn } from "@/lib/utils";
import type { FillHandleHandlers } from "./use-fill-handle";

type RowTrack = ReturnType<OverlayPluginCtx["rowTracks"]>[number];

/** The dashed fill-drag preview rect, window-relative, grid-line placed like core's own RangeOverlay; pinned segments add their zone's counter-offset + z-index 2 (above pinned cells' z1). */
function FillPreviewOverlay({ rect, tracks, colOffset, pinStyle }: { rect: GridRect; tracks: RowTrack; colOffset: number; pinStyle?: CSSProperties | undefined }) {
  return (
    <div
      data-grid-fill-preview=""
      data-pinned={pinStyle ? "" : undefined}
      aria-hidden="true"
      className="pointer-events-none border border-dashed border-primary bg-primary/5"
      style={{
        // positioned: cells are position:relative, so a static overlay would paint below them;
        // out-of-flow when unpinned, so moving it does not re-lay out the canvas grid
        position: "absolute",
        inset: 0,
        gridColumnStart: rect.x + colOffset,
        gridColumnEnd: rect.x + rect.width + colOffset,
        ...tracks,
        ...(pinStyle ? { inset: undefined, ...pinStyle, zIndex: GRID_LAYER.pinnedOverlaySegment } : {}),
      }}
    />
  );
}

/** The part of the preview over the blank columns, which have no grid lines. */
function BlankFillPreview({ rect, tracks, colCount, columnsEnd }: { rect: GridRect; tracks: RowTrack; colCount: number; columnsEnd: number }) {
  const first = Math.max(rect.x, colCount);
  return (
    <div
      data-grid-fill-preview=""
      aria-hidden="true"
      className={cn("pointer-events-none border border-dashed border-primary bg-primary/5", rect.x < colCount && "border-s-0")}
      style={{ position: "absolute", insetBlock: 0, insetInlineStart: columnsEnd + (first - colCount) * BLANK_COLUMN_WIDTH, width: (rect.x + rect.width - first) * BLANK_COLUMN_WIDTH, ...tracks }}
    />
  );
}

/** The small draggable square at a range's bottom-right corner that starts a fill drag; adds the corner column's pin offset when it falls in a pinned zone. */
function FillHandle({
  rect,
  tracks,
  colOffset,
  pinStyle,
  onPointerDown,
}: {
  rect: GridRect;
  /** The tracks of the corner row, so the handle sits at its data bottom. */
  tracks: RowTrack;
  colOffset: number;
  pinStyle?: CSSProperties | undefined;
  onPointerDown: FillHandleHandlers["onPointerDown"];
}) {
  return (
    <div
      data-grid-fill-handle=""
      // mouse-only drag affordance (Ctrl+D/Ctrl+R cover the keyboard-equivalent fill actions) — not
      // focusable/operable via keyboard or AT, so it's hidden from the accessibility tree entirely.
      aria-hidden="true"
      // grid-placed on the cell holding the range's bottom-right corner, self-aligned into that
      // cell's own corner so it reads as sitting "on" the selection edge rather than centered in it.
      className="pointer-events-auto relative z-20 size-2 place-self-end cursor-crosshair border border-background bg-primary before:absolute before:left-1/2 before:top-1/2 before:size-6 before:-translate-x-1/2 before:-translate-y-1/2 before:content-['']"
      style={{
        gridColumnStart: rect.x + rect.width + colOffset - 1,
        gridColumnEnd: rect.x + rect.width + colOffset,
        ...tracks,
        ...pinStyle,
      }}
      onPointerDown={onPointerDown}
    />
  );
}

/**
 * Everything {@link renderFillOverlay} needs beyond the plugin `ctx` — the live selection/editing
 * state and drag preview, plus `onPointerDown` itself (sourced from the add-on's `fillStore`,
 * since the real handler is produced by the plugin's `Mount`, which renders in a different part of
 * the tree than this overlay).
 */
export type FillOverlayState = {
  fillPreview: GridRect | null;
  /** The inline end of the last column in px, where the blank columns start. */
  columnsEnd: number;
  /** Primary selection range (view-index), or `null` when there's no current range (row/column-channel-only selection, or a clear). */
  primaryRange: GridRect | null;
  /** True while a cell is being edited — hides the handle. */
  editing: boolean;
  /** Fill is disabled (grid readOnly or the add-on's `enableFill: false` option), so the handle would be dead UI — hidden. */
  disabled: boolean;
  /** `null` before the plugin's `Mount` mounts — hides the handle. */
  onPointerDown: FillHandleHandlers["onPointerDown"] | null;
};

/**
 * Renders the fill-preview strip and the fill handle into the overlay layer using the SAME
 * window-clamp + pin-zone segmentation pipeline core's own built-in overlays use (via `ctx`).
 * The fill plugin's `Overlay` component is this render: preview before the active-cell ring (the
 * ring is core's own concern — see the ctx's doc comment on plugin placement), so DOM order
 * matches the built-in layers.
 */
export function renderFillOverlay(state: FillOverlayState, ctx: OverlayPluginCtx): ReactNode {
  const { rowTracks, clampRowStart, clampRowEnd, colCount, colOffset, pinTrack, selectionPointer, splitRectByPinZones, clampRectToWindow } = ctx;
  const pinned = hasAnyPin(pinTrack) ? pinTrack : undefined;
  const segment = (rect: GridRect) => (pinned ? splitRectByPinZones(rect, pinned) : [{ rect, pinStyle: undefined }]);

  const clampedFillPreview = state.fillPreview ? clampRectToWindow(state.fillPreview, clampRowStart, clampRowEnd, colCount) : null;

  const preview = state.fillPreview;
  const blankPreview = preview && preview.x + preview.width > colCount ? clampRectToWindow(preview, clampRowStart, clampRowEnd, preview.x + preview.width) : null;

  // hidden while editing, when disabled (the fill would be dead UI), when selection is
  // rows/columns-channel only (no `current` range), or before the plugin's `Mount` has registered a
  // handler — the same guard the built-in layer uses.
  const onPointerDown = state.onPointerDown;
  const showFillHandle = onPointerDown && !state.editing && state.primaryRange && !state.disabled && selectionPointer !== "touch";
  const clampedPrimary = state.primaryRange ? clampRectToWindow(state.primaryRange, clampRowStart, clampRowEnd, colCount) : null;
  const cornerTrack = state.primaryRange ? rowTracks({ ...state.primaryRange, y: state.primaryRange.y + state.primaryRange.height - 1, height: 1 })[0] : undefined;
  const cornerCol = state.primaryRange ? state.primaryRange.x + state.primaryRange.width - 1 : null;
  const fillHandlePinStyle =
    cornerCol !== null && pinned && pinned.pins[cornerCol] ? segment({ x: cornerCol, y: 0, width: 1, height: 1 })[0]?.pinStyle : undefined;

  return (
    <>
      {clampedFillPreview &&
        segment(clampedFillPreview).flatMap((seg, j) =>
          rowTracks(seg.rect).map((tracks, t) => (
            <FillPreviewOverlay key={`fill-preview-${j}-${t}`} rect={seg.rect} tracks={tracks} colOffset={colOffset} pinStyle={seg.pinStyle} />
          )),
        )}
      {blankPreview && rowTracks(blankPreview).map((tracks, t) => <BlankFillPreview key={`fill-preview-blank-${t}`} rect={blankPreview} tracks={tracks} colCount={colCount} columnsEnd={state.columnsEnd} />)}
      {showFillHandle && clampedPrimary && state.primaryRange && cornerTrack &&
        clampedPrimary.y + clampedPrimary.height === state.primaryRange.y + state.primaryRange.height &&
        clampedPrimary.x + clampedPrimary.width === state.primaryRange.x + state.primaryRange.width && (
          <FillHandle
            rect={state.primaryRange}
            tracks={cornerTrack}
            colOffset={colOffset}
            pinStyle={fillHandlePinStyle}
            onPointerDown={onPointerDown}
          />
        )}
    </>
  );
}
