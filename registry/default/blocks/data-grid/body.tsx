"use client";

import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import {
  useDataGridActions,
  useDataGridInternalActions,
  useDataGridActiveCell,
  useDataGridReadOnly,
  useDataGridRowCount,
  useDataGridRowIds,
  useDataGridRowMarkers,
  useDataGridSelector,
  useDataGridStoreApi,
  type AnyColumnDef,
} from "./store";
import { selectRowIdToViewRow } from "./store/hooks";
import { useDataGridInstanceId, useDataGridStore } from "./store/provider";
import { useRowWindow } from "./virtualization/use-row-window";
import { GRID_ORIGIN_MARGIN_ROWS, rowTrackTemplate } from "./virtualization/row-tracks";
import { useCanvasOffset } from "./virtualization/use-scroll-snapshot";
import { useDataGridRootContext, type RenderedColumn } from "./layout-context";
import { DataGridDetailToggleRow, DataGridDetailToggleTreeRow, DataGridRow, DataGridTreeRow } from "./row";
import { DataGridGroupRow } from "./rows/group-row";
import type { RowGeometry } from "./virtualization/row-geometry";
import { viewPositionAt, viewShapeOf } from "./store/view-shape";
import { groupIndexAt } from "./store/view-rows";
import { DataGridOverlays } from "./overlays";
import { predictBlockTarget, useRowReorder } from "./rows/use-row-reorder";
import { CompactSelection } from "./selection";
import type { CompactSelectionLike } from "./types";
import { isReorderMarkerMode } from "./rows/marker-width";
import { FLASH_KEYFRAMES } from "./cell";
import { createRowElementRegistry } from "./row-element-registry";
import { GRID_LAYER } from "./layers";
import { gridAttrSelector } from "./data-attributes";
import { emitFromListener } from "./store/data-write";
import { LiveRegion } from "./live-region";
// file-local declaration, so the literal below typechecks in consumers without @types/node
declare const process: { env: { NODE_ENV?: string | undefined } };

/** Real-index `[min, max+1)` bounds of the currently rendered UNPINNED columns.
 * Overlay segmentation clamps its unpinned segment to this, so it never reaches off-screen track
 * positions the virtualized window did not render. An empty window collapses to a zero-width range. */
function unpinnedWindowRange(
  renderedColumns: readonly RenderedColumn[],
  pins: readonly (AnyColumnDef["pin"] | undefined)[],
): { start: number; end: number } {
  let min = Infinity;
  let max = -Infinity;
  for (const { index } of renderedColumns) {
    if (pins[index] !== undefined) continue;
    if (index < min) min = index;
    if (index > max) max = index;
  }
  return Number.isFinite(min) ? { start: min, end: max + 1 } : { start: 0, end: 0 };
}

const warnedRowCountMismatch = /* @__PURE__ */ new WeakSet<object>();

/** Dev-only: warn once per grid when the rendered row set is not exactly the virtualized range plus the off-window active row. */
function warnRowCountMismatch(grid: object, indicesLength: number, expected: number, start: number, end: number, activeRowOffWindow: boolean): void {
  if (indicesLength === expected || warnedRowCountMismatch.has(grid)) return;
  warnedRowCountMismatch.add(grid);
  console.warn(
    `[data-grid] rendered row count (${indicesLength}) does not match the expected window size (${expected}) — start=${start} end=${end} activeRowOffWindow=${activeRowOffWindow}.`,
  );
}

// Firefox gives an element taller than about 17.9 million px a height of 0; Chromium clamps at 33.5 million.
const BROWSER_HEIGHT_LIMIT_WARN_PX = 17_800_000;
const CHROMIUM_HEIGHT_LIMIT_PX = 33_554_400;

function warnHeightLimit(rowCount: number, rowHeight: number): void {
  // keeps the message text out of a production build
  if (process.env.NODE_ENV === "production") return;
  // Two significant digits, so a large row height still names a nonzero row count.
  const roundDown = (px: number) => {
    const rows = Math.floor(px / rowHeight);
    const step = 10 ** Math.max(0, Math.floor(Math.log10(Math.max(rows, 1))) - 1);
    return Math.floor(rows / step) * step;
  };
  const firefoxRows = roundDown(BROWSER_HEIGHT_LIMIT_WARN_PX);
  const chromiumRows = roundDown(CHROMIUM_HEIGHT_LIMIT_PX);
  console.warn(
    `[data-grid] ${rowCount} rows at ${rowHeight}px need ${rowCount * rowHeight}px of scroll height, which is above the browser height limit (about 17.9 million px in Firefox, 33.5 million px in Chromium). Firefox shows no scroll range above about ${firefoxRows.toLocaleString("en-US")} rows at this row height. Chromium cannot reach the rows past about ${chromiumRows.toLocaleString("en-US")}. The Row limits page (https://gridcn.vercel.app/docs/performance/row-limits) lists the limits.`,
  );
}

/**
 * Gives a data row with an open detail row the data part of its shared track, and every row its `aria-rowindex` among
 * the data rows and the open detail rows.
 */
function placeDataPart(el: HTMLElement, geometry: RowGeometry | null, viewRowIndex: number, ariaRowIndexOffset: number): void {
  const detail = geometry?.detailOf(viewRowIndex) ?? 0;
  // An explicit height, not a bottom margin: a parked row with a margin collapses to 0 px.
  const height = geometry && detail > 0 ? `${geometry.heightOf(viewRowIndex) - detail}px` : "";
  if (el.style.height !== height) {
    el.style.height = height;
    el.style.alignSelf = height && "start";
  }
  const ariaRowIndex = String((geometry ? geometry.ariaIndexOf(viewRowIndex) : viewRowIndex + 1) + 1 + ariaRowIndexOffset);
  if (el.getAttribute("aria-rowindex") !== ariaRowIndex) el.setAttribute("aria-rowindex", ariaRowIndex);
}

/** First child of the rows canvas: its layout effect runs before the row cells', so child effects and measurements see the canvas at its final offset. */
// The scroll element arrives as a prop: a memoized anchor re-renders when it attaches.
function CanvasOffsetAnchor({ scrollElement, baseOffset }: { scrollElement: HTMLElement | null; baseOffset: number }): ReactNode {
  const anchorRef = useRef<HTMLStyleElement>(null);
  useCanvasOffset(scrollElement, anchorRef, baseOffset);
  return <style ref={anchorRef}>{FLASH_KEYFRAMES}</style>;
}

/** Props for {@link DataGridBody}. */
export type DataGridBodyProps = {
  /** Merged onto the rows-canvas element (the transformed canvas holding the virtualized rows and overlays, not the scroll root). */
  className?: string | undefined;
};

/** Renders only the virtualized rows for the current scroll position, plus the active row so focus survives scrolling it out of view. */
export function DataGridBody({ className }: DataGridBodyProps): ReactNode {
  const {
    scrollRef,
    viewportRef,
    renderedColumns,
    rowHeight,
    headerHeight,
    headerRowCount,
    pinnedTopHeight,
    pinnedBottomHeight,
    pinnedTopCount,
    template,
    layout,
    interaction,
    getRowClassName,
    getCellClassName,
    classNameRevision,
    renderedRowsRef,
    renderMarker,
    renderGroupLabel,
    cellErrorScope,
  } = useDataGridRootContext();
  const readOnly = useDataGridReadOnly();
  const storeApi = useDataGridStoreApi();
  const rowMarkers = useDataGridRowMarkers();
  const rowCount = useDataGridRowCount();
  const activeCell = useDataGridActiveCell();
  // Changes with the hierarchy, not only with its presence: the compiled build reuses the rows while no render input changes.
  const shapeKey = useDataGridSelector((s) => (viewShapeOf(s) === null ? null : (s.groupLayout ?? s.viewIndex)));
  // A uniform geometry changes identity only with the row count or row height, which re-render the body anyway.
  const rowGeometry = useDataGridSelector((s) => s.rowGeometry);
  // Null while the rows are uniform (no getRowHeight, no open detail row in view).
  const variableGeometry = rowGeometry.uniform === null ? rowGeometry : null;
  // Data row 0 starts below the header AND any pinned-top band (shrunken effective viewport);
  // the pinned-bottom band shrinks the window's bottom edge the same way.
  const effectiveHeaderHeight = headerHeight + pinnedTopHeight;
  // The uniform geometry goes in too, so the scroll anchor holds when the rows turn variable or uniform.
  const { start, end, windowTop, measured, element: scrollElement } = useRowWindow(scrollRef, {
    rowCount,
    rowHeight,
    dataRowTop: effectiveHeaderHeight,
    bottomInset: pinnedBottomHeight,
    rowGeometry,
  });

  const renderDetail = useDataGridSelector((s) => s.renderDetail);
  const { detail: detailFeature } = storeApi.getState();
  const DetailRow = detailFeature?.Row;
  const DetailShadowMask = detailFeature?.ShadowMask;
  // A detail that holds focus renders off-window like the active row, by row id so a view rebuild keeps it.
  const [focusedDetailId, setFocusedDetailId] = useState<string | null>(null);
  const onDetailFocusWithin = useCallback((rowId: string, focused: boolean) => setFocusedDetailId((held) => (focused ? rowId : held === rowId ? null : held)), []);
  const focusedDetailRow = useDataGridStore((s) => {
    const viewRow = focusedDetailId === null ? undefined : selectRowIdToViewRow(s).get(focusedDetailId);
    return viewRow !== undefined && s.rowGeometry.detailOf(viewRow) > 0 ? viewRow : -1;
  });

  // Variable heights warn from the store at a lower cap.
  const warnedHeightLimitRef = useRef(false);
  useEffect(() => {
    if (warnedHeightLimitRef.current || variableGeometry !== null || rowCount * rowHeight <= BROWSER_HEIGHT_LIMIT_WARN_PX) return;
    warnedHeightLimitRef.current = true;
    warnHeightLimit(rowCount, rowHeight);
  }, [rowCount, rowHeight, variableGeometry]);

  // Fires after the commit and only when the committed range moved, so the one flushSync per scroll tick stays untouched.
  // `measured` skips the fallback range that useRowWindow replaces before paint; no consumer acts on it.
  // The callback is read at fire time, so a new callback identity never fires it.
  const lastFiredRangeRef = useRef<{ start: number; end: number } | null>(null);
  useEffect(() => {
    if (!measured) return;
    const last = lastFiredRangeRef.current;
    if (last && last.start === start && last.end === end) return;
    lastFiredRangeRef.current = { start, end };
    const onRenderedRowsChange = storeApi.getState().onRenderedRowsChange;
    if (onRenderedRowsChange) emitFromListener("onRenderedRowsChange", () => onRenderedRowsChange({ start, end }));
  }, [start, end, measured, storeApi]);

  // One autosize pass per mount, once the grid is measured and the view has rows (a lazy grid waits for its first page).
  // Columns with a saved width keep it; a one-shot store subscription avoids a re-render per view change.
  const autosizeOnMount = useDataGridSelector((s) => s.autosizeOnMount);
  const autoSizedOnMount = useRef(false);
  useEffect(() => {
    if (!autosizeOnMount || autoSizedOnMount.current || !measured) return;
    const base = typeof autosizeOnMount === "object" ? autosizeOnMount : undefined;
    let unsubscribe: () => void = () => {};
    const run = () => {
      if (autoSizedOnMount.current) return;
      const s = storeApi.getState();
      if (s.viewIndex.length === 0) return;
      autoSizedOnMount.current = true;
      unsubscribe();
      const saved = new Set(Object.keys(s.columnWidths));
      const columnIds = (base?.columnIds ?? s.visibleColumns.map((column) => column.id)).filter((id) => !saved.has(id));
      s.actions.autosizeColumns({ ...base, columnIds });
    };
    unsubscribe = storeApi.subscribe(run);
    run();
    return unsubscribe;
  }, [autosizeOnMount, measured, storeApi]);

  // Rows keyed by getRowId: a window shift mounts only the entered rows and unmounts only the left ones, so the body never blanks.
  const viewRowIndices = useMemo(() => {
    const indices: number[] = [];
    for (let i = start; i < end; i++) indices.push(i);
    // the active row always renders, even off-window, so focus survives scroll
    const activeRowOffWindow = activeCell !== null && (activeCell.row < start || activeCell.row >= end) && activeCell.row < rowCount;
    if (activeRowOffWindow) indices.push(activeCell.row);
    const detailRowOffWindow = focusedDetailRow !== -1 && (focusedDetailRow < start || focusedDetailRow >= end) && focusedDetailRow !== activeCell?.row && focusedDetailRow < rowCount;
    if (detailRowOffWindow) indices.push(focusedDetailRow);

    // Dev-only invariant: the rendered set must be exactly computeWindow's [start,end) plus the
    // off-window active row and focused detail row, never more/fewer — catches a regression that
    // silently drops or duplicates rows.
    if (process.env.NODE_ENV !== "production") {
      const expected = end - start + (activeRowOffWindow ? 1 : 0) + (detailRowOffWindow ? 1 : 0);
      warnRowCountMismatch(storeApi, indices.length, expected, start, end, activeRowOffWindow);
    }
    return indices;
  }, [start, end, activeCell, rowCount, focusedDetailRow, storeApi]);

  // Rows are memoized by getRowId, not viewRowIndex, so sort/filter/insert/delete reuses the right DOM row.
  const rowIds = useDataGridRowIds(viewRowIndices);
  useLayoutEffect(() => {
    renderedRowsRef.current = { viewRowIndices, rowIds, columns: renderedColumns.map((rendered) => rendered.column) };
  });

  // Keyed by getRowId (the row's own React key), so a row kept across a shift is found by
  // identity, not array position. Separate module: the render-time callback lookup reads Maps —
  // a ref read in render bails the React Compiler (see row-element-registry.ts).
  const rowRegistry = useMemo(() => createRowElementRegistry(), []);

  // Rows place at gridRowStart = viewRowIndex - gridOrigin + 1. The origin trails the window and
  // only rebases once the window drifts out of its band, so a small window shift leaves surviving
  // rows untouched (an inline-style write restyles the whole row). The canvas translate absorbs the offset.
  const [originBase, setOriginBase] = useState(0);
  const rebaseOrigin = start < originBase || start - originBase > 2 * GRID_ORIGIN_MARGIN_ROWS;
  const rebasedOrigin = Math.max(0, start - GRID_ORIGIN_MARGIN_ROWS);
  if (rebaseOrigin) setOriginBase(rebasedOrigin);
  const trailingOrigin = rebaseOrigin ? rebasedOrigin : originBase;

  // An active or focused detail row just above the origin extends the origin down to it; the canvas translate absorbs that.
  const parkedRow = Math.min(activeCell?.row ?? Infinity, focusedDetailRow === -1 ? Infinity : focusedDetailRow);
  const gridOrigin = parkedRow !== Infinity ? Math.max(Math.min(trailingOrigin, parkedRow), trailingOrigin - GRID_ORIGIN_MARGIN_ROWS) : trailingOrigin;
  const effectiveWindowTop = variableGeometry ? variableGeometry.offsetOf(gridOrigin) : windowTop - (start - gridOrigin) * rowHeight;
  // A parked active row borrows the off-screen track of its clamped line.
  const rowTracks = useMemo(() => (variableGeometry ? rowTrackTemplate(variableGeometry, gridOrigin) : undefined), [variableGeometry, gridOrigin]);
  // Firefox clamps grid lines to 10,000, so a far off-window active row parks at an off-screen line
  // at least a margin away from the window instead of its true one.
  const lastGridLine = end - gridOrigin + GRID_ORIGIN_MARGIN_ROWS;
  const gridLine = (viewRowIndex: number) => Math.min(Math.max(viewRowIndex - gridOrigin + 1, 1), lastGridLine);
  rowRegistry.setLineBounds(gridOrigin, lastGridLine);

  // Drag-to-reorder rows: one shared instance for the whole body (one indicator, one gesture),
  // mirroring how DataGridHeader owns useColumnReorder for its headers.
  const actions = useDataGridActions();
  const internalActions = useDataGridInternalActions();
  const instanceId = useDataGridInstanceId();
  // the gesture lives on the marker's reorder family only — plain number/checkbox/both markers
  // stay pure row-select surfaces (see RowMarkersMode), so a selection drag never reorders.
  const rowReorderArmed = isReorderMarkerMode(rowMarkers);
  /** Resolves the data row (and its above/below half) under a client point, for the reorder drag's live drop target. */
  const hitTestRow = useCallback((clientX: number, clientY: number) => {
    const target = document.elementFromPoint(clientX, clientY);
    // An open detail row renders right after its data row and drops below it, like range and fill drags.
    const detail = target?.closest(gridAttrSelector("detail", instanceId));
    const el = (detail ? detail.previousElementSibling : target)?.closest<HTMLElement>(`[role="row"]${gridAttrSelector("rowIndex")}`);
    if (!el) return null;
    const row = Number(el.dataset["gridRowIndex"]);
    if (!Number.isFinite(row)) return null;
    if (detail) return { row, position: "after" as const };
    const rect = el.getBoundingClientRect();
    const position: "before" | "after" = clientY < rect.top + rect.height / 2 ? "before" : "after";
    return { row, position };
  }, [instanceId]);

  const onRowReorder = useCallback(
    (dragged: CompactSelectionLike, over: number, position: "before" | "after") => {
      const rows = dragged.toArray();
      actions.reorderRows(rows, predictBlockTarget(rows, over, position));
    },
    [actions],
  );

  const getDragRows = useCallback(
    (pressedRow: number) => {
      const checked = storeApi.getState().selection.rows;
      return checked.hasIndex(pressedRow) ? checked : CompactSelection.fromSingleSelection(pressedRow);
    },
    [storeApi],
  );

  const rowReorder = useRowReorder({
    enabled: rowReorderArmed,
    hitTestRow,
    onReorder: onRowReorder,
    getDragRows,
    getScrollElement: () => scrollRef.current,
    viewVersion: () => storeApi.getState().viewIndex,
  });

  // The single row-reorder drop-indicator line, grid-placed on the boundary row's track in the
  // canvas (same coordinate math as the rows' own imperative gridRowStart writes).
  const rowDropIndicator = useMemo<CSSProperties | null>(() => {
    const drag = rowReorder.dragState;
    if (!drag || drag.overRow === null) return null;
    const boundary = drag.position === "before" ? drag.overRow : drag.overRow + 1;
    return {
      gridRowStart: boundary - gridOrigin + 1,
      gridColumn: "1 / -1",
      position: "relative",
      alignSelf: "start",
      height: 2,
      zIndex: GRID_LAYER.overlay,
      pointerEvents: "none",
      backgroundColor: "var(--color-primary)",
    };
  }, [rowReorder.dragState, gridOrigin]);

  const ariaRowIndexOffset = pinnedTopCount + headerRowCount - 1;
  // Writes gridRowStart, and for variable rows the data part and aria-rowindex, straight into each row's DOM node.
  // The body re-renders every window tick anyway, so the writes cost nothing extra, and DataGridRow stays memoized
  // without windowStart in its props; a detail toggle re-renders no row below it.
  const placedVariableRef = useRef(false);
  useLayoutEffect(() => {
    // One more pass after the rows turn uniform clears what the variable passes wrote.
    const placeParts = variableGeometry !== null || placedVariableRef.current;
    placedVariableRef.current = variableGeometry !== null;
    for (let i = 0; i < viewRowIndices.length; i++) {
      // i < viewRowIndices.length by loop condition
      const viewRowIndex = viewRowIndices[i]!;
      const key = rowIds[i] ?? viewRowIndex;
      const el = rowRegistry.elements.get(key);
      if (!el) continue;
      const value = String(gridLine(viewRowIndex));
      if (el.style.gridRowStart !== value) el.style.gridRowStart = value;
      if (placeParts) placeDataPart(el, variableGeometry, viewRowIndex, ariaRowIndexOffset);
    }
  });

  // Drop flash keys whose rows left the rendered window — a remounted cell would otherwise replay
  // its one-shot pulse on scroll-back while the key is still live (the pulse is viewport-scoped by design).
  useEffect(() => {
    if (!measured) return;
    internalActions._pruneFlashingCells(viewRowIndices);
  }, [measured, viewRowIndices, internalActions]);

  const canvasBaseOffset = effectiveWindowTop + effectiveHeaderHeight;

  const canvasStyle: CSSProperties = {
    position: "absolute",
    insetBlockStart: 0,
    insetInlineStart: 0,
    display: "grid",
    gridTemplateColumns: template,
    ...(rowTracks !== undefined && { gridTemplateRows: rowTracks }),
    gridAutoRows: `${rowHeight}px`,
    // Horizontal only: the vertical offset is the imperative `translate`,
    // because a per-tick change of an inherited custom property restyles every cell.
    translate: `0 ${canvasBaseOffset}px`,
    // --grid-dir signs the X term: transforms are physical while RTL tracks mirror.
    transform: "translate3d(calc(var(--grid-dir, -1) * var(--grid-scroll-left, 0px)), 0, 0)",
  };

  return (
    <>
      <div style={canvasStyle} className={className} data-grid-rows-canvas="" data-grid-window-start={start} data-grid-window-end={end}>
        <CanvasOffsetAnchor scrollElement={scrollElement} baseOffset={canvasBaseOffset} />
        {viewRowIndices.map((viewRowIndex, i) => {
          const key = rowIds[i] ?? viewRowIndex;
          const rowId = rowIds[i];
          const state = shapeKey === null ? null : storeApi.getState();
          if (state !== null && rowId !== undefined && groupIndexAt(state.viewIndex, viewRowIndex) !== undefined) {
            return (
              <DataGridGroupRow
                key={key}
                viewRowIndex={viewRowIndex}
                renderedColumns={renderedColumns}
                layout={layout}
                rowMarkers={rowMarkers}
                rowRef={rowRegistry.getCallback(key)}
                getGridLine={rowRegistry.gridLine}
                ariaRowIndexOffset={ariaRowIndexOffset}
                renderGroupLabel={renderGroupLabel}
              />
            );
          }
          const position = state === null ? null : viewPositionAt(state, viewRowIndex);
          const tree = state !== null && state.groupLayout === null;
          const Row = renderDetail ? (tree ? DataGridDetailToggleTreeRow : DataGridDetailToggleRow) : tree ? DataGridTreeRow : DataGridRow;
          const detailHeight = renderDetail && rowId !== undefined ? (variableGeometry?.detailOf(viewRowIndex) ?? 0) : 0;
          return (
            <Fragment key={key}>
            <Row
              viewRowIndex={viewRowIndex}
              rowId={rowId}
              renderedColumns={renderedColumns}
              layout={layout}
              readOnly={readOnly}
              rowMarkers={rowMarkers}
              onMarkerPointerDown={interaction.onMarkerPointerDown}
              onMarkerCheckboxPointerDown={interaction.onMarkerCheckboxPointerDown}
              onMarkerReorderPointerDown={rowReorder.onMarkerDragPointerDown}
              renderMarker={renderMarker}
              cellErrorScope={cellErrorScope}
              isRowReorderDragging={rowReorder.dragState?.rows.hasIndex(viewRowIndex) ?? false}
              rowRef={rowRegistry.getCallback(key)}
              getGridLine={rowRegistry.gridLine}
              ariaRowIndexOffset={ariaRowIndexOffset}
              getRowClassName={getRowClassName}
              getCellClassName={getCellClassName}
              classNameRevision={classNameRevision}
              groupLevel={position?.level}
              groupPosInSet={position?.posInSet}
              groupSetSize={position?.setSize}
            />
            {detailHeight > 0 && DetailRow && rowId !== undefined && variableGeometry && renderDetail && (
              <DetailRow
                viewRowIndex={viewRowIndex}
                rowId={rowId}
                gridLine={gridLine(viewRowIndex)}
                height={detailHeight}
                belowDataHeight={viewRowIndex - gridOrigin + 1 > lastGridLine ? variableGeometry.heightOf(viewRowIndex) - detailHeight : undefined}
                level={position?.level === undefined ? undefined : position.level + 1}
                ariaRowIndex={variableGeometry.ariaIndexOf(viewRowIndex) + 2 + ariaRowIndexOffset}
                colSpan={layout.pins.length}
                renderDetail={renderDetail}
                onFocusWithin={onDetailFocusWithin}
              />
            )}
            </Fragment>
          );
        })}
        <DataGridOverlays
          windowStart={gridOrigin}
          rowCount={viewRowIndices.length}
          // contiguous rendered span for clamping; an appended off-window active row lies outside it
          clampRowStart={start}
          clampRowEnd={end}
          // total visible columns (real index space), not the rendered window size — bands and
          // pin-zone segmentation must span the FULL grid width
          colCount={layout.pins.length}
          colOffset={layout.markerWidth > 0 ? 2 : 1}
          pinTrack={{
            pins: layout.pins,
            trackLefts: layout.trackLefts,
            trackRights: layout.trackRights,
            renderedUnpinnedRange: unpinnedWindowRange(renderedColumns, layout.pins),
          }}
        />
        {rowDropIndicator && <div data-grid-drop-indicator="" aria-hidden="true" style={rowDropIndicator} />}
      </div>
      <LiveRegion />
      {renderDetail && DetailShadowMask && <DetailShadowMask scrollElement={scrollElement} viewportRef={viewportRef} geometry={variableGeometry} dataRowTop={effectiveHeaderHeight} />}
    </>
  );
}
