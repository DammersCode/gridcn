import type { ReactNode } from "react";
import type { DensityMode, GetCellClassName, GetRowClassName } from "./types";
import type { GridDirection } from "./virtualization/direction";
import type { DataGridScrollProps } from "./store/scroll-props";
import type { GroupLabelRenderer, HeaderFilterRenderer, HeaderMenuRenderer, MarkerCellRenderer, MarkerHeaderRenderer } from "./layout-context";

/** Why the empty state shows: no rows in the data at all, or rows exist but none are in view (a server filter or search that returned no rows counts as `"filtered"`). */
export type EmptyStateReason = "no-data" | "filtered";

/** Function form of {@link DataGridRootProps.emptyState} — receives why the view is empty. */
export type EmptyStateRenderer = (ctx: { reason: EmptyStateReason }) => ReactNode;

/** Function form of {@link DataGridRootProps.renderHeaderEnd}. `addColumn` is set when `columnActions.insert` exists and the grid is not `readOnly`; it adds a column after the last one; `label` is `labels.headerEnd.addColumn`, the name for such a button. */
export type HeaderEndRenderer = (ctx: { addColumn?: (() => void) | undefined; label: string }) => ReactNode;

/** Which built-in loading presentation the slot is replacing: the skeleton (zero rows in view) or the header bar (rows present). */
export type LoadingStateReason = "no-data" | "rows-present";

/** Context of the function form of {@link DataGridRootProps.errorState}. */
export type ErrorStateContext = { error: unknown; retry: (() => void) | undefined };

/** Function form of {@link DataGridRootProps.errorState}. */
export type ErrorStateRenderer = (ctx: ErrorStateContext) => ReactNode;

/** Function form of {@link DataGridRootProps.loadingState} — receives which built-in presentation the node replaces. */
export type LoadingStateRenderer = (ctx: { reason: LoadingStateReason }) => ReactNode;

/** Props for `DataGridRoot`. `TData` (default `unknown`) types the callback props below — annotate explicitly (e.g. `DataGridRoot<Person>`), there's no `data` prop here to infer it from. */
export type DataGridRootProps<TData = unknown> = {
  className?: string | undefined;
  /** Accessible name of the grid. Set it, or `aria-labelledby`: a grid takes no name from a labelled ancestor. */
  "aria-label"?: string | undefined;
  /** Id of the element that names the grid. */
  "aria-labelledby"?: string | undefined;
  /** Explicit row height (px); overrides `density` when it is a finite number >= 1. Any other value takes the `density` height and warns in development. */
  rowHeight?: number | undefined;
  /** Marker track width (px); overrides the width of the `rowMarkers` mode. Ignored with `rowMarkers="none"`. */
  markerWidth?: number | undefined;
  /** Content of one track after the last column, such as an "Add column" button. The track has no cells in the body and is not a column. */
  renderHeaderEnd?: HeaderEndRenderer | undefined;
  /** Width (px) of the `renderHeaderEnd` track; default 36. */
  headerEndWidth?: number | undefined;
  /** Row-height preset: compact 28 / default 36 / comfortable 44. Ignored when `rowHeight` is set. */
  density?: DensityMode | undefined;
  /** Sticky header track height (px) of one header row. Default follows `density`: 32, 36, or 40; a value that is not a finite number >= 1 takes it too. */
  headerHeight?: number | undefined;
  /** Extra unpinned columns rendered beyond the visible viewport on each side. Default 1; a negative value or `NaN` takes it. `Infinity` mounts every column, so `"auto"` row heights hold during a sideways scroll. */
  columnOverscan?: number | undefined;
  /**
   * `false` mounts every row and column, so the browser's find in page and a full-page capture see them all.
   * Default `true`. Each row costs DOM nodes, so keep it on for large data; above 1,000 rows it warns in development.
   */
  enableVirtualization?: boolean | undefined;
  /**
   * Layout direction. Omitted, the grid reads the direction it inherits from the page (the `dir`
   * attribute on an ancestor, or the document default) at mount and again whenever a `dir`
   * attribute in the document changes — so a grid inside `<html dir="rtl">` is right-to-left with
   * no prop at all. Pass this to force one direction independent of the page.
   *
   * `"rtl"` mirrors column order, pinned bands, pointer hit-testing, drag gestures, and the
   * chrome's popup placement. Arrow keys move VISUALLY: ArrowRight goes to the next column on the
   * screen, which is the previous column index. `Tab` keeps its reading order.
   */
  direction?: GridDirection | undefined;
  /**
   * Rendered centered in place of the body when there are zero rows in view. Accepts a node or a
   * function receiving `{ reason }` — `"no-data"` when the data array is empty, `"filtered"` when
   * rows exist but none are in view, or when `data` is empty under `filterMode="server"` with an
   * active filter or quick search. Never shown while `loading` is true or `error` is set.
   */
  emptyState?: ReactNode | EmptyStateRenderer | undefined;
  /**
   * Presentational loading flag: zero rows renders viewport-filling
   * skeleton rows instead of the empty state; rows present keeps them visible and adds a slim
   * indeterminate bar under the header. Purely presentational — no data-fetch orchestration of its
   * own (that's scroll mode's job for per-block skeletons). Default `false`. The grid also reads as loading while
   * the `data` prop holds rows that it will take in but has not yet.
   */
  loading?: boolean | undefined;
  /**
   * Replaces the built-in loading presentation while `loading` is true: the viewport-filling
   * skeleton (zero rows in view) or the slim indeterminate bar under the header (rows present).
   * Rendered positioned directly under the header at full width, in place of the built-in it
   * replaces. The node owns its own accessibility — the built-ins' progressbar semantics do not
   * apply to it.
   */
  loadingState?: ReactNode | LoadingStateRenderer | undefined;
  /**
   * A failed load. Any value but `undefined`, `null`, and `false` shows the error state: with zero rows a centered
   * message with a Retry button, with rows an alert bar under the header, at least one row high. The bar takes space
   * of its own, so the rows move down by its height and stay visible.
   * The text is `labels.grid.errorState`; the error itself is never rendered. Presentational only: pair it
   * with `onRetry` (the server-rows hook passes both through `gridProps`).
   */
  error?: unknown;
  /** Called by the Retry button of the built-in error state. Without it the button is not shown. */
  onRetry?: (() => void) | undefined;
  /**
   * Replaces the built-in error state. A node, or a function receiving `{ error, retry }`. The grid keeps only the
   * place: centered without rows, a bar that grows with the content over rows. It adds no tint, border, or padding. When a focused
   * control inside it unmounts with the bar, focus returns to the grid.
   */
  errorState?: ReactNode | ErrorStateRenderer | undefined;
  /**
   * Per-column header menu slot: rendered inline-end in each header cell as a ghost chevron
   * trigger, only when provided. The context-menu add-on's `DataGridHeaderDropdown` is the
   * intended renderer, reusing the same items as the header right-click menu.
   */
  renderHeaderMenu?: HeaderMenuRenderer | undefined;
  /** Shows the `renderHeaderMenu` triggers at all times, not only on hover, focus, or a touch device. Default `false`. */
  alwaysShowHeaderMenu?: boolean | undefined;
  /**
   * Per-column header filter slot: rendered inline-end in each header cell, only for columns that offer a
   * set filter (`isAnyOf` or `isNoneOf`) and are not `filterable: false`. The toolbar add-on's
   * `DataGridHeaderFilter` is the intended renderer.
   */
  renderHeaderFilter?: HeaderFilterRenderer | undefined;
  /**
   * Custom row-marker cell renderer: replaces the built-in row number/checkbox content inside the
   * marker column. Requires a non-`'none'` `rowMarkers` mode (the mode still drives the track width,
   * and the cell's own press/drag row-selection gesture stays on the wrapper); an interactive element
   * inside the rendered node owns its own events. See {@link MarkerCellRenderer}. Pass a stable identity.
   */
  renderMarker?: MarkerCellRenderer<TData> | undefined;
  /** Custom marker-header renderer: replaces the built-in select-all checkbox; same track and width. Not called when `enableMultiRowSelection` is false. See {@link MarkerHeaderRenderer}. Pass a stable identity. */
  renderMarkerHeader?: MarkerHeaderRenderer | undefined;
  /** Renders the content of a group row label; the default is "column: key (count)". Pass a stable identity. */
  renderGroupLabel?: GroupLabelRenderer | undefined;
  /** Row class hook, merged via `cn()` after the built-in row classes. An inline function is fine — see {@link GetRowClassName}. */
  getRowClassName?: GetRowClassName<TData> | undefined;
  /** Cell class hook, merged via `cn()` after the built-in cell classes. An inline function is fine — see {@link GetCellClassName}. */
  getCellClassName?: GetCellClassName<TData> | undefined;
  /**
   * Keeps a render throw of `renderCell`, a cell type's `Cell` or `Editor`, `renderMarker`, `renderGroupLabel`, an `accessorFn`, or a class hook inside its cell
   * and reports it to `reportError`. `false` lets the throw reach your error boundary, which unmounts the grid. A server render runs no boundary, so a render throw
   * there goes to React. Default `true`.
   */
  enableCellErrorBoundary?: boolean | undefined;
  /** Shows the full text as a native tooltip when a cell or header cuts its text off. Default `false`. It reads only text inside a `.truncate` element, and skips a cell with an error and a text that has its own `title`. */
  tooltipWhenTruncated?: boolean | undefined;
  /** Composition parts: header + body, or your own. The `DataGrid` wrapper defaults to header + body when omitted. */
  children?: ReactNode | undefined;
} & DataGridScrollProps;

/** Every `DataGridRootProps` key the `DataGrid` wrapper keeps for the root; the rest (the sync props plus `store`) goes to the provider. */
export const DATA_GRID_ROOT_PROP_KEYS = [
  "className",
  "aria-label",
  "aria-labelledby",
  "rowHeight",
  "markerWidth",
  "renderHeaderEnd",
  "headerEndWidth",
  "density",
  "headerHeight",
  "columnOverscan",
  "enableVirtualization",
  "direction",
  "emptyState",
  "loading",
  "loadingState",
  "error",
  "onRetry",
  "errorState",
  "renderHeaderMenu",
  "alwaysShowHeaderMenu",
  "renderHeaderFilter",
  "renderMarker",
  "renderMarkerHeader",
  "renderGroupLabel",
  "getRowClassName",
  "getCellClassName",
  "enableCellErrorBoundary",
  "enableScrollScaling",
  "tooltipWhenTruncated",
  "children",
] as const satisfies readonly (keyof DataGridRootProps)[];
