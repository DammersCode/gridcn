"use client";

import { Fragment, memo, type CSSProperties, type ReactNode } from "react";
import { shallow } from "zustand/vanilla/shallow";
import type { GridRect, OverlayPluginCtx } from "@/registry/default/blocks/data-grid/data-grid";
import { GRID_LAYER, hasAnyPin } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import {
  isRowIdPresenceHighlight,
  isRowIdRangePresenceHighlight,
  type ViewRangePresenceHighlight,
  type PresenceHighlightEntry,
  type RowIdPresenceHighlight,
  type RowIdRangePresenceHighlight,
} from "./presence-store";

/** React's CSSProperties has no custom properties; this one carries the presence color. */
function presenceStyle(style: CSSProperties & { "--presence-color"?: string | undefined }): CSSProperties {
  return style;
}

/** Default cap on the rects ONE range entry can paint (per contiguous fragment): a remote selection of scattered rows must not turn the overlay layer into thousands of divs. Override it with `useDataGridPresence({ maxRects })`; excess fragments are dropped and reported via the `onExcessRects` option. */
export const MAX_RESOLVED_RECTS = 1024;

const FALLBACK_PRESENCE_COLOR = "var(--color-primary)";

/** Returns `color` when the browser parses it as a CSS color, else `var(--color-primary)`; passes through where `CSS.supports` is missing (SSR, jsdom). */
export function safePresenceColor(color: string): string {
  if (typeof CSS === "undefined" || typeof CSS.supports !== "function") return color;
  return CSS.supports("color", color) ? color : FALLBACK_PRESENCE_COLOR;
}

/** Props equality with the rect compared by value: an update of one user resolves new rects for all of them. */
function sameHighlight<P extends { rect: GridRect }>(before: P, after: P): boolean {
  const { rect: a, ...restBefore } = before;
  const { rect: b, ...restAfter } = after;
  return shallow(a, b) && shallow(restBefore, restAfter);
}

/** One remote user's selection-range fill + border, grid-line placed like core's own RangeOverlay; color comes from the highlight itself via `--presence-color`, not a shadcn token. Memoized: the resolved rects keep identity across overlay renders (see `createPresenceOverlay`'s memo), so an unchanged highlight never re-renders its divs on a local keystroke. */
const PresenceHighlightOverlay = memo(function PresenceHighlightOverlay({
  rect,
  color,
  rowTracks,
  colOffset,
  pinStyle,
}: {
  rect: GridRect;
  color: string;
  rowTracks: OverlayPluginCtx["rowTracks"];
  colOffset: number;
  pinStyle?: CSSProperties | undefined;
}) {
  const safeColor = safePresenceColor(color);
  return rowTracks(rect).map((tracks, i) => (
    <div
      key={i}
      data-grid-presence-overlay=""
      data-pinned={pinStyle ? "" : undefined}
      aria-hidden="true"
      className="pointer-events-none border border-[color-mix(in_oklch,var(--presence-color,var(--color-primary))_100%,transparent)] bg-[color-mix(in_oklch,var(--presence-color,var(--color-primary))_12%,transparent)] forced-colors:border-2 forced-colors:border-dashed forced-colors:border-[Highlight]"
      style={presenceStyle({
        // positioned: cells are position:relative, so a static overlay would paint below them;
        // out-of-flow when unpinned, so moving it does not re-lay out the canvas grid
        position: "absolute",
        inset: 0,
        "--presence-color": safeColor,
        gridColumnStart: rect.x + colOffset,
        gridColumnEnd: rect.x + rect.width + colOffset,
        ...tracks,
        ...(pinStyle ? { inset: undefined, ...pinStyle, zIndex: GRID_LAYER.pinnedOverlaySegment } : {}),
      })}
    />
  ));
}, sameHighlight);

/** The remote user's name chip, anchored at a highlight range's top-left VISIBLE corner — only rendered by the caller when that corner survives the window clamp. */
const PresenceLabelChip = memo(function PresenceLabelChip({
  rect,
  color,
  label,
  rowTracks,
  colOffset,
  pinStyle,
}: {
  rect: GridRect;
  color: string;
  label: string;
  rowTracks: OverlayPluginCtx["rowTracks"];
  colOffset: number;
  pinStyle?: CSSProperties | undefined;
}) {
  const safeColor = safePresenceColor(color);
  return (
    <div
      data-grid-presence-label=""
      data-pinned={pinStyle ? "" : undefined}
      aria-hidden="true"
      className="pointer-events-none z-20 flex items-start justify-start"
      style={presenceStyle({
        "--presence-color": safeColor,
        gridColumnStart: rect.x + colOffset,
        gridColumnEnd: rect.x + colOffset + 1,
        ...rowTracks(rect)[0],
        ...pinStyle,
      })}
    >
      <span
        // Lightness below 0.62 gives white text, above gives black; white stays where relative color syntax is missing.
        className="-translate-y-1/2 rounded-sm bg-(--presence-color,var(--color-primary)) px-1.5 py-0.5 text-xs font-medium whitespace-nowrap text-(--grid-presence-label-foreground,white) shadow-sm supports-[color:oklch(from_red_l_c_h)]:text-(--grid-presence-label-foreground,oklch(from_var(--presence-color,var(--color-primary))_clamp(0,calc((0.62-l)*1000),1)_0_h_/_1))"
      >
        {label}
      </span>
    </div>
  );
}, sameHighlight);

/**
 * Resolves rowId-native entries to view-index {@link ViewRangePresenceHighlight}s via the caller's
 * `rowId -> view row` map. A single-cell entry resolves to a 1×1 rect; a range entry paints one
 * rect per contiguous run of resolved rows × resolved columns.
 *
 * A rowId outside the current view is dropped silently (the rowId-native contract). An unresolved
 * column dev-warns once per instance. Column lookup is a linear scan over `visibleColumns`:
 * entry counts are small. A range entry paints at most `maxRects` fragments; the excess is
 * dropped and reported via `onExcessRects`.
 * Pure (no hooks), so tests can call it without React.
 */
export function resolveHighlights(
  entries: readonly PresenceHighlightEntry[],
  rowIdToViewRow: ReadonlyMap<string, number>,
  visibleColumns: readonly { id: string }[],
  onDroppedColumn?: (entry: RowIdPresenceHighlight) => void,
  onUnresolvedColumns?: (entry: RowIdRangePresenceHighlight, unresolvedCount: number) => void,
  onExcessRects?: (entry: RowIdRangePresenceHighlight, kept: number, total: number) => void,
  maxRects: number = MAX_RESOLVED_RECTS,
): ViewRangePresenceHighlight[] {
  const resolved: ViewRangePresenceHighlight[] = [];
  const columnIndex = new Map<string, number>();
  visibleColumns.forEach((c, i) => {
    if (!columnIndex.has(c.id)) columnIndex.set(c.id, i);
  });
  for (const entry of entries) {
    if (isRowIdPresenceHighlight(entry)) {
      const viewRow = rowIdToViewRow.get(entry.rowId);
      if (viewRow === undefined) continue;
      const col = columnIndex.get(entry.columnId) ?? -1;
      if (col === -1) {
        onDroppedColumn?.(entry);
        continue;
      }
      resolved.push({
        id: entry.id,
        color: entry.color,
        range: { x: col, y: viewRow, width: 1, height: 1 },
        label: entry.label,
      });
      continue;
    }
    if (isRowIdRangePresenceHighlight(entry)) {
      const viewRows = entry.rowIds.map((rowId) => rowIdToViewRow.get(rowId)).filter((v): v is number => v !== undefined);
      const colIndexes = entry.columnIds.map((columnId) => columnIndex.get(columnId) ?? -1);
      const viewCols = colIndexes.filter((col) => col !== -1);
      if (viewRows.length === 0 || viewCols.length === 0) continue;
      if (colIndexes.some((col) => col === -1)) {
        onUnresolvedColumns?.(entry, colIndexes.filter((col) => col === -1).length);
      }
      const rowRuns = contiguousRuns(viewRows);
      const colRuns = contiguousRuns(viewCols);
      const total = rowRuns.length * colRuns.length;
      let painted = 0;
      let capped = false;
      for (const rowRun of rowRuns) {
        for (const colRun of colRuns) {
          if (painted >= maxRects) {
            capped = true;
            break;
          }
          resolved.push({
            id: entry.id,
            color: entry.color,
            range: { x: colRun.min, y: rowRun.min, width: colRun.length, height: rowRun.length },
            label: entry.label,
          });
          painted += 1;
        }
        if (capped) break;
      }
      if (capped) onExcessRects?.(entry, maxRects, total);
      continue;
    }
    resolved.push(entry);
  }
  return resolved;
}

/** Ascending runs of contiguity in a number list: [0, 1, 3] -> [{ min: 0, length: 2 }, { min: 3, length: 1 }]; duplicates collapse. */
function contiguousRuns(values: number[]): { min: number; length: number }[] {
  const runs: { min: number; length: number }[] = [];
  let start = Number.POSITIVE_INFINITY;
  let prev = Number.NEGATIVE_INFINITY;
  for (const v of [...values].sort((a, b) => a - b)) {
    if (v === prev) continue;
    if (v !== prev + 1) {
      if (start !== Number.POSITIVE_INFINITY) runs.push({ min: start, length: prev - start + 1 });
      start = v;
    }
    prev = v;
  }
  if (start !== Number.POSITIVE_INFINITY) runs.push({ min: start, length: prev - start + 1 });
  return runs;
}

/**
 * Renders every active highlight into the overlay layer using the SAME window-clamp + pin-zone
 * segmentation pipeline core's own built-in overlays use (via `ctx`), so a highlight spanning a
 * pinned column splits into pinned/unpinned segments and paints at the pinned cell's actual screen
 * position exactly like a selection range does. The plugin's `Overlay` calls this function.
 * `highlights` must already be resolved to view-index (see {@link resolveHighlights}) — the caller
 * (`createPresenceOverlay`) does that resolution itself since it's the one already subscribed to core
 * hooks inside `DataGridOverlays`'s render, keeping this function a plain (hook-free) renderer.
 */
export function renderPresenceOverlay(highlights: readonly ViewRangePresenceHighlight[], ctx: OverlayPluginCtx): ReactNode {
  const { rowTracks, clampRowStart, clampRowEnd, colCount, colOffset, pinTrack, splitRectByPinZones, clampRectToWindow } = ctx;
  const pinned = hasAnyPin(pinTrack) ? pinTrack : undefined;
  const segment = (rect: GridRect) => (pinned ? splitRectByPinZones(rect, pinned) : [{ rect, pinStyle: undefined }]);

  return (
    <>
      {/* entries are keyed by POSITION, not `id`: the id contract is "unique per entry", but a
          peer sending duplicate ids must not break reconciliation (unsupported duplicate React
          keys) — position is always unique per sibling */}
      {highlights.map((highlight, i) => {
        const clamped = clampRectToWindow(highlight.range, clampRowStart, clampRowEnd, colCount);
        if (!clamped) return null;
        // top-left corner chip only shows while that exact cell survives the clamp (same guard idea as core's own fill-handle corner check).
        const topLeftOnWindow = clamped.x === highlight.range.x && clamped.y === highlight.range.y;
        const topLeftPinStyle = pinned && pinned.pins[highlight.range.x]
          ? segment({ x: highlight.range.x, y: highlight.range.y, width: 1, height: 1 })[0]?.pinStyle
          : undefined;
        return (
          <Fragment key={i}>
            {segment(clamped).map((seg, j) => (
              <PresenceHighlightOverlay
                key={`presence-${i}-${j}`}
                rect={seg.rect}
                color={highlight.color}
                rowTracks={rowTracks}
                colOffset={colOffset}
                pinStyle={seg.pinStyle}
              />
            ))}
            {topLeftOnWindow && highlight.label && (
              <PresenceLabelChip
                rect={{ x: highlight.range.x, y: highlight.range.y, width: 1, height: 1 }}
                color={highlight.color}
                label={highlight.label}
                rowTracks={rowTracks}
                colOffset={colOffset}
                pinStyle={topLeftPinStyle}
              />
            )}
          </Fragment>
        );
      })}
    </>
  );
}
