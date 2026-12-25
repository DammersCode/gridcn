"use client";

import {
  memo,
  use,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  type CSSProperties,
  type FocusEvent as ReactFocusEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { cn } from "@/lib/utils";
import { COLUMN_BORDER } from "./columns/column-border";
import { GRID_ATTR, GRID_ROLE_SELECTOR, gridAttrSelector } from "./data-attributes";
import type { CellType, ViewCoord } from "./types";
import { safeClass, type CellClassNameReader } from "./rows/use-class-name-revision";
import { getCellValue } from "./columns/column-helpers";
import { useDataGridRawStore, type AnyCellType, type AnyColumnDef } from "./store";
import { getInternalActions } from "./store/internal-actions";
import { isColumnReadOnly } from "./store/compute";
import { callIsolated, callOnce } from "./store/write-ack";
import { CellBoundaryContext, CellRenderError, RenderBoundary, RenderFunction } from "./rows/render-boundary";
import { useDataGridCellContext } from "./layout-context";
import { pinnedInsetStyle } from "./columns/pinned-inset-style";
import { cellLayer, GRID_LAYER } from "./layers";
import { cellTypes as defaultCellTypes } from "./cell-types/cell-types";
import { resolveColumnValidate } from "./cell-types/capabilities";
import { useAsyncValidate } from "./interaction/use-async-validate";
import { EditingCellTypeContext } from "./interaction/editing-cell-type";
import { isCellEditorEvent, isPortaledEvent } from "./interaction/portaled-events";
import { closestGridRoot } from "./interaction/closest-grid-root";
import { EXPAND_TOGGLE_SELECTOR, fromInteractiveContent, isOwnEvent } from "./interaction/event-ownership";
import { usePressedControl } from "./interaction/focus-is-free";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { TreeCellMeta } from "./rows/tree-cell-meta";
import type { DetailCellMeta } from "./rows/detail-cell-meta";

// by Cell, not by type object: the grid copies the built-in checkbox type to add its labels
const builtInCells: ReadonlySet<unknown> = new Set(Object.values(defaultCellTypes).map((type) => type.Cell));
/** Consumer render code (renderCell, an Editor, a cell type of the app) gets its own boundary, so a throw there remounts nothing else; built-in cells share the gate. */
const isBuiltInCellType = (cellType: { Cell?: unknown }): boolean => builtInCells.has(cellType.Cell);

/** The "highlight-what-changed" fade pulse `flashCells` plays on the cells it marks; the keyframes `DataGridBody` injects once per grid (self-contained, no app global.css step). Duration reads `--grid-flash-duration` (default 1.2s; `0s` disables the pulse). */
export const FLASH_ANIMATION = "grid-cell-flash var(--grid-flash-duration, 1.2s) ease-out";
/** One-shot pulse: a background fading to the cell's own background, tinted by `--grid-flash-color` (default `--color-primary`) at `--grid-flash-intensity` (default 24%) — the visual of every `flashCells` call (the fill handle, or app code). */
export const FLASH_KEYFRAMES =
  "@keyframes grid-cell-flash{0%{background-color:color-mix(in oklab, var(--grid-flash-color, var(--color-primary)) var(--grid-flash-intensity, 24%), var(--grid-flash-base, transparent))}}@media (prefers-reduced-motion:reduce){[data-flash]{animation:none!important}}";

// Generic-erased (row: unknown, column: AnyColumnDef): one runtime renders every consumer row shape.

/** The props of {@link DataGridCell}. */
export type DataGridCellProps = {
  row: unknown;
  viewRowIndex: number;
  /** The row's stable id: its `getRowId()` value, a placeholder id on an unloaded (lazy) hole, or a band id on a pinned row without one. */
  rowId: string;
  column: AnyColumnDef;
  /** Pure data-column index — drives `ViewCoord.col`, `aria-colindex`, and pin-var lookup. Never touched by the marker column (it lives outside the data index space). */
  viewColumnIndex: number;
  /** Grid-level readOnly (from the store), independent of the column's own `readOnly`. */
  gridReadOnly?: boolean | undefined;
  /** 1-based `gridColumnStart` offset added to `viewColumnIndex`; 2 when a marker column occupies track 1, else 1. Presentation-only — never affects `coord`/`aria-colindex`. */
  gridColOffset?: number | undefined;
  /** Forwarded from row.tsx (a stable function) rather than read from context here, so this memoized cell's props stay shallow-equal across ticks. Call it with `classNameRevision` as the second argument: the compiler then re-reads the class when a new hook returns other classes. */
  getCellClassName?: CellClassNameReader | undefined;
  /** Changes when the class hooks return different classes; re-renders this memoized cell. */
  classNameRevision?: number | undefined;
  /**
   * True for a pinned top/bottom row cell (the `data-grid-pinned-rows` add-on's row-bands):
   * display-only, so this skips every pointer/focus handler — pinned rows aren't part of
   * `data`/`viewIndex` and aren't navigable in v1 (documented). A prop on the same component
   * (not a fork) keeps cell rendering single-sourced.
   */
   pinnedRow?: boolean | undefined;
  /**
   * Interactive cell state, derived by the row (`useDataGridRowCellState`) from ONE per-row store
   * subscription. Primitives (not the row's whole derived object) keep `memo`'s shallow compare
   * effective: a cell re-renders only when its own flags change.
   */
  isActive?: boolean | undefined;
  isSelected?: boolean | undefined;
  isEditing?: boolean | undefined;
  /** Only meaningful when `isEditing` is true. */
  initialText?: string | undefined;
  /** The open edit session's id; a new id remounts the editor and drops the old session's draft and pending validation. */
  editSession?: number | undefined;
  /** The open edit's live validation error; wins over `cellError` while `isEditing`. A caller that passes `isEditing` forwards it from `useDataGridRowCellState`. */
  editingError?: string | null | undefined;
  /** The commit-guard re-arm nonce forwarded to the editor. A caller that passes `isEditing` forwards it from `useDataGridRowCellState`. */
  editingRejectionCount?: number | undefined;
  isSearchMatch?: boolean | undefined;
  /** True when `row` is a hole in `data` (lazy loading) — renders a static shimmer block instead of cell content and skips every pointer/focus handler. */
  isSkeleton?: boolean | undefined;
  /**
   * True while this cell is inside the transient `flashCells` pulse (a fill, or an app
   * `flashCells` call, just marked it) — plays the one-shot fade pulse {@link FLASH_ANIMATION} (keyframes
   * injected once per grid by `DataGridBody`).
   */
  isFlashing?: boolean | undefined;
  /**
   * This cell's post-commit server-error message (`cellErrors`), or null/undefined
   * when it has none. Painted with the SAME ring/tint/`aria-invalid` treatment as a live `editingError`
   * rejection below — one visual language for "this value is wrong", regardless of who said so.
   */
  cellError?: string | null | undefined;
  /** Set only on the tree column cell of a tree row: its indent and open/close button. */
  tree?: TreeCellMeta | undefined;
  /** Set only on the detail toggle column cell of a grid with `renderDetail`. */
  detail?: DetailCellMeta | undefined;
};

const SEARCH_MATCH_COLOR =
  "data-[search-match]:[--grid-search-color:var(--search-highlight,var(--color-search-highlight,color-mix(in_oklch,var(--color-primary,var(--primary))_var(--grid-search-fallback),var(--color-background,var(--background)))))] data-[search-match]:[--grid-search-fallback:50%] dark:data-[search-match]:[--grid-search-fallback:100%] forced-colors:data-[search-match]:outline-1 forced-colors:data-[search-match]:-outline-offset-1 forced-colors:data-[search-match]:outline-solid forced-colors:data-[search-match]:outline-[Mark]";

/** The find highlight of a cell without its own background; the row and selection layers show through it. */
export const SEARCH_MATCH_PAINT = `${SEARCH_MATCH_COLOR} data-[search-match]:bg-[color-mix(in_oklch,var(--grid-search-color)_60%,transparent)] dark:data-[search-match]:bg-[color-mix(in_oklch,var(--grid-search-color)_25%,transparent)]`;

const TEXT_FIELD = 'input:not([type="checkbox"],[type="radio"],[type="button"],[type="submit"],[type="reset"],[type="range"],[type="color"],[type="file"]), textarea';

/** A cell's focus handler: a control that takes the focus (Tab) makes the cell at `coord` active and keeps the selection, so its row stays mounted. */
export function useControlFocus(coord: ViewCoord): (event: ReactFocusEvent<HTMLDivElement>) => void {
  const storeApi = useDataGridRawStore();
  return useCallback(
    (event: ReactFocusEvent<HTMLDivElement>) => {
      const { target, currentTarget } = event;
      if (target === currentTarget || !currentTarget.contains(target) || !isOwnEvent(event, closestGridRoot(currentTarget))) return;
      if (target.closest(EXPAND_TOGGLE_SELECTOR)) return;
      const { activeCell, actions } = storeApi.getState();
      if (activeCell?.row !== coord.row || activeCell.col !== coord.col) actions.setActiveCellAt(coord);
    },
    [coord, storeApi],
  );
}

/** Whether the active `cell` must leave focus where it is: in a detail or a nested grid of its grid, or in a text field outside every grid. */
export function keepsFocusOutsideGrid(cell: Element): boolean {
  const holder = cell.ownerDocument.activeElement;
  if (!(holder instanceof HTMLElement)) return false;
  const root = closestGridRoot(cell);
  // the editor of a blank column goes on while its column arrives under it as a real cell
  if (root?.contains(holder)) return !isOwnEvent({ target: holder }, root) || holder.closest("[data-grid-blank-editor]") !== null;
  if (holder.closest(GRID_ROLE_SELECTOR) !== null) return false;
  return holder.matches(TEXT_FIELD) || holder.isContentEditable || holder.closest(gridAttrSelector("keepFocus")) !== null;
}

// True when a cell DOM event originates from the cell's own editor: inline editors' form controls
// bubble through the DOM, and the portaled popovers (date/select/long-text) bubble up the React
// tree from outside the cell's div.
function isEditorEvent(event: { currentTarget: Element; target: EventTarget | null }): boolean {
  const el = event.target;
  return isCellEditorEvent(event) || (el instanceof Element && el.closest("input, textarea, select, [contenteditable]") !== null);
}

// The grid scroller clips the inline error line: flip it above the cell at the bottom edge and
// anchor it to the cell's end side at the side edges.
function placeInlineAlert(alert: HTMLElement | null): void {
  const scroller = alert?.closest(GRID_ROLE_SELECTOR);
  if (!alert || !scroller) return;
  alert.removeAttribute("data-above");
  alert.removeAttribute("data-end");
  const view = scroller.getBoundingClientRect();
  const left = view.left + scroller.clientLeft;
  const top = view.top + scroller.clientTop;
  const box = alert.getBoundingClientRect();
  alert.toggleAttribute("data-above", box.bottom > top + scroller.clientHeight);
  const rtl = getComputedStyle(scroller).direction === "rtl";
  alert.toggleAttribute("data-end", rtl ? box.left < left : box.right > left + scroller.clientWidth);
}

type CellColumn = DataGridCellProps["column"];

function cellStyleOf(cell: { pinned: CellColumn["pin"]; viewColumnIndex: number; gridColOffset: number; isActive: boolean; hasError: boolean; isFlashing: boolean }): CSSProperties {
  const style: CSSProperties = {
    gridColumnStart: cell.viewColumnIndex + cell.gridColOffset,
    ...pinnedInsetStyle(cell.pinned, cell.viewColumnIndex),
  };
  // pinned outranks active-unpinned: pinning is a spatial guarantee, active is a focus state.
  style.zIndex = cellLayer(Boolean(cell.pinned), cell.isActive);
  if (cell.hasError && style.zIndex === GRID_LAYER.cell) style.zIndex = GRID_LAYER.cell + 1;
  // One-shot pulse on a freshly written cell; the animation overrides `background-color` only while
  // running, so the cell's own bg/hover classes take over again the moment the key lifts.
  if (cell.isFlashing) style.animation = FLASH_ANIMATION;
  return style;
}

// Grids whose editor loses the focus to an element outside: a commit from that blur can mount another active cell, which must not take the focus back.
const leftGrids = new WeakSet<Element>();

function noteFocusLeft(cell: Element | null, left: boolean): void {
  const root = closestGridRoot(cell);
  if (!root) return;
  leftGrids.delete(root);
  if (!left) return;
  leftGrids.add(root);
  setTimeout(() => leftGrids.delete(root), 0);
}

/** The error of an open editor, visible without a hover: below the cell, so it never covers the input. */
export function InlineCellError({ message }: { message: string }): ReactNode {
  return (
    <span
      ref={placeInlineAlert}
      role="alert"
      className="absolute start-0 top-full z-10 mt-0.5 w-max min-w-full max-w-64 rounded-sm border border-destructive/30 bg-background px-1.5 py-0.5 text-xs text-destructive data-[above]:top-auto data-[above]:bottom-full data-[above]:mt-0 data-[above]:mb-0.5 data-[end]:start-auto data-[end]:end-0"
    >
      {message}
    </span>
  );
}

/**
 * Focuses the active cell imperatively (never scrollIntoView — cells live in the transformed canvas layer) once it becomes active,
 * unless the editor owns focus. errorMessage re-triggers because the tooltip mount remounts the cell div, dropping DOM focus.
 * Returns the editor's focus handler.
 */
export function useCellFocus(cellRef: RefObject<HTMLDivElement | null>, cell: { isActive: boolean; isEditing: boolean; errorMessage: string | null }) {
  const { isActive, isEditing, errorMessage } = cell;
  const focusLeftGridRef = useRef(false);
  // Safari does not focus a pressed button or link, so its press moves the focus to no element
  const pressed = usePressedControl(undefined, isEditing);
  useEffect(() => {
    if (!isEditing) return;
    // focus moving into this grid's detail or a nested grid leaves the grid, like a move outside it
    const outsideGrid = (target: EventTarget | null) => target instanceof Element && !isOwnEvent({ target }, closestGridRoot(cellRef.current)) && !target.closest(gridAttrSelector("cellEditor"));
    const onFocusOut = (event: FocusEvent) => {
      focusLeftGridRef.current = outsideGrid(event.relatedTarget ?? pressed.current);
      noteFocusLeft(cellRef.current, focusLeftGridRef.current);
    };
    document.addEventListener("focusout", onFocusOut, true);
    return () => {
      document.removeEventListener("focusout", onFocusOut, true);
    };
  }, [isEditing, cellRef, pressed]);
  // React delivers a guard's focus late; a stale event must not undo a Tab out
  const onEditorFocus = useCallback((event: ReactFocusEvent<HTMLDivElement>) => {
    if (!isPortaledEvent(event) || event.target !== event.target.ownerDocument.activeElement) return;
    focusLeftGridRef.current = false;
    noteFocusLeft(cellRef.current, false);
  }, [cellRef]);
  // A commit caused by focus moving to a control outside the grid (Tab) must not pull focus back.
  useLayoutEffect(() => {
    const focusLeftGrid = focusLeftGridRef.current;
    focusLeftGridRef.current = false;
    if (!isActive || isEditing || focusLeftGrid || !cellRef.current) return;
    // a seeded active cell must not steal focus on page load, so Tab starts at the page start
    const root = cellRef.current.closest(GRID_ROLE_SELECTOR);
    if (root?.hasAttribute(GRID_ATTR.settled) === false || (root && leftGrids.has(root))) return;
    if (!cellRef.current.contains(cellRef.current.ownerDocument.activeElement) && !keepsFocusOutsideGrid(cellRef.current)) cellRef.current.focus({ preventScroll: true });
  }, [isActive, isEditing, errorMessage, cellRef]);
  return onEditorFocus;
}

type EditSessionInput = { storeApi: ReturnType<typeof useDataGridRawStore>; column: CellColumn; cellType: CellType; value: unknown; isEditing: boolean; editSession: number | undefined };

/** The editor callbacks of one cell: `onChange` and `commit` share the pending value, and an untouched edit closes without validating. */
function useCellEditSession({ storeApi, column, cellType, value, isEditing, editSession }: EditSessionInput) {
  // An editor calls onChange then commit synchronously; commit reads the ref onChange last wrote.
  const pendingValueRef = useRef<unknown>(value);
  // no onChange or commitValue since the edit opened: commit closes without validating or writing, so an app write during the edit stays
  const untouchedRef = useRef(true);
  // the reset runs as the cleanup of the ending session, before the next editor's mount effects, so their onChange stays
  useLayoutEffect(
    () => () => {
      untouchedRef.current = true;
    },
    [isEditing, editSession],
  );
  const internalActions = getInternalActions(storeApi);
  const onChange = useCallback((nextValue: unknown) => {
    pendingValueRef.current = nextValue;
    untouchedRef.current = false;
    internalActions._noteEditDraft(nextValue);
  }, [internalActions]);
  // A sync validate or schema commits at once; the cell type's `validate` applies when the column declares none.
  // the column and cell type reach the render boundary with their row and value types erased
  const asyncValidate = useAsyncValidate(internalActions, column, resolveColumnValidate(column, cellType as CellType | undefined, storeApi.getState().labels), editSession);
  const commit = useCallback(
    (movement?: { dx: number; dy: number }) => (untouchedRef.current ? internalActions._closeCellEdit(movement) : asyncValidate.commit(pendingValueRef.current, movement)),
    [asyncValidate, internalActions],
  );
  const commitValue = useCallback(
    (nextValue: unknown, movement?: { dx: number; dy: number }) => {
      pendingValueRef.current = nextValue;
      untouchedRef.current = false;
      asyncValidate.commit(nextValue, movement);
    },
    [asyncValidate],
  );
  const cancel = useCallback(() => {
    asyncValidate.cancelPending();
    internalActions._cancelEditing("escape");
  }, [internalActions, asyncValidate]);
  const cancelOnError = useCallback(() => {
    asyncValidate.cancelPending();
    internalActions._cancelEditing("error");
  }, [internalActions, asyncValidate]);
  return { onChange, commit, commitValue, cancel, cancelOnError, pending: asyncValidate.pending };
}

type CellContentInput = Pick<DataGridCellProps, "row" | "rowId" | "initialText" | "editSession"> & {
  column: CellColumn;
  cellType: CellType;
  value: unknown;
  viewRowIndex: number;
  isActive: boolean;
  isEditing: boolean;
  isSkeleton: boolean;
  gateThrew: boolean;
  rejectionCount: number;
  cellErrorScope: object | undefined;
  edit: ReturnType<typeof useCellEditSession>;
};

/** The editor, `renderCell`, or the cell type's `Cell`, under a render boundary unless it is a built-in cell; a skeleton block for a hole. */
function cellContentOf(input: CellContentInput): ReactNode {
  const { row, rowId, column, cellType, value, viewRowIndex, isActive, isEditing, edit } = input;
  if (input.isSkeleton) {
    // Static shimmer block (CSS animate-pulse only, no per-frame JS) sized to roughly a text line;
    // one shape covers every column type since there's no real value to shape it around yet.
    return <div className="h-4 w-3/4 motion-safe:animate-pulse rounded-md bg-muted" />;
  }
  let content: ReactNode;
  if (isEditing) {
    const Editor = cellType.Editor;
    content = (
      <EditingCellTypeContext value={cellType}>
      <Editor
        key={input.editSession}
        value={value}
        initialText={input.initialText}
        row={row}
        rowId={rowId}
        columnId={column.id}
        column={column}
        options={column.options}
        onChange={edit.onChange}
        commit={edit.commit}
        commitValue={edit.commitValue}
        cancel={edit.cancel}
        pending={edit.pending}
        rejectionCount={input.rejectionCount}
      />
      </EditingCellTypeContext>
    );
  } else if (column.renderCell) {
    content = <RenderFunction render={column.renderCell} ctx={{ value, row, rowId, columnId: column.id, viewRowIndex: viewRowIndex, column, options: column.options, isActive }} />;
  } else {
    const Cell = cellType.Cell;
    content = <Cell value={value} row={row} rowId={rowId} columnId={column.id} viewRowIndex={viewRowIndex} column={column} options={column.options} isActive={isActive} />;
  }
  if (!input.gateThrew && !isEditing && column.renderCell === undefined && isBuiltInCellType(cellType)) return content;
  return (
    <RenderBoundary scope={input.cellErrorScope} slot={isEditing ? "Editor" : column.renderCell ? "renderCell" : "Cell"} row={row} value={value} column={column} fallback={<CellRenderError />} onError={isEditing ? edit.cancelOnError : undefined}>
      {content}
    </RenderBoundary>
  );
}

type CellClassInput = { isEditing: boolean; opaque: boolean; isSearchMatch: boolean; isPinnedRow: boolean; align: string; isNumberOrDate: boolean; errorMessage: string | null; gridCellClassName: string | undefined; columnCellClassName: string | undefined };

function cellClassOf({ isEditing, opaque, isSearchMatch, isPinnedRow, align, isNumberOrDate, errorMessage, gridCellClassName, columnCellClassName }: CellClassInput): string {
  return cn(
    "relative flex items-center border-b border-border px-2 outline-none",
    // the editing cell does not clip, so the inline error line can leave it
    !isEditing && "overflow-hidden",
    COLUMN_BORDER,
    // Pinned cells sit opaque above the scrolled canvas, so they carry their own hover tint
    // (pre-composited with color-mix). Every other cell stays transparent and shows the row's tint:
    // a hover rule on each cell restyles the whole row on every hover change, which costs a scroll frame.
    opaque && "bg-background [--grid-flash-base:var(--color-background)] group-data-hovered/row:bg-[color-mix(in_srgb,var(--color-muted)_50%,var(--color-background))]",
    // own token, not accent/muted; presets without it fall back to a primary tint stronger than the selection fill.
    isSearchMatch &&
      (opaque
        ? `${SEARCH_MATCH_COLOR} data-[search-match]:bg-[color-mix(in_oklch,var(--grid-search-color)_60%,var(--color-background))] dark:data-[search-match]:bg-[color-mix(in_oklch,var(--grid-search-color)_25%,var(--color-background))]`
        : SEARCH_MATCH_PAINT),
    // Pinned-row bands are opaque too; color-mix() keeps their 30% tint opaque.
    isPinnedRow && "bg-[color-mix(in_oklch,var(--color-muted)_30%,var(--color-background))] font-medium",
    align === "start" && "justify-start text-start",
    align === "center" && "justify-center text-center",
    align === "end" && "justify-end text-end",
    isNumberOrDate && !isEditing && "tabular-nums",
    // A `validate` rejection and a `cellErrors` entry share the shadcn aria-invalid ring, inset; the z-index lifts it above overlays.
    errorMessage && "aria-invalid:ring-3 aria-invalid:ring-inset aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 forced-colors:aria-invalid:outline-2 forced-colors:aria-invalid:-outline-offset-2 forced-colors:aria-invalid:outline-dashed forced-colors:aria-invalid:outline-[CanvasText]",
    errorMessage &&
      (opaque
        ? "aria-invalid:bg-[color-mix(in_oklch,var(--color-destructive)_10%,var(--color-background))] dark:aria-invalid:bg-[color-mix(in_oklch,var(--color-destructive)_15%,var(--color-background))]"
        : "aria-invalid:bg-destructive/10 dark:aria-invalid:bg-destructive/15"),
    gridCellClassName,
    columnCellClassName,
  );
}

/** Renders via the column's cell type (`Cell`/`Editor`), or `column.renderCell` for a display-only override. */
function DataGridCellImpl(props: DataGridCellProps): ReactNode {
  const {
    row,
    viewRowIndex,
    rowId,
    column,
    viewColumnIndex,
    gridReadOnly,
    gridColOffset = 1,
    getCellClassName,
    classNameRevision,
    pinnedRow: isPinnedRow,
    isActive = false,
    isSelected = false,
    isEditing = false,
    initialText,
    editSession,
    editingError = null,
    editingRejectionCount = 0,
    isSearchMatch = false,
    isSkeleton = false,
    isFlashing = false,
    cellError = null,
    tree,
    detail,
  } = props;
  const { interaction, cellErrorScope, cellTypes: cellTypesRegistry } = useDataGridCellContext();
  const gateThrew = use(CellBoundaryContext);
  const coord = useMemo(() => ({ col: viewColumnIndex, row: viewRowIndex }), [viewColumnIndex, viewRowIndex]);
  const storeApi = useDataGridRawStore();
  const { tree: treeFeature, detail: detailFeature } = storeApi.getState();
  const TreeLead = treeFeature?.Lead;
  const DetailToggle = detailFeature?.Toggle;
  const cellRef = useRef<HTMLDivElement | null>(null);
  // A live validation rejection on this cell's edit outranks its persisted `cellError`.
  const errorMessage = isEditing ? (editingError ?? cellError) : cellError;

  const pinned = column.pin;
  // row === undefined marks a lazy-loading hole (skeleton row): never passed to consumer callbacks, which read row fields.
  const columnReadOnly = row === undefined && typeof column.readOnly === "function" ? !column.setValue && !column.accessorKey : isColumnReadOnly(column, row, storeApi.getState());
  const readOnly = isPinnedRow || Boolean(gridReadOnly || columnReadOnly);
  const opaque = pinned || isPinnedRow;

  const style = cellStyleOf({ pinned, viewColumnIndex, gridColOffset, isActive, hasError: Boolean(errorMessage), isFlashing });

  const onEditorFocus = useCellFocus(cellRef, { isActive, isEditing, errorMessage });
  const onControlFocus = useControlFocus(coord);

  // Pinned rows get no handlers. Skeleton cells keep pointerdown (the store's edit paths skip a missing row)
  // but not click and double-click, which would open an editor with nothing to edit.
  // Explicit TData=unknown: the narrowed row type ({} | null) would otherwise drive inference.
  const value = row === undefined ? undefined : callOnce(cellErrorScope, "accessorFn", () => getCellValue<unknown, typeof column>(row, column), () => undefined);

  const onPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => interaction.onCellPointerDown(coord, event),
    [interaction, coord],
  );
  const onClick = useCallback(
    (event: ReactMouseEvent<HTMLDivElement>) => {
      if (isCellEditorEvent(event)) return;
      interaction.onCellClick(coord, event);
      // A tree or detail toggle press opens or closes the row; the consumer never sees it as a cell click.
      if (event.target instanceof Element && event.target.closest(EXPAND_TOGGLE_SELECTOR)) return;
      // A notification next to the select or toggle, read at click time so a new callback re-renders no cell.
      // Skeleton and pinned cells never attach this handler, so `row` and `value` are real.
      const { onCellClick } = storeApi.getState();
      if (onCellClick) callIsolated("onCellClick threw:", () => onCellClick({ value, row, column, rowId, columnId: column.id, viewRowIndex, viewColumnIndex, event: event.nativeEvent }));
    },
    [interaction, coord, storeApi, value, row, column, rowId, viewRowIndex, viewColumnIndex],
  );
  // Notifications read off the store at event time, fired regardless of readOnly and of whatever the gesture also does.
  const onDoubleClick = useCallback(
    (event: ReactMouseEvent<HTMLDivElement>) => {
      if (isEditorEvent(event)) return;
      if (!fromInteractiveContent(event)) interaction.onCellDoubleClick(coord, event);
      const { onCellDoubleClick } = storeApi.getState();
      if (onCellDoubleClick) callIsolated("onCellDoubleClick threw:", () => onCellDoubleClick({ value, row, column, rowId, columnId: column.id, viewRowIndex, viewColumnIndex, event: event.nativeEvent }));
    },
    [interaction, coord, storeApi, value, row, column, rowId, viewRowIndex, viewColumnIndex],
  );
  const onContextMenu = useCallback(
    (event: ReactMouseEvent<HTMLDivElement>) => {
      if (isEditorEvent(event)) return;
      const { onCellContextMenu } = storeApi.getState();
      if (onCellContextMenu) callIsolated("onCellContextMenu threw:", () => onCellContextMenu({ value, row, column, rowId, columnId: column.id, viewRowIndex, viewColumnIndex, event: event.nativeEvent }));
    },
    [storeApi, value, row, column, rowId, viewRowIndex, viewColumnIndex],
  );

  const textFallback: AnyCellType = defaultCellTypes.text;
  const cellType: CellType = cellTypesRegistry[column.type ?? "text"] ?? cellTypesRegistry["text"] ?? textFallback;
  const align = cellType.align ?? "start";
  const isNumberOrDate = cellType.numeric === true;

  // Grid-level hook first, then the column's own override — later cn() args win on conflicting
  // utilities, so a per-column override can still beat a grid-wide default.
  const classNameCtx = { value, row, column, rowId, columnId: column.id, viewRowIndex: viewRowIndex };
  const gridCellClassName = row === undefined ? undefined : getCellClassName?.(classNameCtx, classNameRevision ?? 0);
  const { cellClassName } = column;
  const columnCellClassName =
    typeof cellClassName !== "function"
      ? cellClassName
      : row === undefined
        ? undefined
        : safeClass(cellErrorScope, "cellClassName", () => cellClassName.call(column, classNameCtx));

  const edit = useCellEditSession({ storeApi, column, cellType, value, isEditing, editSession });

  const shown = cellContentOf({ row, rowId, column, cellType, value, viewRowIndex, isActive, isEditing, isSkeleton, gateThrew, initialText, editSession, rejectionCount: editingRejectionCount, cellErrorScope, edit });

  const cell = (
    <div
      ref={cellRef}
      role="gridcell"
      aria-colindex={viewColumnIndex + 1}
      aria-selected={isSelected || undefined}
      aria-busy={isSkeleton || tree?.status === "loading" || undefined}
      aria-invalid={Boolean(errorMessage) || undefined}
      aria-description={errorMessage || undefined}
      aria-expanded={tree?.expanded ?? (detail?.hasDetail ? detail.open : undefined)}
      title={isEditing ? errorMessage || undefined : undefined}
      tabIndex={isPinnedRow || isSkeleton ? undefined : isActive ? 0 : -1}
      data-column-id={column.id}
      data-pinned={pinned || undefined}
      data-grid-pinned-row={isPinnedRow || undefined}
      data-skeleton={isSkeleton || undefined}
      data-readonly={readOnly || undefined}
      data-type={column.type ?? "text"}
      data-active={isActive || undefined}
      data-editing={isEditing || undefined}
      data-search-match={isSearchMatch || undefined}
      data-flash={isFlashing || undefined}
      data-invalid={Boolean(errorMessage) || undefined}
      className={cellClassOf({ isEditing, opaque: Boolean(opaque), isSearchMatch, isPinnedRow: Boolean(isPinnedRow), align, isNumberOrDate, errorMessage, gridCellClassName, columnCellClassName })}
      style={style}
      onPointerDown={isPinnedRow ? undefined : onPointerDown}
      onClick={isPinnedRow || isSkeleton ? undefined : onClick}
      // dblclick opens the editor (startEditing) — pointless on a row with nothing to edit yet,
      // and skipping it avoids the guaranteed no-op round-trip through resolveEditTarget.
      onDoubleClick={isPinnedRow || isSkeleton ? undefined : onDoubleClick}
      onContextMenu={isPinnedRow || isSkeleton ? undefined : onContextMenu}
      onFocus={isEditing ? onEditorFocus : isPinnedRow || isSkeleton ? undefined : onControlFocus}
    >
      {tree && TreeLead && <TreeLead rowId={rowId} tree={tree} value={value} column={column} cellType={cellType} />}
      {detail && !isSkeleton && DetailToggle && <DetailToggle rowId={rowId} detail={detail} value={value} column={column} cellType={cellType} />}
      {isEditing ? (
        shown
      ) : (
        <span
          className={cn(
            "w-full min-w-0 overflow-hidden text-ellipsis whitespace-nowrap",
          )}
        >
          {shown}
        </span>
      )}
      {errorMessage && isEditing && <InlineCellError key={errorMessage} message={errorMessage} />}
    </div>
  );

  // An editing cell cannot be wrapped in the tooltip (the wrap would remount the cell and its editor), so it
  // carries the message in the native `title` instead.
  if (errorMessage && !isEditing) {
    return (
      <Tooltip>
        <TooltipTrigger render={cell} />
        <TooltipContent>{errorMessage}</TooltipContent>
      </Tooltip>
    );
  }
  return cell;
}

/** One body cell. `DataGridPinnedRow` of `data-grid-pinned-rows` reuses it in `pinned` mode. */
// Default shallow compare suffices: `row` and `column` keep stable identity, and the state flags
// are primitives the row derives from its own per-row subscription — so only a cell whose own
// flags changed re-renders, even though the whole row re-rendered to recompute them.
export const DataGridCell = memo(DataGridCellImpl);
