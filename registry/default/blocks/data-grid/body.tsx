"use client";

import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { CellBoundaryGate } from "./rows/render-boundary";
import { AUTO_HEIGHT_ATTR } from "./rows/auto-row-height";
import { getInternalActions } from "./store/internal-actions";
import {
  useDataGridActions,
  useDataGridInternalActions,
  useDataGridActiveCell,
  useDataGridReadOnly,
  useDataGridRowCount,
  useDataGridRowIds,
  useDataGridRowMarkers,
  useDataGridSelector,
  useDataGridRawStore,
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
import { useRowReorder } from "./rows/use-row-reorder";
import { lastDataRowInView } from "./interaction/drag-session";
import { predictBlockTarget } from "./rows/plan-row-moves";
import { CompactSelection } from "./selection";
import type { CompactSelectionLike } from "./types";
import { isReorderMarkerMode } from "./rows/marker-width";
import { FLASH_KEYFRAMES } from "./cell";
import { DataGridSpareRow, useSpareRowMode } from "./rows/spare-row";
import { DataGridBlankColumns } from "./rows/blank-columns";
import { DataGridBlankRows } from "./rows/blank-rows";
import { blankColumnCount } from "./store/blank-columns";
import { blankRowCount, layoutGeometryOf } from "./store/spare-row-view";
import { COLUMN_BORDER, NO_LAST_END_LINE_IN_ROWS } from "./columns/column-border";
import { cn } from "@/lib/utils";
import { createRowElementRegistry } from "./row-element-registry";
import { GRID_LAYER } from "./layers";
import { gridAttrSelector } from "./data-attributes";
import { DropLine, type DropEdge } from "./drop-line";
import { emitFromListener } from "./store/data-write-core";
import { handleMoveBlock } from "./store/row-moves";
import { LiveRegion } from "./live-region";
import { at } from "./lib/typed";
import type { DataGridStoreState } from "./store/types";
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

const NO_ROWS: ReadonlyMap<string, number> = /* @__PURE__ */ new Map();
const warnedRowCountMismatch = /* @__PURE__ */ new WeakSet<object>();

/** Dev-only: warn once per grid when the rendered row set is not exactly the virtualized range plus the off-window active row. */
function warnRowCountMismatch(grid: object, counts: { indicesLength: number; expected: number; start: number; end: number; activeRowOffWindow: boolean }): void {
  const { indicesLength, expected, start, end, activeRowOffWindow } = counts;
  if (indicesLength === expected || warnedRowCountMismatch.has(grid)) return;
  warnedRowCountMismatch.add(grid);
  console.warn(
    `[data-grid] Internal check failed (a gridcn bug): rendered row count (${indicesLength}) does not match the expected window size (${expected}) — start=${start} end=${end} activeRowOffWindow=${activeRowOffWindow}.`,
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
    // a measured "auto" row stays at its content height when its detail closes
    el.style.alignSelf = height || el.hasAttribute(AUTO_HEIGHT_ATTR) ? "start" : "";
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

/** A data row under its own {@link CellBoundaryGate}; without a report scope a throw goes on to the app. */
const gated = (scope: object | undefined, row: ReactNode): ReactNode => (scope ? <CellBoundaryGate>{row}</CellBoundaryGate> : row);

type StoreApiOf = ReturnType<typeof useDataGridRawStore>;

/** Fires `onRenderedRowsChange` after the commit, only when the committed range moved; `measured` skips the fallback range useRowWindow replaces before paint. */
function useRenderedRowsChange(start: number, end: number, measured: boolean, storeApi: StoreApiOf): void {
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
}

/**
 * One autosize pass per mount, once the grid is measured and the view has rows (a lazy grid waits for its first page).
 * Columns with a saved width keep it; a one-shot store subscription avoids a re-render per view change.
 */
function useAutosizeOnMount(measured: boolean, storeApi: StoreApiOf): void {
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
}

/** The window's rows plus the active row and the focused detail row when they sit off-window, so focus survives scrolling them out of view. */
function windowRowIndices(storeApi: StoreApiOf, window: { start: number; end: number; rowCount: number; activeRow: number | undefined; focusedDetailRow: number }): number[] {
  const { start, end, rowCount, activeRow, focusedDetailRow } = window;
  const indices: number[] = [];
  for (let i = start; i < end; i++) indices.push(i);
  const activeRowOffWindow = activeRow !== undefined && (activeRow < start || activeRow >= end) && activeRow < rowCount;
  if (activeRowOffWindow) indices.push(activeRow);
  const detailRowOffWindow = focusedDetailRow !== -1 && (focusedDetailRow < start || focusedDetailRow >= end) && focusedDetailRow !== activeRow && focusedDetailRow < rowCount;
  if (detailRowOffWindow) indices.push(focusedDetailRow);
  // Dev-only invariant: the rendered set must be exactly computeWindow's [start,end) plus the
  // off-window active row and focused detail row, never more/fewer — catches a regression that
  // silently drops or duplicates rows.
  if (process.env.NODE_ENV !== "production") {
    const expected = end - start + (activeRowOffWindow ? 1 : 0) + (detailRowOffWindow ? 1 : 0);
    warnRowCountMismatch(storeApi, { indicesLength: indices.length, expected, start, end, activeRowOffWindow });
  }
  return indices;
}

/**
 * Rows place at gridRowStart = viewRowIndex - gridOrigin + 1. The origin trails the window and
 * only rebases once the window drifts out of its band, so a small window shift leaves surviving
 * rows untouched (an inline-style write restyles the whole row). The canvas translate absorbs the offset.
 */
function useGridOrigin(start: number, parkedRows: { activeRow: number | undefined; focusedDetailRow: number }): number {
  const [originBase, setOriginBase] = useState(0);
  const rebaseOrigin = start < originBase || start - originBase > 2 * GRID_ORIGIN_MARGIN_ROWS;
  const rebasedOrigin = Math.max(0, start - GRID_ORIGIN_MARGIN_ROWS);
  if (rebaseOrigin) setOriginBase(rebasedOrigin);
  const trailingOrigin = rebaseOrigin ? rebasedOrigin : originBase;
  // An active or focused detail row just above the origin extends the origin down to it; the canvas translate absorbs that.
  const parkedRow = Math.min(parkedRows.activeRow ?? Infinity, parkedRows.focusedDetailRow === -1 ? Infinity : parkedRows.focusedDetailRow);
  return parkedRow !== Infinity ? Math.max(Math.min(trailingOrigin, parkedRow), trailingOrigin - GRID_ORIGIN_MARGIN_ROWS) : trailingOrigin;
}

/** Resolves the data row (and its above/below half) under a client point, for the reorder drag's live drop target. */
function hitTestRowAt(instanceId: string, clientX: number, clientY: number): { row: number; position: "before" | "after"; atEnd: boolean } | null {
  const target = document.elementFromPoint(clientX, clientY);
  // An open detail row renders right after its data row and drops below it, like range and fill drags.
  const detail = target?.closest(gridAttrSelector("detail", instanceId));
  const el = (detail ? detail.previousElementSibling : target)?.closest<HTMLElement>(`[role="row"]${gridAttrSelector("rowIndex")}`);
  if (!el) return null;
  const row = Number(el.dataset["gridRowIndex"]);
  if (!Number.isFinite(row)) return null;
  const rect = el.getBoundingClientRect();
  const position = detail || clientY >= rect.top + rect.height / 2 ? "after" : "before";
  // "after" lands below the open detail of the row
  const below = el.nextElementSibling?.matches(gridAttrSelector("detail", instanceId)) ? el.nextElementSibling.getBoundingClientRect().bottom : rect.bottom;
  // no row below the boundary (the end of the rows, a pinned-bottom band) would hide a line drawn below it
  const past = position === "after" ? document.elementFromPoint(clientX, below + 2) : null;
  return { row, position, atEnd: position === "after" && !past?.closest(`[role="row"]${gridAttrSelector("rowIndex")}, ${gridAttrSelector("detail", instanceId)}`) };
}

/**
 * Drag-to-reorder rows: one shared instance for the whole body (one indicator, one gesture), mirroring how DataGridHeader owns
 * useColumnReorder for its headers. The drop indicator is grid-placed on the boundary row's track in the canvas.
 */
function useBodyRowReorder(scrollRef: { current: HTMLElement | null }, storeApi: StoreApiOf, rowMarkers: ReturnType<typeof useDataGridRowMarkers>, gridOrigin: number) {
  const actions = useDataGridActions();
  const instanceId = useDataGridInstanceId();
  const { headerHeight, pinnedTopHeight, pinnedBottomHeight } = useDataGridRootContext();
  // set at hit-test time, in the same batch as the drag state
  const [atEnd, setAtEnd] = useState(false);
  const hitTestRow = useCallback(
    (clientX: number, clientY: number) => {
      const hit = hitTestRowAt(instanceId, clientX, clientY);
      setAtEnd(hit?.atEnd ?? false);
      return hit;
    },
    [instanceId],
  );
  const onRowReorder = useCallback(
    (dragged: CompactSelectionLike, over: number, position: "before" | "after") => {
      const rows = dragged.toArray();
      actions.moveRowsAt(rows, predictBlockTarget(rows, over, position));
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
  const reorderMode = isReorderMarkerMode(rowMarkers);
  // one subscription for every row's drag handle; the reason string changes only with the view order or readOnly
  const moveBlock = useDataGridStore((s) => (reorderMode ? handleMoveBlock(s) : null));
  const rowReorder = useRowReorder({
    // the gesture lives on the marker's reorder family only, so a selection drag never reorders
    enabled: reorderMode && moveBlock === null,
    hitTestRow,
    atLastRow: (element) => lastDataRowInView(storeApi.getState(), element, { dataRowTop: headerHeight + pinnedTopHeight, pinnedBottomHeight }),
    onReorder: onRowReorder,
    getDragRows,
    getScrollElement: () => scrollRef.current,
    viewVersion: () => storeApi.getState().viewIndex,
  });
  // A zero-height anchor on the boundary row's track; the drop line starts on it.
  const rowDropIndicator = useMemo<{ edge: DropEdge; place: "inside" | "outside"; style: CSSProperties } | null>(() => {
    const drag = rowReorder.dragState;
    if (!drag || drag.overRow === null) return null;
    const boundary = drag.position === "before" ? drag.overRow : drag.overRow + 1;
    // the 2.1 bar starts at the boundary and runs down; at the end of the rows it stays above it
    return { edge: drag.position, place: drag.position === "before" || atEnd ? "inside" : "outside", style: { gridRowStart: boundary - gridOrigin + 1, gridColumn: "1 / -1", position: "relative", alignSelf: "start", height: 0, zIndex: GRID_LAYER.overlay, pointerEvents: "none" } };
  }, [rowReorder.dragState, gridOrigin, atEnd]);
  return { rowReorder, rowDropIndicator, moveBlock };
}

type RowPlacement = {
  rowRegistry: ReturnType<typeof createRowElementRegistry>;
  viewRowIndices: readonly number[];
  rowIds: readonly (string | undefined)[];
  gridLine: (viewRowIndex: number) => number;
  variableGeometry: RowGeometry | null;
  placeParts: boolean;
  ariaRowIndexOffset: number;
};

/** Writes gridRowStart, and for variable rows the data part and aria-rowindex, straight into each rendered row's DOM node. */
function placeRows({ rowRegistry, viewRowIndices, rowIds, gridLine, variableGeometry, placeParts, ariaRowIndexOffset }: RowPlacement): void {
  for (let i = 0; i < viewRowIndices.length; i++) {
    const viewRowIndex = at(viewRowIndices, i);
    const el = rowRegistry.elements.get(rowIds[i] ?? viewRowIndex);
    if (!el) continue;
    const value = String(gridLine(viewRowIndex));
    if (el.style.gridRowStart !== value) el.style.gridRowStart = value;
    if (placeParts) placeDataPart(el, variableGeometry, viewRowIndex, ariaRowIndexOffset);
  }
}

function canvasStyleOf(template: string, rowTracks: string | undefined, rowHeight: number, baseOffset: number): CSSProperties {
  return {
    position: "absolute",
    insetBlockStart: 0,
    insetInlineStart: 0,
    display: "grid",
    gridTemplateColumns: template,
    ...(rowTracks !== undefined && { gridTemplateRows: rowTracks }),
    gridAutoRows: `${rowHeight}px`,
    // Horizontal only: the vertical offset is the imperative `translate`,
    // because a per-tick change of an inherited custom property restyles every cell.
    translate: `0 ${baseOffset}px`,
    // --grid-dir signs the X term: transforms are physical while RTL tracks mirror.
    transform: "translate3d(calc(var(--grid-dir, -1) * var(--grid-scroll-left, 0px)), 0, 0)",
  };
}

type RootContext = ReturnType<typeof useDataGridRootContext>;
type DetailFeature = NonNullable<DataGridStoreState["detail"]>;

/** What every rendered body row reads: the window, the shared row props, and the detail feature. */
type BodyRowContext = Pick<RootContext, "renderedColumns" | "layout" | "interaction" | "getRowClassName" | "getCellClassName" | "classNameRevision" | "renderMarker" | "renderGroupLabel" | "cellErrorScope"> & {
  storeApi: StoreApiOf;
  shapeKey: unknown;
  rowIds: readonly (string | undefined)[];
  readOnly: boolean;
  rowMarkers: ReturnType<typeof useDataGridRowMarkers>;
  rowRegistry: ReturnType<typeof createRowElementRegistry>;
  ariaRowIndexOffset: number;
  rowReorder: ReturnType<typeof useBodyRowReorder>["rowReorder"];
  moveBlock: ReturnType<typeof useBodyRowReorder>["moveBlock"];
  autoMinHeight: number | undefined;
  renderDetail: DataGridStoreState["renderDetail"];
  DetailRow: DetailFeature["Row"] | undefined;
  variableGeometry: RowGeometry | null;
  kept: ReturnType<DetailFeature["keepDetails"]> | null;
  gridOrigin: number;
  lastGridLine: number;
  gridLine: (viewRowIndex: number) => number;
  onDetailFocusWithin: (rowId: string, focused: boolean) => void;
  /** The row whose bottom line the frame or a bottom band draws; -1 without one. */
  rowAtFrame: number;
};

type ViewPosition = ReturnType<typeof viewPositionAt>;

function detailRowOf(ctx: BodyRowContext, viewRowIndex: number, row: { rowId: string | undefined; position: ViewPosition | null; detailHeight: number; keptHidden: boolean }): ReactNode {
  const { DetailRow, renderDetail, variableGeometry, kept } = ctx;
  const { rowId, position, detailHeight, keptHidden } = row;
  if (!((detailHeight > 0 || keptHidden) && DetailRow && rowId !== undefined && renderDetail)) return false;
  return (
    <DetailRow
      viewRowIndex={viewRowIndex}
      rowId={rowId}
      gridLine={ctx.gridLine(viewRowIndex)}
      height={detailHeight}
      belowDataHeight={variableGeometry && viewRowIndex - ctx.gridOrigin + 1 > ctx.lastGridLine ? variableGeometry.heightOf(viewRowIndex) - detailHeight : undefined}
      level={position?.level === undefined ? undefined : position.level + 1}
      ariaRowIndex={(variableGeometry?.ariaIndexOf(viewRowIndex) ?? viewRowIndex + 1) + 2 + ctx.ariaRowIndexOffset}
      colSpan={ctx.layout.pins.length}
      renderDetail={renderDetail}
      onFocusWithin={ctx.onDetailFocusWithin}
      hidden={kept ? keptHidden : undefined}
      noBottomLine={viewRowIndex === ctx.rowAtFrame}
    />
  );
}

function dataRowOf(ctx: BodyRowContext, viewRowIndex: number, row: { key: string | number; rowId: string | undefined; state: DataGridStoreState | null }): ReactNode {
  const { renderDetail, variableGeometry, kept, rowRegistry } = ctx;
  const { key, rowId, state } = row;
  const position = state === null ? null : viewPositionAt(state, viewRowIndex);
  const tree = state !== null && state.groupLayout === null;
  const Row = renderDetail ? (tree ? DataGridDetailToggleTreeRow : DataGridDetailToggleRow) : tree ? DataGridTreeRow : DataGridRow;
  const detailHeight = renderDetail && rowId !== undefined ? (variableGeometry?.detailOf(viewRowIndex) ?? 0) : 0;
  const keptHidden = rowId !== undefined && kept?.hidden.has(rowId) === true;
  return (
    <Fragment key={key}>
    {kept?.parked.has(viewRowIndex) ? null : gated(ctx.cellErrorScope, <Row
      viewRowIndex={viewRowIndex}
      rowId={rowId}
      renderedColumns={ctx.renderedColumns}
      markerWidth={ctx.layout.markerWidth}
      readOnly={ctx.readOnly}
      rowMarkers={ctx.rowMarkers}
      onMarkerPointerDown={ctx.interaction.onMarkerPointerDown}
      onMarkerCheckboxPointerDown={ctx.interaction.onMarkerCheckboxPointerDown}
      onMarkerReorderPointerDown={ctx.rowReorder.onMarkerDragPointerDown}
      renderMarker={ctx.renderMarker}
      cellErrorScope={ctx.cellErrorScope}
      isRowReorderDragging={ctx.rowReorder.dragState?.rows.hasIndex(viewRowIndex) ?? false}
      moveBlock={ctx.moveBlock}
      rowRef={rowRegistry.getCallback(key)}
      getGridLine={rowRegistry.gridLine}
      ariaRowIndexOffset={ctx.ariaRowIndexOffset}
      getRowClassName={ctx.getRowClassName}
      getCellClassName={ctx.getCellClassName}
      classNameRevision={ctx.classNameRevision}
      groupLevel={position?.level}
      groupPosInSet={position?.posInSet}
      groupSetSize={position?.setSize}
      autoMinHeight={ctx.autoMinHeight}
      noBottomLine={viewRowIndex === ctx.rowAtFrame && detailHeight === 0}
    />)}
    {detailRowOf(ctx, viewRowIndex, { rowId, position, detailHeight, keptHidden })}
    </Fragment>
  );
}

/** The group row, or the data row with its detail row, at one rendered position; a plain function so the row tree stays as it was. */
function renderBodyRow(ctx: BodyRowContext, viewRowIndex: number, i: number): ReactNode {
  const { rowIds, rowRegistry } = ctx;
  const key = rowIds[i] ?? viewRowIndex;
  const rowId = rowIds[i];
  const state = ctx.shapeKey === null ? null : ctx.storeApi.getState();
  if (state === null || rowId === undefined || groupIndexAt(state.viewIndex, viewRowIndex) === undefined) return dataRowOf(ctx, viewRowIndex, { key, rowId, state });
  return (
    <DataGridGroupRow
      key={key}
      viewRowIndex={viewRowIndex}
      renderedColumns={ctx.renderedColumns}
      markerWidth={ctx.layout.markerWidth}
      rowMarkers={ctx.rowMarkers}
      rowRef={rowRegistry.getCallback(key)}
      getGridLine={rowRegistry.gridLine}
      ariaRowIndexOffset={ctx.ariaRowIndexOffset}
      renderGroupLabel={ctx.renderGroupLabel}
      noBottomLine={viewRowIndex === ctx.rowAtFrame}
    />
  );
}

/** Renders the rows of the row window (every row with virtualization off), plus the active row so focus survives scrolling it out of view. */
export function DataGridBody({ className }: DataGridBodyProps): ReactNode {
  const root = useDataGridRootContext();
  const { scrollRef, viewportRef, renderedColumns, rowHeight, headerHeight, headerRowCount, pinnedTopHeight, pinnedBottomHeight, pinnedTopCount, template, layout, renderedRowsRef, fillsBottom, virtualized = true } = root;
  const readOnly = useDataGridReadOnly();
  const storeApi = useDataGridRawStore();
  const rowMarkers = useDataGridRowMarkers();
  const rowCount = useDataGridRowCount();
  const activeCell = useDataGridActiveCell();
  // Changes with the hierarchy, not only with its presence: the compiled build reuses the rows while no render input changes.
  const shapeKey = useDataGridSelector((s) => (viewShapeOf(s) === null ? null : (s.groupLayout ?? s.viewIndex)));
  // A uniform geometry changes identity only with the row count or row height, which re-render the body anyway.
  const rowGeometry = useDataGridSelector((s) => s.rowGeometry);
  // Null while the rows are uniform (no getRowHeight, no open detail row in view).
  const variableGeometry = rowGeometry.uniform === null ? rowGeometry : null;
  // the body renders again with each geometry, which a new getRowHeight lays out
  const autoMinHeight = variableGeometry && getInternalActions(storeApi)._usesGetRowHeight() ? rowHeight : undefined;
  // Data row 0 starts below the header AND any pinned-top band; the pinned-bottom band shrinks the window's bottom edge the same way.
  const effectiveHeaderHeight = headerHeight + pinnedTopHeight;
  // The uniform geometry goes in too, so the scroll anchor holds when the rows turn variable or uniform.
  const blankCount = useDataGridStore(blankRowCount);
  const layoutGeometry = useDataGridStore(layoutGeometryOf);
  const hasBlankColumns = useDataGridStore((s) => blankColumnCount(s) > 0);
  const rowWindow = useRowWindow(scrollRef, { rowCount: rowCount + blankCount, rowHeight, dataRowTop: effectiveHeaderHeight, bottomInset: pinnedBottomHeight, rowGeometry: layoutGeometry, overscan: virtualized ? undefined : Infinity });
  const { measured, element: scrollElement } = rowWindow;
  // The window counts the blank rows after the data rows; the rows below are the data rows in it.
  const start = Math.min(rowWindow.start, rowCount);
  const end = Math.min(rowWindow.end, rowCount);
  const windowTop = start === rowWindow.start ? rowWindow.windowTop : rowCount * rowHeight;
  const inView = rowWindow.inView && { start: Math.min(rowWindow.inView.start, rowCount), end: Math.min(rowWindow.inView.end, rowCount) };
  const renderDetail = useDataGridSelector((s) => s.renderDetail);
  const { detail: detailFeature } = storeApi.getState();
  const DetailShadowMask = detailFeature?.ShadowMask;
  // A detail that holds focus renders off-window like the active row, by row id so a view rebuild keeps it.
  const [focusedDetailId, setFocusedDetailId] = useState<string | null>(null);
  const onDetailFocusWithin = useCallback((rowId: string, focused: boolean) => setFocusedDetailId((held) => (focused ? rowId : held === rowId ? null : held)), []);
  const focusedDetailRow = useDataGridStore((s) => {
    const viewRow = focusedDetailId === null ? undefined : selectRowIdToViewRow(s).get(focusedDetailId);
    return viewRow !== undefined && s.rowGeometry.detailOf(viewRow) > 0 ? viewRow : -1;
  });
  // with only blank rows in view, a server source still keeps the last row, so the end of the result stays known
  useRenderedRowsChange(Math.min(inView?.start ?? start, Math.max(0, rowCount - 1)), inView?.end ?? end, measured, storeApi);
  useAutosizeOnMount(measured, storeApi);
  // Rows keyed by getRowId: a window shift mounts only the entered rows and unmounts only the left ones, so the body never blanks.
  const baseRowIndices = useMemo(() => windowRowIndices(storeApi, { start, end, rowCount, activeRow: activeCell?.row, focusedDetailRow }), [start, end, activeCell, rowCount, focusedDetailRow, storeApi]);
  // Rows are memoized by getRowId, not viewRowIndex, so sort/filter/insert/delete reuses the right DOM row.
  const baseRowIds = useDataGridRowIds(baseRowIndices);
  const rowOfId = useDataGridStore((s) => (s.keepDetailsMounted ? selectRowIdToViewRow(s) : NO_ROWS));
  const kept = detailFeature?.keepDetails(storeApi, baseRowIndices, baseRowIds, variableGeometry, rowOfId) ?? null;
  const viewRowIndices = kept?.indices ?? baseRowIndices;
  const rowIds = kept?.ids ?? baseRowIds;
  useLayoutEffect(() => {
    renderedRowsRef.current = { viewRowIndices, rowIds, columns: renderedColumns.map((rendered) => rendered.column) };
  });
  // Keyed by getRowId, so a row kept across a shift is found by identity. Separate module: the render-time callback lookup reads Maps —
  // a ref read in render bails the React Compiler.
  const rowRegistry = useMemo(() => createRowElementRegistry(), []);
  const gridOrigin = useGridOrigin(start, { activeRow: activeCell?.row, focusedDetailRow });
  const effectiveWindowTop = variableGeometry ? variableGeometry.offsetOf(gridOrigin) : windowTop - (start - gridOrigin) * rowHeight;
  // A parked active row borrows the off-screen track of its clamped line.
  const rowTracks = useMemo(() => (variableGeometry ? rowTrackTemplate(variableGeometry, gridOrigin, virtualized ? undefined : rowCount) : undefined), [variableGeometry, gridOrigin, virtualized, rowCount]);
  // Firefox clamps grid lines to 10,000, so a far off-window active row parks at an off-screen line at least a margin away from the window.
  const lastGridLine = end - gridOrigin + GRID_ORIGIN_MARGIN_ROWS;
  const gridLine = (viewRowIndex: number) => Math.min(Math.max(viewRowIndex - gridOrigin + 1, 1), lastGridLine);
  rowRegistry.setLineBounds(gridOrigin, lastGridLine);
  const internalActions = useDataGridInternalActions();
  const { rowReorder, rowDropIndicator, moveBlock } = useBodyRowReorder(scrollRef, storeApi, rowMarkers, gridOrigin);
  const ariaRowIndexOffset = pinnedTopCount + headerRowCount - 1;
  // The body re-renders every window tick anyway, so the writes cost nothing extra, and DataGridRow stays memoized
  // without windowStart in its props; a detail toggle re-renders no row below it.
  const placedVariableRef = useRef(false);
  useLayoutEffect(() => {
    // One more pass after the rows turn uniform clears what the variable passes wrote.
    const placeParts = variableGeometry !== null || placedVariableRef.current;
    placedVariableRef.current = variableGeometry !== null;
    placeRows({ rowRegistry, viewRowIndices, rowIds, gridLine, variableGeometry, placeParts, ariaRowIndexOffset });
  });
  // Drop flash keys whose rows left the rendered window — a remounted cell would otherwise replay its one-shot pulse on scroll-back.
  useEffect(() => {
    if (!measured) return;
    internalActions._pruneFlashingCells(viewRowIndices);
  }, [measured, viewRowIndices, internalActions]);
  const canvasBaseOffset = effectiveWindowTop + effectiveHeaderHeight;
  const spareMode = useSpareRowMode();
  const hasEndTrack = (layout.trackRights.at(-1) ?? 0) < layout.totalWidth;
  const rowsBottom = effectiveHeaderHeight + (variableGeometry ? variableGeometry.total : rowCount * rowHeight);
  const spareRow = (placement: NonNullable<typeof spareMode>, top: string) => <DataGridSpareRow placement={placement} top={top} renderedColumns={renderedColumns} layout={layout} template={template} rowHeight={rowHeight} ariaRowIndex={rowGeometry.ariaIndexOf(rowCount) + 1 + ariaRowIndexOffset} />;
  const { interaction, getRowClassName, getCellClassName, classNameRevision, renderMarker, renderGroupLabel, cellErrorScope } = root;
  const rowAtFrame = fillsBottom && blankCount === 0 && spareMode !== "inline" ? rowCount - 1 : -1;
  const rowContext: BodyRowContext = { rowAtFrame, renderedColumns, layout, interaction, getRowClassName, getCellClassName, classNameRevision, renderMarker, renderGroupLabel, cellErrorScope, storeApi, shapeKey, rowIds, readOnly, rowMarkers, rowRegistry, ariaRowIndexOffset, rowReorder, moveBlock, autoMinHeight, renderDetail, DetailRow: detailFeature?.Row, variableGeometry, kept, gridOrigin, lastGridLine, gridLine, onDetailFocusWithin };
  return (
    <>
      <div style={canvasStyleOf(template, rowTracks, rowHeight, canvasBaseOffset)} className={cn(layout.fillsEnd && !hasEndTrack && NO_LAST_END_LINE_IN_ROWS, className)} data-grid-rows-canvas="" data-grid-window-start={start} data-grid-window-end={end}>
        <CanvasOffsetAnchor scrollElement={scrollElement} baseOffset={canvasBaseOffset} />
        {viewRowIndices.map((viewRowIndex, i) => renderBodyRow(rowContext, viewRowIndex, i))}
        <DataGridOverlays
          windowStart={gridOrigin}
          rowCount={viewRowIndices.length}
          // contiguous rendered span for clamping; an appended off-window active row lies outside it
          clampRowStart={start}
          clampRowEnd={end}
          pluginRowEnd={blankCount > 0 ? rowWindow.end : undefined}
          // total visible columns (real index space), not the rendered window size — bands and
          // pin-zone segmentation must span the FULL grid width
          colCount={layout.pins.length}
          colOffset={layout.markerWidth > 0 ? 2 : 1}
          pinTrack={{ pins: layout.pins, trackLefts: layout.trackLefts, trackRights: layout.trackRights, renderedUnpinnedRange: unpinnedWindowRange(renderedColumns, layout.pins) }}
        />
        {rowDropIndicator && (
          <div style={rowDropIndicator.style}>
            <DropLine edge={rowDropIndicator.edge} place={rowDropIndicator.place} />
          </div>
        )}
        {/* the end edge of the `renderHeaderEnd` track down the rendered rows; the track holds no cells */}
        {end > start && hasEndTrack && !layout.fillsEnd && <div aria-hidden="true" data-grid-end-track-line="" className={COLUMN_BORDER} style={{ gridColumn: "-2 / -1", gridRow: `${start - gridOrigin + 1} / ${end - gridOrigin + 1}` }} />}
        {/* an absolute overlay finds no grid line below the data rows unless an item in the flow makes the tracks */}
        {rowWindow.end > rowCount && <div aria-hidden="true" style={{ gridColumnStart: 1, gridRowStart: rowWindow.end - gridOrigin }} />}
        {blankCount > 0 && <DataGridBlankRows firstRow={rowCount} start={Math.max(rowWindow.start, rowCount)} end={rowWindow.end} count={blankCount} rowHeight={layoutGeometry.heightOf(rowCount)} top={rowsBottom - canvasBaseOffset} ariaRowIndex={rowGeometry.ariaIndexOf(rowCount) + 1 + ariaRowIndexOffset} />}
        {hasBlankColumns && <DataGridBlankColumns start={rowWindow.start} end={rowWindow.end} geometry={layoutGeometry} top={effectiveHeaderHeight - canvasBaseOffset} ariaRowIndexOf={(row) => rowGeometry.ariaIndexOf(row) + 1 + ariaRowIndexOffset} />}
        {spareMode === "inline" && blankCount === 0 && spareRow("inline", `${rowsBottom - canvasBaseOffset}px`)}
      </div>
      {/* after the last row while the rows are short, else stuck above the pinned-bottom band */}
      {spareMode === "sticky" && spareRow("sticky", `min(${rowsBottom}px, calc(100% - ${pinnedBottomHeight}px))`)}
      <LiveRegion />
      {renderDetail && DetailShadowMask && <DetailShadowMask scrollElement={scrollElement} viewportRef={viewportRef} geometry={variableGeometry} dataRowTop={effectiveHeaderHeight} />}
    </>
  );
}
