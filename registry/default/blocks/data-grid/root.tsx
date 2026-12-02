"use client";

import {
  Fragment,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import { DirectionProvider } from "@base-ui/react/direction-provider";
import { computeHeaderRows } from "./columns/column-groups";
import { readChipMetrics } from "./columns/measure-chips";
import { canvasFont } from "./columns/measure-column-text";
import { cn } from "@/lib/utils";
import type { GetCellClassName, GetRowClassName } from "./types";
import type { DataGridRootProps, EmptyStateReason } from "./root-props";
import {
  useDataGridActions,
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
  useDataGridStoreApi,
  useDataGridVisibleColumns,
} from "./store";
import { viewShapeOf } from "./store/view-shape";
import { getElementStore, useElementDimensions, useViewportElement } from "./virtualization/use-scroll-snapshot";
import { BROWSER_HEIGHT_CAP_PX, exceedsBrowserCap } from "./virtualization/row-geometry";
import { directionSign, readResolvedDirection, type GridDirection } from "./virtualization/direction";
import { useColumnWindow } from "./virtualization/use-column-window";
import { useRowHover } from "./virtualization/use-row-hover";
import { dispatchGridAction, useGridInteraction, type InteractionLayout } from "./interaction/use-grid-interaction";
import { useGridClipboard } from "./clipboard/use-grid-clipboard";
import { useColumnLayout, DataGridRootContext } from "./layout-context";
import { useContentHeight } from "./virtualization/use-content-height";
import { resolveHeaderHeight, resolveRowHeight } from "./rows/density";
import { useScrolledEdges } from "./virtualization/use-scrolled-edges";
import { tuckUnderBand, usePinShadowEdges } from "./virtualization/use-pin-shadow-edges";
import { GRID_LAYER } from "./layers";
import { useLoadAnnouncement } from "./use-load-announcement";
import { DataGridLoadingSkeleton, DataGridLoadingBar, DataGridLoadingProgress } from "./rows/loading-skeleton";
import { Button } from "@/components/ui/button";
import { useRowHeightWarning, useSecondRootWarning, useToggleColumnWarning, useUnnamedGridWarning } from "./root-dev-warnings";
import { useClassNameRevision, type RenderedRows } from "./rows/use-class-name-revision";
import { useLatestRenderer } from "./rows/use-latest-renderer";
import { GRID_ATTR, gridAttrSelector } from "./data-attributes";
import { closestGridRoot } from "./interaction/closest-grid-root";
import { isForeignEvent, isPortaledEvent } from "./interaction/portaled-events";
import { ErrorBar } from "./error-bar";
import { DataGridPivotNote, useHeaderGroupModel, usePivotNoteId } from "./pivot-note";
// file-local declaration, so the literal below typechecks in consumers without @types/node
declare const process: { env: { NODE_ENV?: string | undefined } };

// The item's cssVars theme this token on CLI install; the fallback covers a manual copy without them.
const PIN_SHADOW = "var(--grid-pin-shadow, oklch(0 0 0 / 10%))";
// Edge shadows default to the pin color; `--grid-scroll-shadow: transparent` hides them and keeps pinned-band shadows.
const SCROLL_SHADOW = `var(--grid-scroll-shadow, ${PIN_SHADOW})`;
const SHADOW_SIZE = "var(--grid-shadow-size, 8px)";
const shadowColor = (pinned: boolean) => (pinned ? PIN_SHADOW : SCROLL_SHADOW);
const shadowVar = (color: string) => ({ "--grid-shadow-color": color }) as CSSProperties;

/**
 * The scroll container: a plain `overflow:auto` div (real scroll element, native scrollbar) with
 * an in-flow Content div that provides the full virtual scroll extent, and inside it a
 * `position:sticky` Viewport that is pinned to the scrollport (controlled-virtualizer pattern).
 * Native scroll only moves the Content div under the sticky Viewport; 100% of visible row/header motion is the JS-written transform on the two
 * layers inside — the compositor can never reveal unrendered rows because rows never move via
 * native scroll.
 */
function suppressNativeTouchContextMenu(event: ReactMouseEvent<HTMLElement>) {
  // portaled popups (comments, find and replace), nested grids, and the detail keep their native menu and their own handlers
  if ((event.nativeEvent as PointerEvent).pointerType !== "touch" || isPortaledEvent(event) || isForeignEvent(event)) return;
  event.preventDefault();
  event.stopPropagation();
}

/** The scroll container of a grid under a `DataGridProvider`: it renders its children, such as `DataGridHeader` and `DataGridBody`, in the viewport. `DataGrid` renders a provider, a root, a header, and a body in one. */
export function DataGridRoot<TData = unknown>(props: DataGridRootProps<TData>): ReactNode {
  const {
    className,
    "aria-label": ariaLabel,
    "aria-labelledby": ariaLabelledBy,
    rowHeight: rowHeightProp,
    markerWidth: markerWidthProp,
    density,
    headerHeight: headerHeightProp,
    columnOverscan,
    direction: directionProp,
    emptyState,
    loading = false,
    loadingState,
    error,
    onRetry,
    errorState,
    renderHeaderMenu,
    renderHeaderFilter,
    renderMarker,
    renderMarkerHeader,
    renderGroupLabel,
    getRowClassName,
    getCellClassName,
    enableCellErrorBoundary = true,
    enableScrollScaling = true,
    children,
  } = props;
  const rowHeight = resolveRowHeight(density, rowHeightProp);
  const headerRowHeight = resolveHeaderHeight(density, headerHeightProp);
  const instanceId = useDataGridInstanceId();
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  // The roving-tabindex bootstrap (root onFocus below) fires only for a keyboard Tab in: a captured pointerdown marks the next focus as pointer-originated,
  // so a header or marker click does not reset the row or column selection to (0,0).
  const pointerInteractionRef = useRef(false);
  // `ltr` until the parent is measured. The root sets its own `dir`, so the inherited direction is read from the parent.
  const [domDirection, setDomDirection] = useState<GridDirection>("ltr");
  useLayoutEffect(() => {
    if (directionProp !== undefined) return;
    const read = () => setDomDirection(readResolvedDirection(scrollRef.current?.parentElement ?? null));
    read();
    const observer = new MutationObserver(read);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["dir"], subtree: true });
    return () => observer.disconnect();
  }, [directionProp]);
  const direction = directionProp ?? domDirection;
  const visibleColumns = useDataGridVisibleColumns();
  const columnGroupModel = useHeaderGroupModel();
  const headerRows = useMemo(() => computeHeaderRows(visibleColumns, columnGroupModel), [visibleColumns, columnGroupModel]);
  const headerRowCount = headerRows.length + 1;
  const headerHeight = headerRowHeight * headerRowCount;
  const rowCount = useDataGridRowCount();
  const rowGeometry = useDataGridStore((s) => s.rowGeometry);
  const dataLength = useDataGridStore((s) => s.data.length);
  const gatesPending = useDataGridStore((s) => (s.gatesPending.size === 0 ? "" : Array.from(s.gatesPending).join(" ")));
  const hierarchical = useDataGridStore((s) => viewShapeOf(s) !== null);
  const serverFiltered = useDataGridStore((s) => s.filterMode === "server" && (s.filterState.length > 0 || s.searchText !== ""));
  const hasError = error !== undefined && error !== null;
  // labels.grid.emptyState is the translatable default; the emptyState prop (node or function) still wins when provided.
  const gridLabels = useDataGridLabels().grid;
  const pivotNoteId = usePivotNoteId();
  const emptyReason: EmptyStateReason = dataLength === 0 && !serverFiltered ? "no-data" : "filtered";
  const emptyStateLabel = emptyReason === "filtered" ? gridLabels.noResults : gridLabels.emptyState;
  useLoadAnnouncement(loading, error);
  // The resolved row-band segments (every plugin's `rowBands`, in plugin array order); an empty
  // shared identity when no plugin contributes bands.
  const bands = useDataGridPluginBands();
  const topBandRowCount = bands.top.reduce((n, seg) => n + seg.rows.length, 0);
  const bottomBandRowCount = bands.bottom.reduce((n, seg) => n + seg.rows.length, 0);
  const mounts = useDataGridPluginMounts();
  // A band's segments stack in plugin array order; a segment's ARIA row offset is the rows the earlier segments take.
  // No render-scope accumulator: the compiler bails on a `let` reassigned inside the map callback.
  const topSegments = bands.top.map((segment, index) => ({
    segment,
    offset: bands.top.slice(0, index).reduce((n, seg) => n + seg.rows.length, 0),
  }));
  const bottomSegments = bands.bottom.map((segment, index) => ({
    segment,
    offset: bands.bottom.slice(0, index).reduce((n, seg) => n + seg.rows.length, 0),
  }));
  const pinnedTopHeight = topBandRowCount * rowHeight;
  const pinnedBottomHeight = bottomBandRowCount * rowHeight;
  // Where data row 0 starts: the header track plus the pinned-top band.
  const effectiveHeaderHeight = headerHeight + pinnedTopHeight;
  // a boolean, not the full activeCell: a ViewCoord subscription would re-render the root on every cell move
  const hasActiveCell = useDataGridHasActiveCell();
  const storeApi = useDataGridStoreApi();
  // WAI-ARIA grid pattern: aria-multiselectable reflects whether more than one cell can be
  // selected at once — true whenever any multi-cell channel (range/row/column/multi-range) is on.
  const { enableRangeSelection, enableRowSelection, enableColumnSelection, enableMultiRange } = useDataGridSelectionConfig();
  const ariaMultiselectable = enableRangeSelection || enableRowSelection || enableColumnSelection || enableMultiRange;
  // Dimensions-only (resize-rate), not the full scroll snapshot — subscribing to every scroll tick
  // here would re-render this whole tree on every scroll pixel, negating row memoization (mustFix).
  // Read before useColumnLayout: clientWidth drives flex-column distribution below.
  const dimensions = useElementDimensions(scrollRef);
  // Only until the mount: a browser with container units but no contain-intrinsic-inline-size (Safari 16) sizes a shrink-to-fit root to 0, which then never measures.
  const [mounted, setMounted] = useState(false);
  useLayoutEffect(() => setMounted(true), []);
  const layout = useColumnLayout(visibleColumns, dimensions.clientWidth, markerWidthProp, !mounted);
  const { template, leftOffsets, rightOffsets, trackLefts: lefts, trackRights: rights, widths, pins, totalWidth } =
    layout;

  const keymap = useDataGridKeymap();
  const readOnly = useDataGridReadOnly();
  const interactionLayout: InteractionLayout = useMemo(() => {
    // the marker column (when present) is always pinned-left before every data column, so it's
    // part of the static-pinned-left band for pointer hit-testing (pointerToCoord's columnAtX).
    let pinnedLeftWidth = layout.markerWidth;
    let pinnedRightWidth = 0;
    for (let i = 0; i < widths.length; i++) {
      // i < widths.length by loop condition, pins is same-length parallel array
      if (pins[i] === "start") pinnedLeftWidth += widths[i]!;
      if (pins[i] === "end") pinnedRightWidth += widths[i]!;
    }
    return {
      trackLefts: lefts,
      trackRights: rights,
      rowGeometry,
      dataRowTop: effectiveHeaderHeight,
      pinnedBottomHeight,
      pinnedLeftWidth,
      pinnedRightWidth,
      pins,
      direction,
    };
  }, [lefts, rights, rowGeometry, pins, widths, layout.markerWidth, effectiveHeaderHeight, pinnedBottomHeight, direction]);
  const hasPinnedLeft = interactionLayout.pinnedLeftWidth > 0;
  const hasPinnedRight = interactionLayout.pinnedRightWidth > 0;
  const interaction = useGridInteraction({
    scrollRef,
    layout: interactionLayout,
    keymap,
  });
  useGridClipboard({ rootRef: scrollRef });

  // Registers this mount's scroll-into-view on the store so add-ons outside this subtree (e.g.
  // data-grid-toolbar's search, a DataGridRoot sibling) can reach it; cleared on unmount.
  const warnSecondRoot = useSecondRootWarning();
  const actions = useDataGridActions();
  const internalActions = useDataGridInternalActions();
  // Before paint: group rows, holes, and invalid heights take this height in the geometry.
  useLayoutEffect(() => internalActions._setRowHeight(rowHeight), [internalActions, rowHeight]);
  useEffect(() => {
    warnSecondRoot(storeApi.getState().scrollToCellImpl !== null);
    internalActions._registerScrollToCell(interaction.scrollCellIntoView);
    scrollRef.current?.setAttribute(GRID_ATTR.settled, "");
    return () => internalActions._registerScrollToCell(null);
  }, [internalActions, interaction.scrollCellIntoView]);

  useUnnamedGridWarning(ariaLabel, ariaLabelledBy);
  useRowHeightWarning(rowHeightProp, rowHeight);
  useToggleColumnWarning();

  useEffect(() => {
    internalActions._registerFocus(() => {
      const root = scrollRef.current;
      if (!root) return;
      const active = Array.from(root.querySelectorAll<HTMLElement>(gridAttrSelector("active"))).find((el) => closestGridRoot(el) === root);
      (active ?? root).focus({ preventScroll: true });
    });
    return () => internalActions._registerFocus(null);
  }, [internalActions]);

  // Read at dispatch time, so a layout change does not register the shortcut runner again.
  const pageLayoutRef = useRef(interactionLayout);
  useLayoutEffect(() => {
    pageLayoutRef.current = interactionLayout;
  }, [interactionLayout]);

  useEffect(() => {
    internalActions._registerRunShortcut((action, event) => {
      const state = storeApi.getState();
      const scope = state.commands?.[action]?.scope;
      if (state.editing ? scope !== "editing" && scope !== "always" : scope === "editing") return;
      dispatchGridAction({
        action,
        actions,
        storeApi,
        scrollRef,
        scrollCellIntoView: interaction.scrollCellIntoView,
        triggerKey: event?.triggerKey,
        preventDefault: event?.preventDefault ?? (() => {}),
        layout: pageLayoutRef.current,
      });
    });
    return () => internalActions._registerRunShortcut(null);
  }, [internalActions, actions, storeApi, interaction.scrollCellIntoView]);

  // Registers the autosize measure context (fonts, mounted row window, header-menu flag) so
  // store actions can size columns with canvas `measureText` without their own DOM query;
  // cleared on unmount.
  useEffect(() => {
    internalActions._registerMeasureFonts(() => {
      const root = scrollRef.current;
      if (!root) return null;
      const canvas = root.querySelector<HTMLElement>("[data-grid-rows-canvas]");
      const cell = root.querySelector<HTMLElement>('[role="gridcell"][data-column-id]');
      const header = root.querySelector<HTMLElement>('[role="columnheader"]');
      // Body cells inherit the root's font; with no row mounted yet the root stands in.
      const cellStyle = getComputedStyle(cell ?? root);
      const toggle = root.querySelector<HTMLElement>("[data-grid-group-toggle]");
      // A probe resolves `--grid-group-indent` with its 1rem fallback, from a value the scroll root inherits.
      const indentProbe = root.ownerDocument.createElement("div");
      indentProbe.style.cssText = "position:absolute;visibility:hidden;width:var(--grid-group-indent, 1rem)";
      root.append(indentProbe);
      const groupIndent = indentProbe.getBoundingClientRect().width;
      indentProbe.remove();
      const treeLead = root.querySelector<HTMLElement>("[data-grid-tree-lead]");
      const treeToggle = treeLead?.lastElementChild;
      return {
        groupIndent,
        treeToggleWidth: treeLead && treeToggle ? treeToggle.getBoundingClientRect().width + (parseFloat(getComputedStyle(treeLead).marginInlineEnd) || 0) : undefined,
        detailToggleWidth: root.querySelector("[data-grid-detail-toggle]")?.getBoundingClientRect().width,
        groupToggleWidth: toggle?.parentElement ? toggle.getBoundingClientRect().width + (parseFloat(getComputedStyle(toggle.parentElement).columnGap) || 0) : undefined,
        cellFont: canvasFont(cellStyle),
        cellPadding: cell ? parseFloat(cellStyle.paddingLeft) + parseFloat(cellStyle.paddingRight) : undefined,
        chip: () => readChipMetrics(root),
        headerFont: header ? canvasFont(getComputedStyle(header)) : "",
        window: canvas
          ? {
              start: Number(canvas.dataset["gridWindowStart"] ?? 0),
              end: Number(canvas.dataset["gridWindowEnd"] ?? 0),
            }
          : null,
        hasHeaderMenu: Boolean(renderHeaderMenu),
        hasHeaderFilter: Boolean(renderHeaderFilter),
      };
    });
    return () => internalActions._registerMeasureFonts(null);
  }, [internalActions, renderHeaderMenu, renderHeaderFilter]);

  useViewportElement(scrollRef, viewportRef);
  // Imperative data-scrolled-start/end writer (for the pinned-edge shadows) — no React re-render per tick.
  useScrolledEdges(scrollRef, viewportRef);
  useRowHover(scrollRef, rowGeometry);
  // The pin shadow anchors to the boundary header cell's rendered edge; a summed width drifts a subpixel from the grid tracks.
  // The signature holds the layout: a new marker column moves the pinned header without a resize the observer sees.
  usePinShadowEdges(viewportRef, hasPinnedLeft, hasPinnedRight, direction, `${pins.join(",")}|${layout.markerWidth}|${widths.join(",")}`);

  const { indices: columnWindowIndices } = useColumnWindow(scrollRef, {
    widths,
    pins,
    markerWidth: layout.markerWidth,
    contentWidth: totalWidth,
    overscan: columnOverscan,
  });
  // The active column only when it sits outside the rendered window: moves inside the window never re-render the root.
  const offWindowActiveColumn = useDataGridStore((s) => {
    const col = s.activeCell?.col;
    return col === undefined || columnWindowIndices.includes(col) ? null : col;
  });
  const columnIndices = useMemo(() => {
    // the active cell's column always renders, even off-window, so focus survives scroll
    if (offWindowActiveColumn !== null && offWindowActiveColumn < visibleColumns.length) {
      return [...columnWindowIndices, offWindowActiveColumn].sort((a, b) => a - b);
    }
    return columnWindowIndices;
  }, [columnWindowIndices, offWindowActiveColumn, visibleColumns.length]);

  const { contentHeight: rowsContentHeight, showLoadingSkeleton, skeletonRowCount, showLoadingBar, unbounded } = useContentHeight({
    effectiveHeaderHeight,
    pinnedBottomHeight,
    rowCount,
    rowHeight,
    rowGeometry,
    clientHeight: dimensions.clientHeight,
    loading,
    hasError,
  });
  const scaled = enableScrollScaling && exceedsBrowserCap(rowsContentHeight);
  const contentHeight = scaled ? BROWSER_HEIGHT_CAP_PX : rowsContentHeight;
  useLayoutEffect(() => {
    if (scrollRef.current) getElementStore(scrollRef.current).setScaling(scaled, rowsContentHeight);
  }, [scaled, rowsContentHeight]);

  const warnedHeightRef = useRef(false);
  useEffect(() => {
    // Uniform rows warn from the body at the browser limit.
    if (process.env.NODE_ENV === "production" || warnedHeightRef.current || enableScrollScaling || rowGeometry.uniform !== null || !exceedsBrowserCap(rowGeometry.total)) return;
    warnedHeightRef.current = true;
    console.warn(`[data-grid] the rows need ${rowGeometry.total}px of scroll height with getRowHeight or open detail rows, which is above the browser height limit of about 15 million px; with enableScrollScaling={false} the rows past it are unreachable by scrolling. Remove enableScrollScaling={false}, show fewer rows, return smaller heights, or open fewer detail rows.`);
  }, [enableScrollScaling, rowGeometry]);

  const rootStyle: CSSProperties = {
    ...(unbounded && { maxHeight: "var(--data-grid-fallback-height, 100dvh)" }),
    contain: "content",
    // Explicit, not incidental: contain's paint containment happens to create a stacking
    // context, but the guarantee the grid RELIES on is isolation — no internal GRID_LAYER
    // value may ever compete with the page's own stacking order (shadcn dialogs sit at z-50).
    isolation: "isolate",
  };

  // Unmeasured (server HTML, hydration): `100cqi` of the content box stands in for clientWidth; the intrinsic size and the track keep the width and the scroll range.
  const unmeasured = !mounted && !dimensions.clientWidth;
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
    "--grid-content-width": layout.unmeasuredCss?.contentWidth ?? `${totalWidth}px`,
    // Sign of the horizontal scroll transform: grid tracks and inset-inline-* mirror under dir=rtl but `transform` stays physical,
    // so the transforms multiply the scroll offset by this and the per-tick scroll write is identical in both directions.
    "--grid-dir": directionSign(direction),
  };
  visibleColumns.forEach((_, i) => {
    // Recomputed meaning: static parts only — the live scroll term is added in
    // the cell's own inset calc(), not baked in here, so one scroll-var write moves every pinned cell.
    viewportStyle[`--grid-pin-left-${i}`] = layout.unmeasuredCss?.pinLefts[i] ?? `${leftOffsets[i]}px`;
    viewportStyle[`--grid-pin-right-${i}`] = layout.unmeasuredCss?.pinRights[i] ?? `${rightOffsets[i]}px`;
    viewportStyle[`--grid-track-left-${i}`] = layout.unmeasuredCss?.trackLefts[i] ?? `${lefts[i]}px`;
    viewportStyle[`--grid-track-right-${i}`] = layout.unmeasuredCss?.trackRights[i] ?? `${rights[i]}px`;
  });

  // Virtualized columns, in display order, with their real index preserved for grid placement.
  // columnIndices are indices into visibleColumns by useColumnWindow's contract.
  const renderedColumns = useMemo(
    () => columnIndices.map((index) => ({ column: visibleColumns[index]!, index })),
    [columnIndices, visibleColumns],
  );

  const renderedRowsRef = useRef<RenderedRows | null>(null);
  const [stableRenderMarker, stableRenderMarkerHeader, stableRenderGroupLabel] = [useLatestRenderer(renderMarker), useLatestRenderer(renderMarkerHeader), useLatestRenderer(renderGroupLabel)];
  const classNames = useClassNameRevision({ getRowClassName: getRowClassName as GetRowClassName<unknown> | undefined, getCellClassName: getCellClassName as GetCellClassName<unknown> | undefined }, renderedRowsRef, enableCellErrorBoundary);
  // Memoized on real deps: every cell reads this context, and the root re-renders when the active cell leaves the column window.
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
      headerRows,
      columnGroupModel,
      pinnedTopHeight,
      pinnedBottomHeight,
      pinnedTopCount: topBandRowCount,
      template,
      interaction,
      direction,
      renderHeaderMenu,
      renderHeaderFilter,
      renderMarker: stableRenderMarker,
      renderMarkerHeader: stableRenderMarkerHeader,
      renderGroupLabel: stableRenderGroupLabel,
      cellErrorScope: enableCellErrorBoundary ? storeApi.getState().dataWrite : undefined,
      // Erasure boundary: DataGridRootContextValue is one shared non-generic context for every
      // DataGridRoot<TData>, so a typed caller's callbacks widen to <unknown> here — safe because
      // every row they ever receive at runtime came from this same subtree's DataGridProvider.
      getRowClassName: classNames.getRowClassName,
      getCellClassName: classNames.getCellClassName,
      classNameRevision: classNames.revision,
      renderedRowsRef,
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
      headerRows,
      columnGroupModel,
      pinnedTopHeight,
      pinnedBottomHeight,
      topBandRowCount,
      template,
      interaction,
      direction,
      renderHeaderMenu,
      renderHeaderFilter,
      stableRenderMarker, stableRenderMarkerHeader, stableRenderGroupLabel,
      enableCellErrorBoundary,
      storeApi,
      classNames,
    ],
  );

  return (
    // Both are needed: `dir` drives the CSS `rtl:` variants and logical properties; DirectionProvider drives Base UI positioning and focus.
    <DirectionProvider direction={direction}>
    <DataGridRootContext value={contextValue}>
      <div
        ref={scrollRef}
        role={hierarchical ? "treegrid" : "grid"}
        aria-label={ariaLabel ?? (ariaLabelledBy ? undefined : gridLabels.gridName)}
        aria-labelledby={ariaLabelledBy}
        aria-describedby={pivotNoteId}
        dir={direction}
        {...{ [GRID_ATTR.instance]: instanceId }}
        // Roving tabindex (APG grid): with no active cell every cell is -1, so the root is the one tab stop until a cell is active.
        tabIndex={!hasActiveCell && rowCount > 0 ? 0 : -1}
        aria-rowcount={rowGeometry.ariaIndexOf(rowCount) - 1 + headerRowCount + topBandRowCount + bottomBandRowCount}
        aria-colcount={visibleColumns.length}
        aria-multiselectable={ariaMultiselectable || undefined}
        aria-readonly={readOnly || undefined}
        aria-busy={loading || undefined}
        {...{ [GRID_ATTR.gatePending]: gatesPending || undefined }}
        {...{ [GRID_ATTR.unbounded]: unbounded ? "" : undefined }}
        className={cn("relative touch-manipulation select-none overflow-auto rounded-md border border-border bg-background text-sm", className)}
        style={rootStyle}
        onKeyDown={interaction.onKeyDown}
        onPointerDown={interaction.onRootPointerDown}
        onContextMenuCapture={suppressNativeTouchContextMenu}
        onPointerDownCapture={(event) => {
          interaction.onRootPointerDownCapture(event);
          pointerInteractionRef.current = true;
        }}
        onFocus={(event) => {
          // Only a Tab onto the root seeds the first cell: a header or marker click keeps its selection, and a cell's bubbled focus never re-seeds.
          // The store holds the cursor, not the render: an api call may set it in the same tick.
          if (event.target === event.currentTarget && !pointerInteractionRef.current && storeApi.getState().activeCell === null && rowCount > 0) {
            actions.selectCellAt({ col: 0, row: 0 });
          }
          pointerInteractionRef.current = false;
        }}
      >
        {/* in-flow, sized to the full virtual extent — provides native scroll range; zero visible children besides the viewport */}
        <div style={contentStyle}>
          <div data-grid-sticky-track="" style={stickyTrackStyle}>
            <div ref={viewportRef} style={viewportStyle}>
              {children}
              {mounts.map(({ name, Mount }) => (
                <Mount key={name} />
              ))}
              {topSegments.map(({ segment, offset }) => (
                <Fragment key={segment.name}>
                  {segment.render({
                    position: "top",
                    rows: segment.rows,
                    rowOffset: offset,
                    renderedColumns,
                    layout,
                    rowHeight,
                    template,
                    headerHeight,
                    ariaRowIndexBase: 1 + headerRowCount + offset,
                  })}
                </Fragment>
              ))}
              {bottomSegments.map(({ segment, offset }) => (
                <Fragment key={segment.name}>
                  {segment.render({
                    position: "bottom",
                    rows: segment.rows,
                    rowOffset: offset,
                    renderedColumns,
                    layout,
                    rowHeight,
                    template,
                    headerHeight,
                    ariaRowIndexBase: headerRowCount + topBandRowCount + rowGeometry.ariaIndexOf(rowCount) + offset,
                  })}
                </Fragment>
              ))}
              {/* the empty state never shows while loading — a zero-row loading grid renders the skeleton below instead */}
              {rowCount === 0 && !loading && !hasError && (
                <div
                  data-grid-empty-state=""
                  className="pointer-events-none absolute inset-0 flex items-center justify-center text-sm text-muted-foreground *:pointer-events-auto"
                  style={{ insetBlockStart: effectiveHeaderHeight }}
                >
                  {(typeof emptyState === "function"
                    ? emptyState({ reason: emptyReason })
                    : emptyState) ?? emptyStateLabel}
                </div>
              )}
              {hasError && (
                <ErrorBar
                  focusGrid={() => storeApi.getState().focusImpl?.()}
                  className={cn(
                    "absolute flex items-center justify-center gap-2 text-sm",
                    rowCount === 0 ? "inset-x-0 bottom-0 text-muted-foreground" : "inset-x-0 border-b border-destructive/30 bg-destructive/10 px-3 py-1 text-destructive",
                  )}
                  style={{ insetBlockStart: effectiveHeaderHeight, zIndex: GRID_LAYER.overlay }}
                >
                  {errorState === undefined ? (
                    <>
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
              )}
              {showLoadingSkeleton &&
                (loadingState !== undefined ? (
                  <div
                    data-grid-loading-state=""
                    className="absolute"
                    style={{ insetInlineStart: 0, insetBlockStart: effectiveHeaderHeight, width: "100%" }}
                  >
                    {typeof loadingState === "function" ? loadingState({ reason: "no-data" }) : loadingState}
                  </div>
                ) : (
                  <DataGridLoadingSkeleton
                    rowCount={skeletonRowCount}
                    columnCount={visibleColumns.length}
                    rowHeight={rowHeight}
                    headerHeight={effectiveHeaderHeight}
                  />
                ))}
              {showLoadingBar &&
                (loadingState !== undefined ? (
                  <div
                    data-grid-loading-state=""
                    className="absolute"
                    style={{ insetInlineStart: 0, insetBlockStart: effectiveHeaderHeight, width: "100%" }}
                  >
                    {typeof loadingState === "function" ? loadingState({ reason: "rows-present" }) : loadingState}
                  </div>
                ) : (
                  <DataGridLoadingBar headerHeight={effectiveHeaderHeight} />
                ))}
              <div
                data-grid-pin-shadow="start"
                data-pinned={hasPinnedLeft ? "" : undefined}
                aria-hidden="true"
                className="pointer-events-none absolute opacity-0 transition-opacity [:where([data-scrolled-start])>&]:opacity-100 from-(--grid-shadow-color) to-transparent bg-linear-to-r/srgb rtl:bg-linear-to-l/srgb"
                style={{
                  insetInlineStart: `var(--grid-pin-shadow-start-x, ${interactionLayout.pinnedLeftWidth}px)`,
                  insetBlockStart: tuckUnderBand(effectiveHeaderHeight),
                  insetBlockEnd: tuckUnderBand(pinnedBottomHeight),
                  width: SHADOW_SIZE,
                  // A gradient, not box-shadow: a box-shadow's blur paints its darkest pixels off the pinned edge.
                  // The gradient is a utility class, so a plain rule can restyle it.
                  ...shadowVar(shadowColor(hasPinnedLeft)),
                  zIndex: GRID_LAYER.pinShadow,
                }}
              />
              <div
                data-grid-pin-shadow="end"
                data-pinned={hasPinnedRight ? "" : undefined}
                aria-hidden="true"
                className="pointer-events-none absolute opacity-0 transition-opacity [:where([data-scrolled-end])>&]:opacity-100 from-(--grid-shadow-color) to-transparent bg-linear-to-l/srgb rtl:bg-linear-to-r/srgb"
                style={{
                  insetInlineEnd: `var(--grid-pin-shadow-end-x, ${interactionLayout.pinnedRightWidth}px)`,
                  insetBlockStart: tuckUnderBand(effectiveHeaderHeight),
                  insetBlockEnd: tuckUnderBand(pinnedBottomHeight),
                  width: SHADOW_SIZE,
                  ...shadowVar(shadowColor(hasPinnedRight)),
                  zIndex: GRID_LAYER.pinShadow,
                }}
              />
              <div
                data-grid-pin-shadow="top"
                data-pinned={topBandRowCount > 0 ? "" : undefined}
                aria-hidden="true"
                className="pointer-events-none absolute opacity-0 transition-opacity [:where([data-scrolled-top])>&]:opacity-100 from-(--grid-shadow-color) to-transparent bg-linear-to-b/srgb"
                style={{
                  insetBlockStart: tuckUnderBand(effectiveHeaderHeight),
                  insetInlineStart: `var(--grid-pin-shadow-start-x, ${interactionLayout.pinnedLeftWidth}px)`,
                  insetInlineEnd: `var(--grid-pin-shadow-end-x, ${interactionLayout.pinnedRightWidth}px)`,
                  height: SHADOW_SIZE,
                  ...shadowVar(shadowColor(topBandRowCount > 0)),
                  zIndex: GRID_LAYER.pinShadow,
                }}
              />
              <div
                data-grid-pin-shadow="bottom"
                data-pinned={bottomBandRowCount > 0 ? "" : undefined}
                aria-hidden="true"
                className="pointer-events-none absolute opacity-0 transition-opacity [:where([data-scrolled-bottom])>&]:opacity-100 from-(--grid-shadow-color) to-transparent bg-linear-to-t/srgb"
                style={{
                  insetBlockEnd: tuckUnderBand(pinnedBottomHeight),
                  insetInlineStart: `var(--grid-pin-shadow-start-x, ${interactionLayout.pinnedLeftWidth}px)`,
                  insetInlineEnd: `var(--grid-pin-shadow-end-x, ${interactionLayout.pinnedRightWidth}px)`,
                  height: SHADOW_SIZE,
                  ...shadowVar(shadowColor(bottomBandRowCount > 0)),
                  zIndex: GRID_LAYER.pinShadow,
                }}
              />
            </div>
          </div>
        </div>
      </div>
      {loading && loadingState === undefined && <DataGridLoadingProgress ariaLabel={gridLabels.loading} />}
      {pivotNoteId && <DataGridPivotNote id={pivotNoteId} />}
    </DataGridRootContext>
    </DirectionProvider>
  );
}
