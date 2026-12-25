import { createContext, use, useMemo, type CSSProperties, type ReactElement, type ReactNode, type RefObject } from "react";
import type { GroupLabelCtx } from "./group-types";
import type { CellType, ReadonlyRow } from "./types";
import type { DataGridLabels } from "./labels";
import type { CellClassNameReader, RowClassNameReader } from "./rows/use-class-name-revision";
import { useDataGridColumnWidths, useDataGridRowMarkers, type AnyColumnDef } from "./store";
import { resolveColumnWidth, columnMaxWidth, distributeFlexWidths, flexShares } from "./columns/resolve-column-width";
import { encodeTemplate } from "./columns/column-format-helpers";
import { pinLeftOffsets, pinRightOffsets } from "./columns/pin-offsets";
import type { ColumnGroupModel, HeaderSegment } from "./columns/column-groups";
import { markerWidth } from "./rows/marker-width";
import type { GridInteractionHandlers } from "./interaction/use-grid-interaction";
import type { GridDirection } from "./virtualization/direction";
import type { RenderedRows } from "./rows/use-class-name-revision";
import { at } from "./lib/typed";
import type { HeaderEndRenderer } from "./root-props";

/** Cumulative left edge (px) of each column's track within the full grid template. */
function trackLefts(widths: number[]): number[] {
  const lefts: number[] = [];
  let acc = 0;
  for (let i = 0; i < widths.length; i++) {
    lefts.push(acc);
    acc += at(widths, i);
  }
  return lefts;
}

/** Cumulative right edge (px) of each column's track within the full grid template. */
function trackRights(widths: number[], lefts: number[]): number[] {
  // lefts is trackLefts(widths)'s output: same length as widths by construction
  return widths.map((w, i) => at(lefts, i) + w);
}

/**
 * Shared per-column layout used by header cells, data cells, and the grid template.
 * The marker column (when `markerWidth > 0`) is grid-template-column 1, BEFORE every data
 * column and before any pinned-left data column — data columns render at
 * `gridColumnStart: index + (markerWidth > 0 ? 2 : 1)`. `trackLefts`/`trackRights`/`leftOffsets`
 * are already shifted by `markerWidth` so callers never add it themselves; `ViewCoord.col` and
 * this array's own `index` stay pure data-column indices throughout (the marker lives
 * outside the data index space).
 */
export type GridColumnLayout = {
  template: string;
  leftOffsets: number[];
  rightOffsets: number[];
  trackLefts: number[];
  trackRights: number[];
  widths: number[];
  pins: (AnyColumnDef["pin"] | undefined)[];
  totalWidth: number;
  /** The columns reach the end of the viewport, so the frame of the grid is the end line of the last one. */
  fillsEnd?: boolean | undefined;
  /** The `renderHeaderEnd` track follows the last column. */
  hasEndTrack?: boolean | undefined;
  /** 0 when `rowMarkers` is 'none' — no marker track is added. */
  markerWidth: number;
  /** Set before the viewport is measured while flex columns grow: the track edges, pin offsets, and content width as CSS lengths that grow with the client width (`100cqi` of the content box), like `template`. */
  unmeasuredCss?: { trackLefts: string[]; trackRights: string[]; pinLefts: string[]; pinRights: string[]; contentWidth: string } | undefined;
};

/** The template and track edges as CSS that grows each column by its share of the leftover client width. */
function unmeasuredFlexLayout(widths: number[], { shares, cap }: { shares: number[]; cap: number }, markerWidth: number, pins: GridColumnLayout["pins"], endWidth: number): { template: string; css: NonNullable<GridColumnLayout["unmeasuredCss"]> } {
  const total = widths.reduce((a, b) => a + b, 0) + markerWidth;
  const leftover = `max(0px, 100cqi - ${total + endWidth}px)`;
  const growth = Number.isFinite(cap) ? `min(${cap}px, ${leftover})` : leftover;
  const length = (px: number, share: number) => (share === 0 ? `${px}px` : `calc(${px}px + ${growth} * ${share})`);
  const lefts = trackLefts(widths);
  const shareLefts = trackLefts(shares);
  const pinLefts = pinLeftOffsets(widths, pins);
  const pinShareLefts = pinLeftOffsets(shares, pins);
  const pinRights = pinRightOffsets(widths, pins);
  const pinShareRights = pinRightOffsets(shares, pins);
  // shares, lefts, and shareLefts have one entry per column
  const tracks = widths.map((width, i) => length(width, at(shares, i)));
  return {
    template: [...(markerWidth > 0 ? [`${markerWidth}px`] : []), ...tracks, ...(endWidth > 0 ? [`${endWidth}px`] : [])].join(" "),
    css: {
      trackLefts: lefts.map((left, i) => length(left + markerWidth, at(shareLefts, i))),
      trackRights: lefts.map((left, i) => length(left + markerWidth + at(widths, i), at(shareLefts, i) + at(shares, i))),
      pinLefts: pinLefts.map((left, i) => length(left + markerWidth, at(pinShareLefts, i))),
      pinRights: pinRights.map((right, i) => length(right, at(pinShareRights, i))),
      // the shares sum to 1
      contentWidth: length(total + endWidth, 1),
    },
  };
}

/**
 * Computes shared column layout (widths, pin offsets, grid-template string) from live width
 * overrides. `availableWidth` is the viewport's clientWidth (excludes the scrollbar) used to
 * distribute `flex` leftover space; 0 on first render/SSR before measurement, where CSS grows the
 * flex columns instead (`unmeasuredCss`), or base widths hold when CSS cannot follow (`flexShares`).
 * `endWidth` adds the `renderHeaderEnd` track after the last column. `openEnd` tells that blank columns follow.
 */
export function useColumnLayout(columns: readonly AnyColumnDef[], availableWidth = 0, markerWidthOverride?: number, cssGrowth = true, endWidth = 0, openEnd = false): GridColumnLayout {
  const ids = useMemo(() => columns.map((c) => c.id), [columns]);
  const overrides = useDataGridColumnWidths(ids);
  const rowMarkers = useDataGridRowMarkers();
  return useMemo(() => {
    const modeWidth = markerWidth(rowMarkers);
    const mWidth = modeWidth > 0 && markerWidthOverride !== undefined ? Math.max(0, markerWidthOverride) : modeWidth;
    const baseWidths = columns.map((column, i) => resolveColumnWidth(column, overrides[i]));
    // Manual resize (a live override) fixes the column and removes it from flex distribution.
    const flexes = columns.map((column, i) => (overrides[i] === undefined ? column.flex : undefined));
    const maxWidths = columns.map(columnMaxWidth);
    const widths = distributeFlexWidths(baseWidths, flexes, maxWidths, Math.max(0, availableWidth - mWidth - endWidth));
    const pins = columns.map((c) => c.pin);
    const lefts = trackLefts(widths).map((l) => l + mWidth);
    const growth = !cssGrowth || availableWidth > 0 ? null : flexShares(baseWidths, flexes, maxWidths);
    const unmeasured = growth && unmeasuredFlexLayout(widths, growth, mWidth, pins, endWidth);
    const totalWidth = widths.reduce((a, b) => a + b, 0) + mWidth + endWidth;
    const dataTemplate = encodeTemplate(widths) + (endWidth > 0 ? ` ${endWidth}px` : "");
    return {
      template: unmeasured?.template ?? (mWidth > 0 ? `${mWidth}px ${dataTemplate}` : dataTemplate),
      ...(unmeasured && { unmeasuredCss: unmeasured.css }),
      // the marker column is always pinned-left before any pinned data column, so every
      // pin-left offset shifts by its width; pin-right is unaffected (marker never pins right).
      leftOffsets: pinLeftOffsets(widths, pins).map((o) => o + mWidth),
      rightOffsets: pinRightOffsets(widths, pins),
      trackLefts: lefts,
      trackRights: trackRights(widths, lefts),
      widths,
      pins,
      totalWidth,
      fillsEnd: !openEnd && (availableWidth > 0 ? totalWidth >= availableWidth : Boolean(unmeasured)),
      hasEndTrack: endWidth > 0,
      markerWidth: mWidth,
    };
  }, [columns, overrides, rowMarkers, availableWidth, markerWidthOverride, cssGrowth, endWidth, openEnd]);
}

/** A visible column paired with its real (unvirtualized) index, used for grid placement + pin var lookup. */
export type RenderedColumn = { column: AnyColumnDef; index: number };

/**
 * Context passed to a plugin's {@link PluginRowBands.render} for one band — exactly what root.tsx
 * computes for the band's render. `ariaRowIndexBase` is root's own aria index-layout math
 * (header rows first, top bands next, then data rows, bottom bands last), so the add-on never has to know
 * rowCount or the other band's length. `rowOffset` is the number of rows earlier plugins put in
 * the same band (bands stack: top from the header down, bottom top to bottom, in plugin order).
 */
export type RowBandRenderCtx = {
  position: "top" | "bottom";
  rows: readonly unknown[];
  /** The rows that earlier plugins put in this plugin's band position, before this plugin's rows. */
  rowOffset: number;
  renderedColumns: readonly RenderedColumn[];
  layout: GridColumnLayout;
  rowHeight: number;
  template: string;
  /** The whole sticky header block's height (not including either band). */
  headerHeight: number;
  ariaRowIndexBase: number;
};

/**
 * Render-prop for the per-column header menu slot: the primary pin/sort surface. `trigger` is the
 * core's own ghost-chevron button element — the renderer wraps it as its dropdown's trigger
 * (e.g. `<DropdownMenuTrigger render={trigger} />`) so core keeps sole ownership of the trigger's
 * visuals/aria-label while the add-on owns the popover + menu items.
 * A concrete `ReactElement` (not the broader `ReactNode`): Base UI's `render` prop requires one.
 */
export type HeaderMenuRenderer = (ctx: { column: AnyColumnDef; index: number; trigger: ReactElement }) => ReactNode;

/**
 * Render-prop for the per-column header filter slot, shown only for columns that offer a set filter.
 * The renderer owns its button and popover. The button carries `data-grid-header-filter-trigger` so
 * the `openColumnFilter` key action can find it, and the popover carries `data-grid-header-filter-popup`
 * so the header cell ignores events that bubble out of the portal.
 */
export type HeaderFilterRenderer = (ctx: { column: AnyColumnDef; index: number }) => ReactNode;

/** Context passed to {@link MarkerCellRenderer} for one row's marker cell. */
export type MarkerCellRenderCtx<TData = unknown> = {
  /** The row's `getRowId()` value — stable row identity. The marker column is not a data column, so there is no `columnId` here. */
  rowId: string;
  /** The row object; `undefined` for an unloaded (lazy) row. */
  row: ReadonlyRow<TData> | undefined;
  /** 0-based view row index (the marker column's own numbering space, minus one). */
  viewRowIndex: number;
  /** The row's index in `data`, as `getRowClassName` receives it. It stays the same under a sort or a filter. */
  dataRowIndex: number;
  /** The row is checked (marker press or drag, Shift+Space, the checkbox). A cell or column selection never checks it. */
  isChecked: boolean;
  /** @deprecated Use `isChecked`; the same value. */
  isRowChannelSelected: boolean;
  /** Under `checkSubtree`, the tree parent shows mixed: some of its kept descendants are checked and some are not. `isChecked` is then `false`. */
  isMixed: boolean;
  /** `isRowSelectable` allows this row to be checked. */
  isSelectable: boolean;
  /** The CELL or COLUMN channel covers at least one cell of this row. Independent of `isChecked`, so a renderer can tell "this row is checked" apart from "cells in this row are selected". */
  isCellSelected: boolean;
  /** Spread onto an element of the marker to make it the row's drag handle. Set only in a `reorder` family `rowMarkers` mode. While a row move does nothing, such as under a sort, it carries `aria-disabled` and the reason as `title`. */
  reorderHandleProps?: { "data-grid-reorder-handle": ""; style: CSSProperties; "aria-disabled"?: true | undefined; title?: string | undefined } | undefined;
};

/** Context passed to {@link MarkerHeaderRenderer} for the marker column's header cell. */
export type MarkerHeaderRenderCtx = {
  /** The select-all state the built-in header checkbox shows. */
  allSelected: "checked" | "indeterminate" | "unchecked";
  /** The built-in header checkbox's accessible name; use it as the `aria-label` of a custom control. */
  ariaLabel: string;
  /** Checks every row, or clears the checked rows when all are checked: what the built-in checkbox does on a click. */
  toggleAll(): void;
};

/**
 * Custom row-marker cell renderer: replaces the built-in row number/checkbox CONTENT inside the
 * marker column (requires a non-`'none'` `rowMarkers` mode; the mode still drives the track width,
 * and the cell's own press/drag row-selection gesture stays on the wrapper).
 */
export type MarkerCellRenderer<TData = unknown> = (ctx: MarkerCellRenderCtx<TData>) => ReactNode;

/** Custom marker-header renderer: replaces the built-in select-all checkbox; same track and width. Not called when `enableMultiRowSelection` is false. */
export type MarkerHeaderRenderer = (ctx: MarkerHeaderRenderCtx) => ReactNode;

/** Renders the content of a group row label. The default is "column: key (count)". */
export type GroupLabelRenderer = (ctx: GroupLabelCtx) => ReactNode;

/** Layout context shared by header/body so they don't recompute widths independently and never desync on row height, and so both consume the SAME column window (no drift between two independent subscriptions). */
export type DataGridRootContextValue = {
  scrollRef: RefObject<HTMLDivElement | null>;
  viewportRef: RefObject<HTMLDivElement | null>;
  columns: readonly AnyColumnDef[];
  /** Columns in the current column window, in display order, each tagged with its real index. */
  renderedColumns: readonly RenderedColumn[];
  layout: GridColumnLayout;
  /** The fixed row height: pinned bands, the skeleton, group rows, and holes. Per-row offsets live in the store's `rowGeometry`; read it with `useDataGridSelector`. */
  rowHeight: number;
  /** The whole sticky header block (every header row, group rows included), NOT including any pinned band. Consumers computing "where data row 0 starts" need `headerHeight + pinnedTopHeight`; body.tsx does this itself for `useRowWindow`/the canvas transform. */
  headerHeight: number;
  /** The height of one header row: the `headerHeight` prop. `headerHeight` is this times `headerRowCount`. */
  headerRowHeight: number;
  /** Group levels plus the column header row; 1 when the grid has no column groups. */
  headerRowCount: number;
  /** The rows and bands reach the bottom of the viewport, so the frame of the grid or a bottom band is the bottom line of the last row. */
  fillsBottom?: boolean | undefined;
  /** The group header segments of the visible columns, one array per level, top first. Empty without groups. */
  headerRows: readonly (readonly HeaderSegment[])[];
  /** The validated `columnGroups`; null without groups. */
  columnGroupModel: ColumnGroupModel | null;
  /** The height (px) between the header and data row 0: the pinned-top row band, plus the error bar's height while it shows over rows. */
  pinnedTopHeight: number;
  /** Pinned-bottom row band height (px); 0 when `rowBands` is unset or its `bottomRows` is empty. */
  pinnedBottomHeight: number;
  /** The rows between the header and data row 0: `rowBands.topRows.length`, plus the error bar row while an error shows. body.tsx's `ariaRowIndexOffset` needs only the count. */
  pinnedTopCount: number;
  /** Full RLE grid-template-columns string — the alignment source of truth for both layers. */
  template: string;
  interaction: GridInteractionHandlers;
  /** Resolved layout direction for this grid — the single value every direction-aware seam inside the root reads (header reorder half-test, resize delta, pin-shadow measurement). */
  direction: GridDirection;
  /** Optional per-column header menu slot (ghost chevron trigger); undefined renders nothing. */
  renderHeaderMenu?: HeaderMenuRenderer | undefined;
  alwaysShowHeaderMenu: boolean;
  /** Optional per-column header filter slot; undefined renders nothing. */
  renderHeaderFilter?: HeaderFilterRenderer | undefined;
  /** Content of the track after the last column; undefined adds no track. */
  renderHeaderEnd?: HeaderEndRenderer | undefined;
  /** Optional custom row-marker cell renderer; undefined renders the built-in number/checkbox. */
  renderMarker?: MarkerCellRenderer | undefined;
  /** Optional custom marker-header renderer; undefined renders the built-in select-all checkbox. Not called when `enableMultiRowSelection` is false. */
  renderMarkerHeader?: MarkerHeaderRenderer | undefined;
  /** Optional group row label renderer; undefined renders the default label. */
  renderGroupLabel?: GroupLabelRenderer | undefined;
  /** The report scope of a render throw in a cell; undefined when `enableCellErrorBoundary` is false, so the throw reaches the app. */
  cellErrorScope?: object | undefined;
  /** Stable readers of the consumer's latest `getRowClassName` and `getCellClassName`; the context value stays unchanged when the consumer passes a new function. */
  getRowClassName?: RowClassNameReader | undefined;
  getCellClassName?: CellClassNameReader | undefined;
  /** Changes when the class hooks return different classes for the rendered rows; rows and cells re-render. */
  classNameRevision: number;
  /** The body writes the rows it renders here so the root can compare class hook results. */
  renderedRowsRef: RefObject<RenderedRows | null>;
  /** `false` when the root renders every row and column (`enableVirtualization={false}`). */
  virtualized?: boolean | undefined;
};

export const DataGridRootContext = createContext<DataGridRootContextValue | null>(null);

/** Resolves the shared root layout context; throws outside a `<DataGridRoot>`. */
export function useDataGridRootContext(): DataGridRootContextValue {
  const ctx = use(DataGridRootContext);
  if (!ctx) throw new Error("[data-grid] this component or hook must be rendered inside a <DataGridRoot>.");
  return ctx;
}

/** The part of the root context that body rows and cells read; a column resize or a column window move leaves it unchanged. */
export type DataGridCellContextValue = Pick<DataGridRootContextValue, "interaction" | "cellErrorScope"> & {
  /** The resolved registry, read once in the root so that no cell subscribes to the store for it. */
  cellTypes: Record<string, CellType>;
  /** The resolved labels, read once in the root like `cellTypes`. */
  labels: DataGridLabels;
};

export const DataGridCellContext = createContext<DataGridCellContextValue | null>(null);

/** Resolves the row and cell context; throws outside a `<DataGridRoot>`. */
export function useDataGridCellContext(): DataGridCellContextValue {
  const ctx = use(DataGridCellContext);
  if (!ctx) throw new Error("[data-grid] this component or hook must be rendered inside a <DataGridRoot>.");
  return ctx;
}
