"use client";

import { memo, useLayoutEffect, useMemo, useRef, type ComponentType, type CSSProperties, type ReactNode } from "react";
import { useStore } from "zustand";
import { useShallow } from "zustand/react/shallow";
import { useDataGridVisibleColumns, type OverlayPluginCtx } from "@/registry/default/blocks/data-grid/data-grid";
import { GRID_LAYER, dataIndexAt, hasAnyPin, rowIdAtViewRow, useDataGridSelector } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { cellComments } from "./comment-state";
import type { CommentEngine } from "./comment-engine";
import type { UseDataGridCommentsOptions } from "./types";

export const MAX_MARKERS = 2048;

type Marker = { key: string; rowId: string; columnId: string; viewRow: number; col: number; unresolved: boolean };

type MarkerProps = {
  marker: Marker;
  rowTracks: OverlayPluginCtx["rowTracks"];
  colOffset: number;
  pinStyle: CSSProperties | undefined;
  onOpen: (rowId: string, columnId: string) => void;
};

const CommentMarker = memo(function CommentMarker({ marker, rowTracks, colOffset, pinStyle, onOpen }: MarkerProps) {
  return (
    <div
      data-grid-comment-marker-cell=""
      data-pinned={pinStyle ? "" : undefined}
      className="pointer-events-none"
      style={{
        // out of flow when unpinned, so a marker change never re-lays out the rows canvas
        position: "absolute",
        inset: 0,
        gridColumnStart: marker.col + colOffset,
        gridColumnEnd: marker.col + colOffset + 1,
        ...rowTracks({ x: marker.col, y: marker.viewRow, width: 1, height: 1 })[0],
        // one step above the active cell it marks, so a pinned cell still covers an unpinned marker
        zIndex: (pinStyle ? GRID_LAYER.activePinnedCell : GRID_LAYER.activeCell) + 1,
        ...(pinStyle ? { inset: undefined, ...pinStyle } : {}),
      }}
    >
      <span
        aria-hidden="true"
        data-grid-comment-marker=""
        data-unresolved={marker.unresolved ? "" : undefined}
        className="pointer-events-auto absolute end-[var(--grid-comment-marker-inset,0px)] top-0 block size-2 cursor-pointer pointer-coarse:size-6"
        onClick={(event) => {
          event.stopPropagation();
          onOpen(marker.rowId, marker.columnId);
        }}
        onPointerDown={(event) => event.stopPropagation()}
        onDoubleClick={(event) => event.stopPropagation()}
      >
        <span
          className={`pointer-events-none absolute end-[var(--grid-comment-marker-inset,0px)] top-0 block size-2 ${
            marker.unresolved
              ? "bg-primary [clip-path:polygon(0_0,100%_0,100%_100%)] rtl:[clip-path:polygon(0_0,100%_0,0_100%)] forced-colors:bg-[Highlight]"
              : "rounded-full border border-primary forced-colors:border-[CanvasText]"
          }`}
        />
      </span>
    </div>
  );
});

/** Walks the rendered rows once; only rows with comments read their cells. `revision` keys the memo on the mutable add-on state. */
function computeMarkers(
  core: CommentEngine["store"]["core"],
  rowIds: readonly (string | undefined)[],
  columnIndex: ReadonlyMap<string, number>,
  hideResolved: boolean,
  resolveEnabled: boolean,
  firstViewRow: number,
  revision: number,
): Marker[] {
  const list: Marker[] = [];
  if (revision < 0) return list;
  for (let i = 0; i < rowIds.length && list.length < MAX_MARKERS; i += 1) {
    const rowId = rowIds[i];
    if (rowId === undefined) continue;
    const columns = core.index.get(rowId);
    if (!columns) continue;
    for (const columnId of columns.keys()) {
      const col = columnIndex.get(columnId);
      if (col === undefined) continue;
      const entries = cellComments(core, rowId, columnId);
      if (entries.length === 0) continue;
      const unresolved = !resolveEnabled || entries.some((e) => !e.comment.resolved);
      if (!unresolved && hideResolved) continue;
      list.push({ key: `${rowId}\u0001${columnId}`, rowId, columnId, viewRow: firstViewRow + i, col, unresolved });
      if (list.length >= MAX_MARKERS) break;
    }
  }
  return list;
}

/** The Overlay component of the plugin, closed over the engine. */
export function createCommentsOverlay(engine: CommentEngine, getOptions: () => UseDataGridCommentsOptions): ComponentType<OverlayPluginCtx> {
  function CommentsOverlay(ctx: OverlayPluginCtx): ReactNode {
    const { rowTracks, clampRowStart, clampRowEnd, colOffset, pinTrack, splitRectByPinZones } = ctx;
    const revision = useStore(engine.store.ui, (s) => s.revision);
    const visibleColumns = useDataGridVisibleColumns();
    const kept = useRef<{ viewIndex: unknown; data: unknown; getRowId: unknown; start: number; end: number; ids: readonly (string | undefined)[] } | null>(null);
    const rowIds = useDataGridSelector<unknown, readonly (string | undefined)[]>(
      useShallow((s) => {
        const last = kept.current;
        // a loaded hole changes `data`, so the ids are kept per view, data and getRowId
        if (last && last.viewIndex === s.viewIndex && last.data === s.data && last.getRowId === s.getRowId && last.start === clampRowStart && last.end === clampRowEnd) return last.ids;
        const ids: (string | undefined)[] = [];
        for (let viewRow = clampRowStart; viewRow < clampRowEnd; viewRow += 1) ids.push(dataIndexAt(s, viewRow) === undefined ? undefined : rowIdAtViewRow(s, viewRow));
        kept.current = { viewIndex: s.viewIndex, data: s.data, getRowId: s.getRowId, start: clampRowStart, end: clampRowEnd, ids };
        return ids;
      }),
    );
    useLayoutEffect(() => {
      engine.noteRowsRendered(rowIds.filter((id): id is string => id !== undefined));
    }, [rowIds]);

    const hideResolved = getOptions().hideResolved === true;
    const resolveEnabled = getOptions().enableResolve !== false;
    const columnIndex = useMemo(() => new Map(visibleColumns.map((c, i) => [c.id, i])), [visibleColumns]);

    const markers = useMemo(
      () => computeMarkers(engine.store.core, rowIds, columnIndex, hideResolved, resolveEnabled, clampRowStart, revision),
      [rowIds, columnIndex, hideResolved, resolveEnabled, clampRowStart, revision],
    );

    const onOpen = useMemo(() => (rowId: string, columnId: string) => void engine.openComments({ rowId, columnId }, "pointer"), []);

    return (
      <>
        {markers.map((marker) => {
          const segments = hasAnyPin(pinTrack) ? splitRectByPinZones({ x: marker.col, y: marker.viewRow, width: 1, height: 1 }, pinTrack) : [{ rect: { x: marker.col, y: marker.viewRow, width: 1, height: 1 }, pinStyle: undefined }];
          const segment = segments[0];
          if (!segment) return null;
          return (
            <CommentMarker
              key={marker.key}
              marker={marker}
              rowTracks={rowTracks}
              colOffset={colOffset}
              pinStyle={"pinStyle" in segment ? segment.pinStyle : undefined}
              onOpen={onOpen}
            />
          );
        })}
      </>
    );
  }
  return CommentsOverlay;
}
