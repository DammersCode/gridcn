"use client";

import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject } from "react";
import { DirectionProvider } from "@base-ui/react/direction-provider";
import { computeHeaderRows } from "./columns/column-groups";
import { CircleAlert } from "lucide-react";
import { cn } from "@/lib/utils";
import type { GetCellClassName, GetRowClassName } from "./types";
import type { DataGridRootProps, EmptyStateReason } from "./root-props";
import {
  useDataGridActions,
  useDataGridCellTypes,
  useDataGridInternalActions,
  useDataGridHasActiveCell,
  useDataGridInstanceId,
  useDataGridKeymap,
  useDataGridLabels,
  useDataGridPluginBands,
  useDataGridPluginMounts,
  useDataGridReadOnly,
  useDataGridRowCount,
  useDataGridSelectionConfig,
  useDataGridStore,
  useDataGridRawStore,
  useDataGridVisibleColumns,
} from "./store";
import { viewShapeOf } from "./store/view-shape";
import { isColumnSelectable } from "./store/group-positions";
import { useDataPropPending } from "./store/provider";
import { getElementStore, useElementDimensions, useViewportElement } from "./virtualization/use-scroll-snapshot";
import { BROWSER_HEIGHT_CAP_PX, exceedsBrowserCap } from "./virtualization/row-geometry";
import { directionSign, readResolvedDirection, type GridDirection } from "./virtualization/direction";
import { useColumnWindow } from "./virtualization/use-column-window";
import { useRowHover } from "./virtualization/use-row-hover";
import { useGridInteraction, type InteractionLayout } from "./interaction/use-grid-interaction";
import { useGridClipboard } from "./clipboard/use-grid-clipboard";
import { useColumnLayout, DataGridCellContext, DataGridRootContext, type MarkerCellRenderer } from "./layout-context";
import { useContentHeight } from "./virtualization/use-content-height";
import { resolveHeaderHeight, resolveRowHeight } from "./rows/density";
import { useScrolledEdges } from "./virtualization/use-scrolled-edges";
import { tuckUnderBand, usePinShadowEdges } from "./virtualization/use-pin-shadow-edges";
import { COLUMN_BORDER } from "./columns/column-border";
import { GRID_LAYER } from "./layers";
import { useLoadAnnouncement } from "./use-load-announcement";
import { DataGridLoadingSkeleton, DataGridLoadingBar, DataGridLoadingProgress } from "./rows/loading-skeleton";
import { Button } from "@/components/ui/button";
import { useDensityWarning, useHeightLimitWarning, useRowHeightWarning, useSecondRootWarning, useToggleColumnWarning, useUnnamedGridWarning, useUnvirtualizedWarning } from "./root-dev-warnings";
import { useClassNameRevision, type RenderedRows } from "./rows/use-class-name-revision";
import { useLatestRenderer } from "./rows/use-latest-renderer";
import { GRID_ATTR } from "./data-attributes";
import { refocusPressedCell } from "./interaction/event-ownership";
import { isForeignEvent, isPortaledEvent } from "./interaction/portaled-events";
import { ErrorBar } from "./error-bar";
import { DataGridPivotNote, useHeaderGroupModel, usePivotNoteId } from "./pivot-note";
import { at, fieldOf } from "./lib/typed";
import { hasHeaderButton } from "./header-cell";
import type { ResolvedPlugins } from "./store/types";
import { useScrollToCellRegistration, useStoreRegistrations } from "./use-root-registrations";
import { hasActiveFilters } from "./sort-filter/filter-tree";
import { useSpareRowMode } from "./rows/spare-row";
import { BlankColumnLines } from "./rows/blank-columns";
import { BLANK_COLUMN_WIDTH, blankColumnCount } from "./store/blank-columns";
import { layoutGeometryOf, spareRowCount as countSpareRows } from "./store/spare-row-view";

const HEADER_END_WIDTH = 36;
// The item's cssVars theme this token on CLI install; the fallback covers a manual copy without them.
const PIN_SHADOW = "var(--grid-pin-shadow, oklch(0 0 0 / 10%))";
// An open edge fades into the background unless `--grid-scroll-shadow` sets a shadow color.
const OPEN_EDGE_COLOR = "var(--grid-scroll-shadow, var(--grid-scroll-fade-color, var(--color-background)))";
const SHADOW_SIZE = "var(--grid-shadow-size, 8px)";
const SCROLL_FADE_SIZE = "var(--grid-scroll-fade-size, min(12%, 2.5rem))";
// Blank cells go on past the edge, and a fade would break their lines; a shadow color of the app stays.
const SHEET_EDGE_COLOR = "var(--grid-scroll-shadow, transparent)";
const edgeColor = (pinned: boolean, blank: boolean) => (pinned ? PIN_SHADOW : blank ? SHEET_EDGE_COLOR : OPEN_EDGE_COLOR);
const edgeSize = (pinned: boolean) => (pinned ? SHADOW_SIZE : SCROLL_FADE_SIZE);
const shadowVar = (color: string) => ({ "--grid-shadow-color": color }) as CSSProperties; // CSS custom properties are not in CSSProperties

function suppressNativeTouchContextMenu(event: ReactMouseEvent<HTMLElement>) {
  // portaled popups (comments, find and replace), nested grids, and the detail keep their native menu and their own handlers
  if (fieldOf(event.nativeEvent, "pointerType") !== "touch" || isPortaledEvent(event) || isForeignEvent(event)) return;
  event.preventDefault();
  event.stopPropagation();
}

/** The pinned-left and pinned-right band widths for pointer hit-testing; the marker column is always part of the left band. */
function pinnedBandWidths(markerWidth: number, widths: readonly number[], pins: readonly (string | null | undefined)[]): { pinnedLeftWidth: number; pinnedRightWidth: number } {
  let pinnedLeftWidth = markerWidth;
  let pinnedRightWidth = 0;
  for (let i = 0; i < widths.length; i++) {
    if (pins[i] === "start") pinnedLeftWidth += at(widths, i);
    if (pins[i] === "end") pinnedRightWidth += at(widths, i);
  }
  return { pinnedLeftWidth, pinnedRightWidth };
}

type BoxDimensions = { clientWidth: number; clientHeight: number };

function scrollBoxStyles(input: { unbounded: boolean; unmeasured: boolean; contentHeight: number; totalWidth: number; dimensions: BoxDimensions }) {
  const { unbounded, unmeasured, contentHeight, totalWidth, dimensions } = input;
  const rootStyle: CSSProperties = {
    ...(unbounded && { maxHeight: "var(--grid-fallback-height, 100dvh)" }),
    contain: "content",
    // Explicit, not incidental: paint containment also creates a stacking context, but the grid
    // relies on isolation, so no GRID_LAYER value competes with the page's (shadcn dialogs sit at z-50).
    isolation: "isolate",
  };
  const contentStyle: CSSProperties = {
    position: "relative",
    display: "flow-root", // keeps the track's top margin inside this box
    height: contentHeight,
    ...(unmeasured ? { width: "100%", containerType: "inline-size", containIntrinsicInlineSize: `${totalWidth}px` } : { width: totalWidth, minWidth: dimensions.clientWidth }),
    minHeight: dimensions.clientHeight, overflowAnchor: "none",
  };
  // In flow, never absolute or clipped: Firefox skips painting a sticky viewport in such a box. The margin stops at the last scroll position, so shrunken content cannot extend the range.
  const trackTop = "min(var(--grid-track-top, 0px), var(--grid-track-limit))";
  const stickyTrackStyle: CSSProperties & Record<string, string> = { position: "relative", "--grid-track-top": "0px", marginTop: trackTop, height: `calc(100% - ${trackTop})`, "--grid-track-limit": `${Math.max(0, contentHeight - dimensions.clientHeight)}px`, ...(unmeasured && { minWidth: `${totalWidth}px` }) };
  return { rootStyle, contentStyle, stickyTrackStyle };
}

function viewportStyleOf(input: { dimensions: BoxDimensions; unmeasured: boolean; rowHeight: number; layout: ReturnType<typeof useColumnLayout>; direction: GridDirection; columnCount: number }): CSSProperties & Record<string, string | number> {
  const { dimensions, unmeasured, rowHeight, layout, direction, columnCount } = input;
  const viewportStyle: CSSProperties & Record<string, string | number> = {
    position: "sticky",
    insetBlockStart: 0,
    insetInlineStart: 0,
    display: "block",
    width: dimensions.clientWidth || "100%",
    height: dimensions.clientHeight || "100%",
    overflow: "hidden",
    "--grid-track-top": "initial", "--grid-track-limit": "initial", // stops the track variables restyling the cells
    "--grid-row-height": `${rowHeight}px`,
    "--grid-viewport-width": unmeasured ? "100cqi" : `${dimensions.clientWidth}px`,
    "--grid-content-width": layout.unmeasuredCss?.contentWidth ?? `${layout.totalWidth}px`,
    // Sign of the horizontal scroll transform: grid tracks and inset-inline-* mirror under dir=rtl but `transform` stays physical,
    // so the transforms multiply the scroll offset by this and the per-tick scroll write is identical in both directions.
    "--grid-dir": directionSign(direction),
  };
  const lastRight = layout.trackRights.at(-1) ?? 0;
  const columnsEnd = layout.unmeasuredCss?.trackRights.at(-1) ?? `${lastRight}px`;
  // how far the end pins move back, so they stop at the last column, before the `renderHeaderEnd` track
  const pastColumns = lastRight < layout.totalWidth ? ` + max(0px, var(--grid-scroll-left, 0px) + min(var(--grid-viewport-width), var(--grid-content-width)) - ${columnsEnd})` : null;
  for (let i = 0; i < columnCount; i++) {
    // Recomputed meaning: static parts only — the live scroll term is added in
    // the cell's own inset calc(), not baked in here, so one scroll-var write moves every pinned cell.
    viewportStyle[`--grid-pin-left-${i}`] = layout.unmeasuredCss?.pinLefts[i] ?? `${layout.leftOffsets[i]}px`;
    const pinRight = layout.unmeasuredCss?.pinRights[i] ?? `${layout.rightOffsets[i]}px`;
    viewportStyle[`--grid-pin-right-${i}`] = pastColumns === null ? pinRight : `calc(${pinRight}${pastColumns})`;
    viewportStyle[`--grid-track-left-${i}`] = layout.unmeasuredCss?.trackLefts[i] ?? `${layout.trackLefts[i]}px`;
    viewportStyle[`--grid-track-right-${i}`] = layout.unmeasuredCss?.trackRights[i] ?? `${layout.trackRights[i]}px`;
  }
  return viewportStyle;
}

type BandSegment = ResolvedPlugins["bands"]["top"][number];
type BandRenderInput = Parameters<BandSegment["render"]>[0];

type BandBackdropProps = { position: BandRenderInput["position"]; rowCount: number; blankColumns: number } & Pick<BandRenderInput, "layout" | "rowHeight" | "headerHeight">;

/** The parts of a pinned band without cells, over the row markers and the blank columns: opaque, so the rows below do not show through. */
function BandBackdrop({ position, rowCount, blankColumns, layout, rowHeight, headerHeight }: BandBackdropProps): ReactNode {
  if (rowCount === 0) return null;
  const place: CSSProperties = { position: "absolute", height: rowCount * rowHeight, zIndex: GRID_LAYER.pinnedRowBand, ...(position === "top" ? { insetBlockStart: headerHeight } : { insetBlockEnd: 0 }) };
  const lines = Array.from({ length: rowCount }, (_, row) => <div key={row} className={position === "top" ? "border-b border-border" : "border-t border-border"} style={{ height: rowHeight }} />);
  return (
    <>
      {blankColumns > 0 && (
        <div aria-hidden="true" data-grid-band-backdrop="columns" className="bg-background" style={{ ...place, insetInlineStart: layout.totalWidth, width: blankColumns * BLANK_COLUMN_WIDTH, transform: "translate3d(calc(var(--grid-dir, -1) * var(--grid-scroll-left, 0px)), 0, 0)" }}>
          {lines}
          <BlankColumnLines count={blankColumns} />
        </div>
      )}
      {layout.markerWidth > 0 && (
        <div aria-hidden="true" data-grid-band-backdrop="markers" className={cn("bg-background", COLUMN_BORDER)} style={{ ...place, insetInlineStart: 0, width: layout.markerWidth }}>
          {/* a bottom band row draws its top line over the markers itself */}
          {position === "top" && lines}
        </div>
      )}
    </>
  );
}

function RowBandSegments({ position, segments, ariaRowIndexBase, shared }: { position: BandRenderInput["position"]; segments: readonly { segment: BandSegment; offset: number }[]; ariaRowIndexBase: number; shared: Pick<BandRenderInput, "renderedColumns" | "layout" | "rowHeight" | "template" | "headerHeight"> }): ReactNode {
  return segments.map(({ segment, offset }) => (
    <Fragment key={segment.name}>{segment.render({ position, rows: segment.rows, rowOffset: offset, ...shared, ariaRowIndexBase: ariaRowIndexBase + offset })}</Fragment>
  ));
}

type RootStatusProps = Pick<DataGridRootProps<unknown>, "emptyState" | "errorState" | "loadingState" | "error" | "onRetry"> & {
  rowCount: number;
  loading: boolean;
  hasError: boolean;
  emptyReason: EmptyStateReason;
  emptyStateLabel: ReactNode;
  /** The spare row shows, so an empty grid takes typing instead of the empty state. */
  spareShown: boolean;
  gridLabels: ReturnType<typeof useDataGridLabels>["grid"];
  insetBlockStart: number;
  rowHeight: number;
  /** Receives the height of the error bar while it shows over rows. */
  onErrorBarHeight: (height: number) => void;
  focusGrid: () => void;
  /** The `aria-rowindex` of the error row: it follows the header rows and the pinned-top rows. */
  errorRowIndex: number;
  columnCount: number;
  skeleton: { rowCount: number; columnCount: number; rowHeight: number } | null;
  showLoadingBar: boolean;
};

type RootErrorProps = Pick<RootStatusProps, "rowCount" | "error" | "onRetry" | "errorState" | "gridLabels" | "insetBlockStart" | "rowHeight" | "onErrorBarHeight" | "focusGrid" | "errorRowIndex" | "columnCount">;

/** The error bar: at least one row high over rows and as tall as its content, the whole body without rows. A custom `errorState` gets the place, not the look. */
function RootErrorBar({ rowCount, error, onRetry, errorState, gridLabels, insetBlockStart, rowHeight, onErrorBarHeight, focusGrid, errorRowIndex, columnCount }: RootErrorProps): ReactNode {
  const rowsPresent = rowCount > 0;
  const builtInLook = rowsPresent ? "border-b border-destructive/30 bg-destructive/10 px-3 text-foreground" : "text-muted-foreground";
  return (
    <ErrorBar
      focusGrid={focusGrid}
      ariaRowIndex={errorRowIndex}
      columnCount={columnCount}
      onHeight={rowsPresent ? onErrorBarHeight : undefined}
      rowClassName={cn("absolute inset-x-0 flex flex-col", rowsPresent ? "bg-background" : "bottom-0")}
      className={cn("flex flex-1 flex-wrap items-center justify-center gap-2 text-sm", errorState === undefined && builtInLook)}
      style={{ insetBlockStart, minHeight: rowsPresent ? rowHeight : undefined, zIndex: GRID_LAYER.overlay }}
    >
      {errorState === undefined ? (
        <>
          {rowsPresent && <CircleAlert aria-hidden="true" className="size-4 shrink-0 text-destructive" />}
          <span>{gridLabels.errorState}</span>
          {onRetry && (
            <Button type="button" variant="secondary" size="xs" className="border border-border" onClick={onRetry}>
              {gridLabels.errorRetry}
            </Button>
          )}
        </>
      ) : typeof errorState === "function" ? (
        errorState({ error, retry: onRetry })
      ) : (
        errorState
      )}
    </ErrorBar>
  );
}

/** The empty state, the error bar, and the loading skeleton or bar, each placed under the header track and the pinned-top band. */
function RootStatusLayers(props: RootStatusProps): ReactNode {
  const { rowCount, loading, hasError, emptyState, emptyReason, emptyStateLabel, loadingState, insetBlockStart, skeleton } = props;
  const customLoading = (reason: "no-data" | "rows-present") => (
    <div data-grid-loading-state="" className="absolute" style={{ insetInlineStart: 0, insetBlockStart, width: "100%" }}>
      {typeof loadingState === "function" ? loadingState({ reason }) : loadingState}
    </div>
  );
  return (
    <>
      {/* the empty state never shows while loading — a zero-row loading grid renders the skeleton below instead */}
      {rowCount === 0 && !props.spareShown && !loading && !hasError && (
        <div
          data-grid-empty-state=""
          className="pointer-events-none absolute inset-0 flex items-center justify-center text-sm text-muted-foreground *:pointer-events-auto"
          style={{ insetBlockStart }}
        >
          {(typeof emptyState === "function" ? emptyState({ reason: emptyReason }) : emptyState) ?? emptyStateLabel}
        </div>
      )}
      {hasError && <RootErrorBar {...props} />}
      {skeleton &&
        (loadingState !== undefined ? customLoading("no-data") : <DataGridLoadingSkeleton rowCount={skeleton.rowCount} columnCount={skeleton.columnCount} rowHeight={skeleton.rowHeight} headerHeight={insetBlockStart} />)}
      {props.showLoadingBar && (loadingState !== undefined ? customLoading("rows-present") : <DataGridLoadingBar headerHeight={insetBlockStart} />)}
    </>
  );
}

/** The header, data, detail and band rows: every row of the grid but the error row. */
function dataAndBandRowCount({ rowGeometry, rowCount, headerRowCount, topBandRowCount, bottomBandRowCount, spareRowCount }: Pick<RootShape, "rowGeometry" | "rowCount" | "headerRowCount" | "topBandRowCount" | "bottomBandRowCount" | "spareRowCount">): number {
  return rowGeometry.ariaIndexOf(rowCount) - 1 + headerRowCount + topBandRowCount + bottomBandRowCount + spareRowCount;
}

type ScrollEdgeProps = {
  pinnedLeftWidth: number;
  pinnedRightWidth: number;
  topInset: ReturnType<typeof tuckUnderBand>;
  bottomInset: ReturnType<typeof tuckUnderBand>;
  pinned: { start: boolean; end: boolean; top: boolean; bottom: boolean };
  /** The axes with blank cells. */
  blank: { columns: boolean; rows: boolean };
};

// A gradient, not box-shadow: a box-shadow's blur paints its darkest pixels off the pinned edge.
// The gradient is a utility class, so a plain rule can restyle it.
const EDGE = "pointer-events-none absolute opacity-0 transition-opacity from-(--grid-shadow-color) to-transparent";
// Focus does not change an open edge: a popup editor takes the focus out of the grid, so a focus rule made the edge jump.
const OPEN_EDGE = "forced-colors:hidden";

/** One layer per edge while it has scrolled content: a shadow at a pinned band, a fade or the `--grid-scroll-shadow` color on an open edge. */
function ScrollEdgeLayers({ pinnedLeftWidth, pinnedRightWidth, topInset, bottomInset, pinned, blank }: ScrollEdgeProps): ReactNode {
  const startX = `var(--grid-pin-shadow-start-x, ${pinnedLeftWidth}px)`;
  const endX = `var(--grid-pin-shadow-end-x, ${pinnedRightWidth}px)`;
  return (
    <>
      <div
        data-grid-pin-shadow="start"
        data-pinned={pinned.start ? "" : undefined}
        aria-hidden="true"
        className={cn(EDGE, "bg-linear-to-r/srgb rtl:bg-linear-to-l/srgb [:where([data-scrolled-start])>&]:opacity-100", !pinned.start && OPEN_EDGE)}
        style={{ insetInlineStart: startX, insetBlockStart: topInset, insetBlockEnd: bottomInset, width: edgeSize(pinned.start), ...shadowVar(edgeColor(pinned.start, blank.columns)), zIndex: GRID_LAYER.pinShadow }}
      />
      <div
        data-grid-pin-shadow="end"
        data-pinned={pinned.end ? "" : undefined}
        aria-hidden="true"
        className={cn(EDGE, "bg-linear-to-l/srgb rtl:bg-linear-to-r/srgb [:where([data-scrolled-end])>&]:opacity-100", !pinned.end && OPEN_EDGE)}
        style={{ insetInlineEnd: endX, insetBlockStart: topInset, insetBlockEnd: bottomInset, width: edgeSize(pinned.end), ...shadowVar(edgeColor(pinned.end, blank.columns)), zIndex: GRID_LAYER.pinShadow }}
      />
      <div
        data-grid-pin-shadow="top"
        data-pinned={pinned.top ? "" : undefined}
        aria-hidden="true"
        className={cn(EDGE, "bg-linear-to-b/srgb [:where([data-scrolled-top])>&]:opacity-100", !pinned.top && OPEN_EDGE)}
        style={{ insetBlockStart: topInset, insetInlineStart: startX, insetInlineEnd: endX, height: edgeSize(pinned.top), ...shadowVar(edgeColor(pinned.top, blank.rows)), zIndex: GRID_LAYER.pinShadow }}
      />
      <div
        data-grid-pin-shadow="bottom"
        data-pinned={pinned.bottom ? "" : undefined}
        aria-hidden="true"
        className={cn(EDGE, "bg-linear-to-t/srgb [:where([data-scrolled-bottom])>&]:opacity-100", !pinned.bottom && OPEN_EDGE)}
        style={{ insetBlockEnd: bottomInset, insetInlineStart: startX, insetInlineEnd: endX, height: edgeSize(pinned.bottom), ...shadowVar(edgeColor(pinned.bottom, blank.rows)), zIndex: GRID_LAYER.pinShadow }}
      />
    </>
  );
}

/** `ltr` until the parent is measured. The root sets its own `dir`, so the inherited direction is read from the parent. */
function useGridDirection(directionProp: GridDirection | undefined, scrollRef: RefObject<HTMLDivElement | null>): GridDirection {
  const [domDirection, setDomDirection] = useState<GridDirection>("ltr");
  useLayoutEffect(() => {
    if (directionProp !== undefined) return;
    const read = () => setDomDirection(readResolvedDirection(scrollRef.current?.parentElement ?? null));
    read();
    const observer = new MutationObserver(read);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["dir"], subtree: true });
    return () => observer.disconnect();
  }, [directionProp, scrollRef]);
  return directionProp ?? domDirection;
}

const rowsIn = (segments: readonly BandSegment[]): number => segments.reduce((n, seg) => n + seg.rows.length, 0);

// No render-scope accumulator: the compiler bails on a `let` reassigned inside the map callback.
const placeSegments = (segments: readonly BandSegment[]) => segments.map((segment, index) => ({ segment, offset: rowsIn(segments.slice(0, index)) }));

/** Every plugin's row-band segments in plugin array order, each with its ARIA row offset: the rows the earlier segments take. */
function usePlacedRowBands() {
  // an empty shared identity when no plugin contributes bands
  const bands = useDataGridPluginBands();
  return { topSegments: placeSegments(bands.top), bottomSegments: placeSegments(bands.bottom), topBandRowCount: rowsIn(bands.top), bottomBandRowCount: rowsIn(bands.bottom) };
}

/** The window's column indices, plus the active cell's column when it sits outside the window, so focus survives scroll. */
function useRenderedColumnIndices(scrollRef: RefObject<HTMLDivElement | null>, windowOptions: Parameters<typeof useColumnWindow>[1], columnCount: number): readonly number[] {
  const { indices: columnWindowIndices } = useColumnWindow(scrollRef, windowOptions);
  // Moves inside the window never re-render the root.
  const offWindowActiveColumn = useDataGridStore((s) => {
    const col = s.activeCell?.col;
    return col === undefined || columnWindowIndices.includes(col) ? null : col;
  });
  return useMemo(() => {
    if (offWindowActiveColumn !== null && offWindowActiveColumn < columnCount) return [...columnWindowIndices, offWindowActiveColumn].sort((a, b) => a - b);
    return columnWindowIndices;
  }, [columnWindowIndices, offWindowActiveColumn, columnCount]);
}

/** The content height, capped at the browser's limit when scroll scaling is on; the scroll snapshot learns the scale before paint. */
function useScaledContentHeight(scrollRef: RefObject<HTMLDivElement | null>, enableScrollScaling: boolean, input: Parameters<typeof useContentHeight>[0]) {
  const content = useContentHeight(input);
  const rowsContentHeight = content.contentHeight;
  const scaled = enableScrollScaling && exceedsBrowserCap(rowsContentHeight);
  useLayoutEffect(() => {
    if (scrollRef.current) getElementStore(scrollRef.current).setScaling(scaled, rowsContentHeight);
  }, [scrollRef, scaled, rowsContentHeight]);
  return { ...content, contentHeight: scaled ? BROWSER_HEIGHT_CAP_PX : rowsContentHeight };
}

/** The header rows, the row metrics, and the store reads that size and label the grid. */
function useRootShape<TData>(props: DataGridRootProps<TData>) {
  const { rowHeight: rowHeightProp, density, headerHeight: headerHeightProp, direction: directionProp, loading = false, error } = props;
  const rowHeight = resolveRowHeight(density, rowHeightProp);
  const headerRowHeight = resolveHeaderHeight(density, headerHeightProp);
  const instanceId = useDataGridInstanceId();
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  // The roving-tabindex bootstrap (root onFocus below) fires only for a keyboard Tab in: a captured pointerdown marks the next focus as pointer-originated,
  // so a header or marker click does not reset the row or column selection to (0,0).
  const pointerInteractionRef = useRef(false);
  const direction = useGridDirection(directionProp, scrollRef);
  const visibleColumns = useDataGridVisibleColumns();
  const columnGroupModel = useHeaderGroupModel();
  const headerRows = useMemo(() => computeHeaderRows(visibleColumns, columnGroupModel), [visibleColumns, columnGroupModel]);
  const headerRowCount = headerRows.length + 1;
  const headerHeight = headerRowHeight * headerRowCount;
  const rowCount = useDataGridRowCount();
  const rowGeometry = useDataGridStore((s) => s.rowGeometry);
  const layoutGeometry = useDataGridStore(layoutGeometryOf);
  const dataLength = useDataGridStore((s) => s.data.length);
  const gatesPending = useDataGridStore((s) => (s.gatesPending.size === 0 ? "" : Array.from(s.gatesPending).join(" ")));
  const hierarchical = useDataGridStore((s) => viewShapeOf(s) !== null);
  const serverFiltered = useDataGridStore((s) => s.filterMode === "server" && (hasActiveFilters(s.filterState) || s.searchText !== ""));
  const hasError = error != null && error !== false;
  // labels.grid.emptyState is the translatable default; the emptyState prop (node or function) still wins when provided.
  const labels = useDataGridLabels();
  const gridLabels = labels.grid;
  const pivotNoteId = usePivotNoteId();
  const emptyReason: EmptyStateReason = dataLength === 0 && !serverFiltered ? "no-data" : "filtered";
  const emptyStateLabel = emptyReason === "filtered" ? gridLabels.noResults : gridLabels.emptyState;
  useLoadAnnouncement(loading, error);
  const { topSegments, bottomSegments, topBandRowCount, bottomBandRowCount } = usePlacedRowBands();
  const mounts = useDataGridPluginMounts();
  const errorRowCount = hasError ? 1 : 0;
  // The error bar's top: under the header and the pinned-top band.
  const statusTop = headerHeight + topBandRowCount * rowHeight;
  const [errorBarHeight, setErrorBarHeight] = useState(0);
  // Over rows, the error bar takes space of its own, so it covers no data row.
  const errorSlot = rowCount > 0 ? errorRowCount * Math.max(rowHeight, errorBarHeight) : 0;
  const pinnedTopHeight = topBandRowCount * rowHeight + errorSlot;
  const spareMode = useSpareRowMode();
  const spareRowCount = useDataGridStore(countSpareRows);
  const blankColumns = useDataGridStore(blankColumnCount);
  // The stuck spare row reserves its height like a pinned-bottom band.
  const pinnedBottomHeight = (bottomBandRowCount + (spareMode === "sticky" ? 1 : 0)) * rowHeight;
  // Where data row 0 starts: the header track plus the pinned-top band and the error bar.
  const effectiveHeaderHeight = headerHeight + pinnedTopHeight;
  return { rowHeight, headerRowHeight, instanceId, scrollRef, viewportRef, pointerInteractionRef, direction, visibleColumns, columnGroupModel, headerRows, headerRowCount, headerHeight, rowCount, rowGeometry, layoutGeometry, blankColumns, gatesPending, hierarchical, hasError, errorRowCount, statusTop, setErrorBarHeight, labels, gridLabels, pivotNoteId, emptyReason, emptyStateLabel, topSegments, bottomSegments, topBandRowCount, bottomBandRowCount, spareMode, spareRowCount, mounts, pinnedTopHeight, pinnedBottomHeight, effectiveHeaderHeight };
}

type RootShape = ReturnType<typeof useRootShape>;

/** The column layout, the interaction over it, and the root's registrations, warnings, and scroll-driven writers. */
function useRootInteraction<TData>(props: DataGridRootProps<TData>, shape: RootShape) {
  const { "aria-label": ariaLabel, "aria-labelledby": ariaLabelledBy, rowHeight: rowHeightProp, markerWidth: markerWidthProp, density, renderHeaderMenu, renderHeaderFilter, renderHeaderEnd, headerEndWidth = HEADER_END_WIDTH } = props;
  const { scrollRef, viewportRef, rowHeight, rowGeometry, layoutGeometry, blankColumns, effectiveHeaderHeight, pinnedBottomHeight, direction, visibleColumns } = shape;
  // a boolean, not the full activeCell: a ViewCoord subscription would re-render the root on every cell move
  const hasActiveCell = useDataGridHasActiveCell();
  const storeApi = useDataGridRawStore();
  // WAI-ARIA grid pattern: aria-multiselectable reflects whether more than one cell can be
  // selected at once — true whenever any multi-cell channel (range/row/column/multi-range) is on.
  const { enableRangeSelection, enableRowSelection, enableColumnSelection, enableMultiRange } = useDataGridSelectionConfig();
  const ariaMultiselectable = enableRangeSelection || enableRowSelection || enableColumnSelection || enableMultiRange;
  // Dimensions-only (resize-rate), not the full scroll snapshot — subscribing to every scroll tick
  // here would re-render this whole tree on every scroll pixel, negating row memoization.
  // Read before useColumnLayout: clientWidth drives flex-column distribution below.
  const dimensions = useElementDimensions(scrollRef);
  // Only until the mount: a browser with container units but no contain-intrinsic-inline-size (Safari 16) sizes a shrink-to-fit root to 0, which then never measures.
  const [mounted, setMounted] = useState(false);
  useLayoutEffect(() => setMounted(true), []);
  const layout = useColumnLayout(visibleColumns, dimensions.clientWidth, markerWidthProp, !mounted, renderHeaderEnd && blankColumns === 0 ? Math.max(0, headerEndWidth) || 0 : 0, blankColumns > 0);
  const { trackLefts: lefts, trackRights: rights, widths, pins } = layout;

  const keymap = useDataGridKeymap();
  const readOnly = useDataGridReadOnly();
  const interactionLayout: InteractionLayout = useMemo(
    () => ({ trackLefts: lefts, trackRights: rights, rowGeometry: layoutGeometry, blankColumnCount: blankColumns, dataRowTop: effectiveHeaderHeight, pinnedBottomHeight, ...pinnedBandWidths(layout.markerWidth, widths, pins), pins, direction }),
    [lefts, rights, layoutGeometry, blankColumns, pins, widths, layout.markerWidth, effectiveHeaderHeight, pinnedBottomHeight, direction],
  );
  const hasPinnedLeft = interactionLayout.pinnedLeftWidth > 0;
  const hasPinnedRight = interactionLayout.pinnedRightWidth > 0;
  const interaction = useGridInteraction({
    scrollRef,
    layout: interactionLayout,
    keymap,
  });
  useGridClipboard({ rootRef: scrollRef });

  const warnSecondRoot = useSecondRootWarning();
  const actions = useDataGridActions();
  const internalActions = useDataGridInternalActions();
  useScrollToCellRegistration({ scrollRef, storeApi, internalActions, rowHeight, scrollCellIntoView: interaction.scrollCellIntoView, warnSecondRoot });

  useUnnamedGridWarning(ariaLabel, ariaLabelledBy);
  useRowHeightWarning(rowHeightProp, rowHeight);
  useDensityWarning(density);
  useToggleColumnWarning();

  useStoreRegistrations({ scrollRef, storeApi, actions, internalActions, interactionLayout, scrollCellIntoView: interaction.scrollCellIntoView, hasHeaderMenu: Boolean(renderHeaderMenu), hasHeaderFilter: Boolean(renderHeaderFilter) });

  useViewportElement(scrollRef, viewportRef);
  // Imperative data-scrolled-start/end writer (for the pinned-edge shadows) — no React re-render per tick.
  useScrolledEdges(scrollRef, viewportRef);
  useRowHover(scrollRef, rowGeometry);
  // The pin shadow anchors to the boundary header cell's rendered edge; a summed width drifts a subpixel from the grid tracks.
  // The signature holds the layout: a new marker column moves the pinned header without a resize the observer sees.
  usePinShadowEdges(viewportRef, hasPinnedLeft, hasPinnedRight, direction, `${pins.join(",")}|${layout.markerWidth}|${widths.join(",")}`);
  return { hasActiveCell, storeApi, ariaMultiselectable, dimensions, mounted, layout, readOnly, interactionLayout, hasPinnedLeft, hasPinnedRight, interaction, actions };
}

type RootInteraction = ReturnType<typeof useRootInteraction>;

/** `columnOverscan` when it is a number >= 0, `Infinity` included; else `undefined`, which takes the default. */
const usableOverscan = (overscan: number | undefined): number | undefined => (overscan !== undefined && overscan >= 0 ? overscan : undefined);

/** The rendered columns, the content height, and the styles of the scroll box and the viewport. */
function useRootExtent<TData>({ columnOverscan, enableVirtualization = true, loading = false, enableScrollScaling = true }: DataGridRootProps<TData>, shape: RootShape, { layout, dimensions, mounted }: RootInteraction) {
  const { scrollRef, visibleColumns, effectiveHeaderHeight, pinnedBottomHeight, rowCount, rowHeight, rowGeometry, hasError, direction, spareMode, spareRowCount, blankColumns } = shape;
  const { widths, pins, totalWidth } = layout;
  const columnIndices = useRenderedColumnIndices(scrollRef, { widths, pins, markerWidth: layout.markerWidth, contentWidth: totalWidth, overscan: enableVirtualization ? usableOverscan(columnOverscan) : Infinity }, visibleColumns.length);

  const { contentHeight, showLoadingSkeleton, skeletonRowCount, showLoadingBar, unbounded } = useScaledContentHeight(scrollRef, enableScrollScaling, {
    effectiveHeaderHeight,
    // inline spare rows add their height after the last row
    pinnedBottomHeight: pinnedBottomHeight + (spareMode === "inline" ? spareRowCount * rowHeight : 0),
    rowCount,
    rowHeight,
    rowGeometry,
    clientHeight: dimensions.clientHeight,
    loading,
    hasError,
  });

  useHeightLimitWarning(enableScrollScaling, rowCount, rowHeight, rowGeometry);
  useUnvirtualizedWarning(enableVirtualization, rowCount);

  // Unmeasured (server HTML, hydration): `100cqi` of the content box stands in for clientWidth; the intrinsic size and the track keep the width and the scroll range.
  const unmeasured = !mounted && !dimensions.clientWidth;
  const { rootStyle, contentStyle, stickyTrackStyle } = scrollBoxStyles({ unbounded, unmeasured, contentHeight, totalWidth: totalWidth + blankColumns * BLANK_COLUMN_WIDTH, dimensions });
  const viewportStyle = viewportStyleOf({ dimensions, unmeasured, rowHeight, layout, direction, columnCount: visibleColumns.length });
  // Every row is in the DOM, so find in page scrolls to one; `clip` hands that scroll to the grid instead of the viewport.
  if (!enableVirtualization) viewportStyle.overflow = "clip";

  // Virtualized columns, in display order, with their real index preserved for grid placement.
  // columnIndices are indices into visibleColumns by useColumnWindow's contract.
  const renderedColumns = useMemo(
    () => columnIndices.map((index) => ({ column: at(visibleColumns, index), index })),
    [columnIndices, visibleColumns],
  );
  const fillsBottom = dimensions.clientHeight > 0 && contentHeight >= dimensions.clientHeight;
  return { fillsBottom, showLoadingSkeleton, skeletonRowCount, showLoadingBar, unbounded, rootStyle, contentStyle, stickyTrackStyle, viewportStyle, renderedColumns };
}

type RootContextInput<TData> = { props: DataGridRootProps<TData>; shape: RootShape; interaction: RootInteraction; renderedColumns: ReturnType<typeof useRootExtent>["renderedColumns"]; fillsBottom: boolean };

/** The root and cell context values, memoized on their real inputs: every cell reads the cell context. */
function useRootContextValues<TData>({ props, shape, interaction: { interaction, storeApi, layout, hasActiveCell }, renderedColumns, fillsBottom }: RootContextInput<TData>) {
  const { renderHeaderMenu, alwaysShowHeaderMenu = false, renderHeaderFilter, renderHeaderEnd, renderMarker, renderMarkerHeader, renderGroupLabel, getRowClassName, getCellClassName, enableCellErrorBoundary = true, enableVirtualization = true } = props;
  const { scrollRef, viewportRef, visibleColumns, rowHeight, headerHeight, headerRowHeight, headerRowCount, headerRows, columnGroupModel, pinnedTopHeight, pinnedBottomHeight, topBandRowCount, errorRowCount, direction, labels, rowCount, spareRowCount } = shape;
  const pinnedTopCount = topBandRowCount + errorRowCount;
  const { template } = layout;
  const renderedRowsRef = useRef<RenderedRows | null>(null);
  // the row callbacks are stored row-erased at the row-generic boundary
  const [stableRenderMarker, stableRenderMarkerHeader, stableRenderGroupLabel] = [useLatestRenderer(renderMarker as MarkerCellRenderer | undefined), useLatestRenderer(renderMarkerHeader), useLatestRenderer(renderGroupLabel)];
  const classNames = useClassNameRevision({ getRowClassName: getRowClassName as GetRowClassName<unknown> | undefined, getCellClassName: getCellClassName as GetCellClassName<unknown> | undefined }, renderedRowsRef, enableCellErrorBoundary);
  // Memoized on real deps: every cell reads this context, and the root re-renders when the active cell leaves the column window.
  const cellErrorScope = enableCellErrorBoundary ? storeApi.getState().dataWrite : undefined;
  const cellTypes = useDataGridCellTypes();
  // With zero rows the header buttons are the tab stops; without one, the root stays a stop so the keyboard can scroll it.
  const headerButtons = { hasHeaderMenu: Boolean(renderHeaderMenu), hasHeaderFilter: Boolean(renderHeaderFilter), cellTypes };
  const rootIsTabStop = !hasActiveCell && (rowCount + spareRowCount > 0 || !visibleColumns.some((column) => hasHeaderButton(column, headerButtons)));
  const cellContextValue = useMemo(() => ({ interaction, cellErrorScope, cellTypes, labels }), [interaction, cellErrorScope, cellTypes, labels]);
  const contextValue = useMemo(
    () => ({
      scrollRef,
      viewportRef,
      columns: visibleColumns,
      renderedColumns,
      layout,
      rowHeight,
      headerHeight,
      headerRowHeight,
      headerRowCount,
      fillsBottom,
      headerRows,
      columnGroupModel,
      pinnedTopHeight,
      pinnedBottomHeight,
      pinnedTopCount,
      template,
      interaction,
      direction,
      renderHeaderMenu,
      alwaysShowHeaderMenu,
      renderHeaderFilter,
      renderHeaderEnd,
      renderMarker: stableRenderMarker,
      renderMarkerHeader: stableRenderMarkerHeader,
      renderGroupLabel: stableRenderGroupLabel,
      cellErrorScope,
      // Erasure boundary: DataGridRootContextValue is one shared non-generic context for every
      // DataGridRoot<TData>, so a typed caller's callbacks widen to <unknown> here — safe because
      // every row they ever receive at runtime came from this same subtree's DataGridProvider.
      getRowClassName: classNames.getRowClassName,
      getCellClassName: classNames.getCellClassName,
      classNameRevision: classNames.revision,
      renderedRowsRef,
      virtualized: enableVirtualization,
    }),
    [
      scrollRef,
      viewportRef,
      visibleColumns,
      renderedColumns,
      layout,
      rowHeight,
      headerHeight,
      headerRowHeight,
      headerRowCount,
      fillsBottom,
      headerRows,
      columnGroupModel,
      pinnedTopHeight,
      pinnedBottomHeight,
      pinnedTopCount,
      template,
      interaction,
      direction,
      renderHeaderMenu,
      alwaysShowHeaderMenu,
      renderHeaderFilter,
      renderHeaderEnd,
      stableRenderMarker, stableRenderMarkerHeader, stableRenderGroupLabel,
      cellErrorScope,
      classNames,
      enableVirtualization,
    ],
  );
  return { rootIsTabStop, cellContextValue, contextValue };
}

type RootViewportProps<TData> = { props: DataGridRootProps<TData>; shape: RootShape; interaction: RootInteraction; extent: ReturnType<typeof useRootExtent> };

/** The sticky viewport's layers: the children, the plugin mounts, the row bands, the status layers, and the scroll edges. */
function RootViewport<TData>({ props, shape, interaction: { interactionLayout, hasPinnedLeft, hasPinnedRight, storeApi, layout }, extent }: RootViewportProps<TData>): ReactNode {
  const { children, loading = false, error, onRetry, emptyState, errorState, loadingState } = props;
  const { viewportRef, mounts, topSegments, bottomSegments, headerRowCount, topBandRowCount, bottomBandRowCount, errorRowCount, statusTop, setErrorBarHeight, rowGeometry, rowCount, rowHeight, headerHeight, hasError, emptyReason, emptyStateLabel, gridLabels, effectiveHeaderHeight, pinnedBottomHeight, visibleColumns, spareRowCount, blankColumns } = shape;
  const bandShared = { renderedColumns: extent.renderedColumns, layout, rowHeight, template: layout.template, headerHeight };
  return (
    <div ref={viewportRef} style={extent.viewportStyle}>
      {children}
      {mounts.map(({ name, Mount }) => (
        <Mount key={name} />
      ))}
      <BandBackdrop position="top" rowCount={topBandRowCount} blankColumns={blankColumns} {...bandShared} />
      <RowBandSegments position="top" segments={topSegments} ariaRowIndexBase={1 + headerRowCount} shared={bandShared} />
      <BandBackdrop position="bottom" rowCount={bottomBandRowCount} blankColumns={blankColumns} {...bandShared} />
      <RowBandSegments position="bottom" segments={bottomSegments} ariaRowIndexBase={headerRowCount + topBandRowCount + errorRowCount + rowGeometry.ariaIndexOf(rowCount) + spareRowCount} shared={bandShared} />
      <RootStatusLayers
        rowCount={rowCount}
        loading={loading}
        hasError={hasError}
        error={error}
        onRetry={onRetry}
        emptyState={emptyState}
        emptyReason={emptyReason}
        emptyStateLabel={emptyStateLabel}
        spareShown={spareRowCount > 0}
        errorState={errorState}
        loadingState={loadingState}
        gridLabels={gridLabels}
        insetBlockStart={statusTop}
        rowHeight={rowHeight}
        onErrorBarHeight={setErrorBarHeight}
        focusGrid={() => storeApi.getState().focusImpl?.()}
        errorRowIndex={headerRowCount + topBandRowCount + 1}
        columnCount={visibleColumns.length}
        skeleton={extent.showLoadingSkeleton ? { rowCount: extent.skeletonRowCount, columnCount: visibleColumns.length, rowHeight } : null}
        showLoadingBar={extent.showLoadingBar}
      />
      <ScrollEdgeLayers
        pinnedLeftWidth={interactionLayout.pinnedLeftWidth}
        pinnedRightWidth={interactionLayout.pinnedRightWidth}
        topInset={tuckUnderBand(effectiveHeaderHeight)}
        bottomInset={tuckUnderBand(pinnedBottomHeight)}
        pinned={{ start: hasPinnedLeft, end: hasPinnedRight, top: topBandRowCount > 0, bottom: bottomBandRowCount > 0 || shape.spareMode === "sticky" }}
        blank={{ columns: blankColumns > 0, rows: shape.layoutGeometry.count > rowCount }}
      />
    </div>
  );
}

const TRUNCATED_TITLE = "data-grid-truncated-title";

/** Titles the hovered cell or header text with its full text while it is cut off; each hover recomputes it, as rows reuse their elements. */
function titleTruncatedText(event: ReactPointerEvent<HTMLDivElement>): void {
  // shortcut: only `.truncate` text gets a title; add a data attribute when renderers clip text another way.
  const text = event.target instanceof Element ? event.target.closest<HTMLElement>(".truncate") : null;
  const owner = text?.closest('[role="gridcell"], [role="columnheader"]');
  if (!text || !owner || owner.getAttribute("aria-invalid") === "true" || (text.title !== "" && !text.hasAttribute(TRUNCATED_TITLE))) return;
  if (text.scrollWidth > text.clientWidth) {
    text.title = text.textContent ?? "";
    text.setAttribute(TRUNCATED_TITLE, "");
  } else {
    text.removeAttribute("title");
    text.removeAttribute(TRUNCATED_TITLE);
  }
}

/** Refreshes a title the grid set when its text changed under a resting pointer; a move over other text reads no layout. */
function refreshTruncatedTitle(event: ReactPointerEvent<HTMLDivElement>): void {
  const text = event.target instanceof Element ? event.target.closest<HTMLElement>(`[${TRUNCATED_TITLE}]`) : null;
  if (text && text.title !== text.textContent) titleTruncatedText(event);
}

/** Takes back the titles the grid set once `tooltipWhenTruncated` turns off; rows reuse their elements, so a title would show another row's text. */
function useDropTruncatedTitles(scrollRef: RefObject<HTMLDivElement | null>, enabled: boolean): void {
  useEffect(() => {
    if (enabled) return;
    for (const text of scrollRef.current?.querySelectorAll<HTMLElement>(`[${TRUNCATED_TITLE}]`) ?? []) {
      text.removeAttribute("title");
      text.removeAttribute(TRUNCATED_TITLE);
    }
  }, [scrollRef, enabled]);
}

/** The scroll container of a grid under a `DataGridProvider`: it renders its children, such as `DataGridHeader` and `DataGridBody`, in the viewport. `DataGrid` renders a provider, a root, a header, and a body in one. */
export function DataGridRoot<TData = unknown>(rootProps: DataGridRootProps<TData>): ReactNode {
  // Loading holds until the store adopts the rows of the same render, so no commit shows the empty state in between.
  const props = useDataPropPending() && !rootProps.loading ? { ...rootProps, loading: true } : rootProps;
  const { className, "aria-label": ariaLabel, "aria-labelledby": ariaLabelledBy, loading = false, loadingState } = props;
  const shape = useRootShape(props);
  const { scrollRef, pointerInteractionRef, direction, instanceId, hierarchical, gridLabels, pivotNoteId, rowCount, spareRowCount, blankColumns, visibleColumns, gatesPending } = shape;
  const interaction = useRootInteraction(props, shape);
  const { storeApi, actions, ariaMultiselectable, readOnly } = interaction;
  const handlers = interaction.interaction;
  const extent = useRootExtent(props, shape, interaction);
  const { rootIsTabStop, cellContextValue, contextValue } = useRootContextValues({ props, shape, interaction, renderedColumns: extent.renderedColumns, fillsBottom: extent.fillsBottom });
  useDropTruncatedTitles(scrollRef, props.tooltipWhenTruncated === true);

  return (
    // Both are needed: `dir` drives the CSS `rtl:` variants and logical properties; DirectionProvider drives Base UI positioning and focus.
    <DirectionProvider direction={direction}>
    <DataGridRootContext value={contextValue}>
    <DataGridCellContext value={cellContextValue}>
      {/* Native scroll moves only the extent div under the sticky viewport; rows move by a JS transform, so the compositor never shows unrendered rows. */}
      <div
        ref={scrollRef}
        role={hierarchical ? "treegrid" : "grid"}
        aria-label={ariaLabel ?? (ariaLabelledBy ? undefined : gridLabels.gridName)}
        aria-labelledby={ariaLabelledBy}
        aria-describedby={pivotNoteId}
        dir={direction}
        {...{ [GRID_ATTR.instance]: instanceId }}
        // Roving tabindex (APG grid): with no active cell every cell is -1, so the root is the one tab stop until a cell is active.
        tabIndex={rootIsTabStop ? 0 : -1}
        aria-rowcount={dataAndBandRowCount(shape) + shape.errorRowCount}
        aria-colcount={visibleColumns.length + blankColumns}
        aria-multiselectable={ariaMultiselectable || undefined}
        aria-readonly={readOnly || undefined}
        aria-busy={loading || undefined}
        {...{ [GRID_ATTR.gatePending]: gatesPending || undefined }}
        {...{ [GRID_ATTR.unbounded]: extent.unbounded ? "" : undefined }}
        className={cn("relative touch-manipulation select-none overflow-auto rounded-md border border-border bg-background text-sm", className)}
        style={extent.rootStyle}
        onKeyDown={handlers.onKeyDown}
        onPointerDown={handlers.onRootPointerDown}
        onMouseDown={refocusPressedCell}
        onPointerOver={props.tooltipWhenTruncated ? titleTruncatedText : undefined}
        onPointerMove={props.tooltipWhenTruncated ? refreshTruncatedTitle : undefined}
        onContextMenuCapture={suppressNativeTouchContextMenu}
        onPointerDownCapture={(event) => {
          handlers.onRootPointerDownCapture(event);
          pointerInteractionRef.current = true;
        }}
        onFocus={(event) => {
          // Only a Tab onto the root seeds the first cell: a header or marker click keeps its selection, and a cell's bubbled focus never re-seeds.
          // The store holds the cursor, not the render: an api call can set it in the same tick.
          if (event.target === event.currentTarget && !pointerInteractionRef.current && storeApi.getState().activeCell === null && rowCount + spareRowCount > 0) {
            const col = storeApi.getState().visibleColumns.findIndex(isColumnSelectable);
            if (col !== -1) actions.selectCellAt({ col, row: 0 });
          }
          pointerInteractionRef.current = false;
        }}
      >
        {/* in-flow, sized to the full virtual extent — provides native scroll range; zero visible children besides the viewport */}
        <div style={extent.contentStyle}>
          <div data-grid-sticky-track="" style={extent.stickyTrackStyle}>
            <RootViewport props={props} shape={shape} interaction={interaction} extent={extent} />
          </div>
        </div>
      </div>
      {loading && loadingState === undefined && <DataGridLoadingProgress ariaLabel={gridLabels.loading} />}
      {pivotNoteId && <DataGridPivotNote id={pivotNoteId} />}
    </DataGridCellContext>
    </DataGridRootContext>
    </DirectionProvider>
  );
}
