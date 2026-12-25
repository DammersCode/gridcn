"use client";

import { memo, useCallback, useEffect, useRef, type CSSProperties, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { COLUMN_BORDER } from "./columns/column-border";
import { ChevronDown, GripVertical } from "lucide-react";
import { GRID_ATTR } from "./data-attributes";
import { cn } from "@/lib/utils";
import type { AutosizeOptions, HeaderClickBehavior, SortSpec } from "./types";
import { pinnedInsetStyle } from "./columns/pinned-inset-style";
import { useColumnResize } from "./columns/use-column-resize";
import { DataGridSortIndicator, ariaSortFor } from "./columns/sort-indicator";
import type { ColumnReorderState } from "./columns/use-column-reorder";
import type { HeaderFilterRenderer, HeaderMenuRenderer } from "./layout-context";
import type { GridDirection } from "./virtualization/direction";
import { useDataGridCellTypes, useDataGridIsColumnFiltered, useDataGridLabels, useDataGridSelector, type AnyColumnDef } from "./store";
import { offersSetFilter } from "./cell-types/capabilities";
import { warnDevOnce } from "./is-dev";
import { columnHeaderText, columnLabelText as headerLabelText } from "./columns/column-format-helpers";
import { gridAttrSelector } from "./data-attributes";
import { isPivotColumn } from "./store/pivot-view";
import { fromInteractiveContent } from "./interaction/event-ownership";
import { ColumnRenameInput, useColumnRename } from "./columns/column-rename";
import type { CellType } from "./types";

type HeaderButtonContext = { hasHeaderMenu: boolean; hasHeaderFilter: boolean; cellTypes: Record<string, CellType> };

function showsHeaderFilter(column: AnyColumnDef, { hasHeaderFilter, cellTypes }: HeaderButtonContext): boolean {
  return hasHeaderFilter && offersSetFilter(column, cellTypes[column.type ?? "text"]);
}

/** Whether the header of `column` shows a menu trigger or a filter button; with zero rows, such a button is the tab stop of the grid. */
export function hasHeaderButton(column: AnyColumnDef, ctx: HeaderButtonContext): boolean {
  return (ctx.hasHeaderMenu && !isPivotColumn(column)) || showsHeaderFilter(column, ctx);
}
// file-local declaration, so the literal below typechecks in consumers without @types/node
declare const process: { env: { NODE_ENV?: string | undefined } };

const POPUP_SELECTOR = `${gridAttrSelector("headerMenuPopup")}, ${gridAttrSelector("headerFilterPopup")}`;

/** Whether an event bubbled through the React tree out of a header menu or header filter portal. */
function fromPopup(event: { target: EventTarget }): boolean {
  return event.target instanceof Element && event.target.closest(POPUP_SELECTOR) !== null;
}

/** What a {@link HeaderCellRenderer} receives for one column. */
export type HeaderCellRenderCtx = {
  column: AnyColumnDef;
  /** The column's view index (its position among the visible columns). */
  index: number;
  width: number;
  headerClickBehavior: HeaderClickBehavior;
  sortState: readonly SortSpec[];
};

/**
 * Per-column header cell slot, called once per visible column. It returns the CONTENTS of the
 * grid-owned header cell, which keeps its placement, pinned inset, `role`, `aria-colindex`, gestures,
 * and resize handle. The cell's sort, select, and reorder gestures ignore events that start on
 * interactive content (button, link, form control, a widget role such as `role="checkbox"`, `data-grid-control`, contenteditable). `Default` is the built-in contents (label, sort indicator, header menu
 * trigger): return it to keep them, or a custom node to replace them. Pass a stable identity. (The
 * column-level `renderCell` covers body cells — a different slot.)
 */
export type HeaderCellRenderer = (ctx: HeaderCellRenderCtx, Default: ReactNode) => ReactNode;

/** Props for {@link DataGridHeaderCell}. */
export type DataGridHeaderCellProps = {
  column: AnyColumnDef;
  index: number;
  width: number;
  /** The cell touches the frame of the grid, which is then its end line. */
  endsAtFrame?: boolean | undefined;
  gridColOffset: number;
  /** First header row the cell sits in (1-based). Default 1. */
  rowStart?: number | undefined;
  /** Header rows the cell spans, so a column outside a group (or in a shallower one) reaches the bottom row. Default 1. */
  rowSpan?: number | undefined;
  headerClickBehavior: HeaderClickBehavior;
  sortState: readonly SortSpec[];
  resize: {
    enabled: boolean;
    previewColumnWidth: (id: string, width: number) => void;
    cancelColumnResize: (id: string, renderedWidth: number) => void;
    setColumnWidth: (id: string, width: number) => void;
    /** The store's `autosizeColumns` action; double-click on the handle calls it for this column. */
    autosizeColumns: (options?: AutosizeOptions) => void;
    /** Signs the drag delta so the handle always widens toward the inline end — see {@link useColumnResize}. */
    direction: GridDirection;
  };
  reorder: {
    enabled: boolean;
    state: ColumnReorderState | null;
    onPointerDown: (columnId: string, event: ReactPointerEvent<HTMLElement>) => void;
  };
  onSelect: (index: number, event: ReactPointerEvent<HTMLElement>) => void;
  onSort: (columnId: string, options: { additive: boolean }) => void;
  /** Optional per-column header menu slot (root `renderHeaderMenu` prop) — renders a ghost chevron trigger when provided. */
  renderHeaderMenu?: HeaderMenuRenderer | undefined;
  /** Keeps the menu trigger visible without hover or focus. */
  alwaysShowHeaderMenu?: boolean | undefined;
  /** Optional per-column header filter slot (root `renderHeaderFilter` prop) — rendered for columns that offer a set filter. */
  renderHeaderFilter?: HeaderFilterRenderer | undefined;
  /** Replaces the cell's contents; see {@link HeaderCellRenderer}. */
  renderHeaderCell?: HeaderCellRenderer | undefined;
};

/** A stable component around the slot, so a component passed as `renderHeaderFilter` keeps its hooks. */
function HeaderFilterSlot(props: { render: HeaderFilterRenderer; column: AnyColumnDef; index: number }): ReactNode {
  return props.render({ column: props.column, index: props.index });
}

/**
 * One header cell: label + sort indicator, a resize handle at the inline-end edge, and the
 * drag-to-reorder press zone over the label. See {@link import("./columns/use-column-reorder").useColumnReorder}
 * for the full select-vs-reorder disambiguation rule this cell's two pointerdown handlers resolve.
 */
export const DataGridHeaderCell = memo(function DataGridHeaderCell(props: DataGridHeaderCellProps): ReactNode {
  const {
    column,
    index,
    width,
    endsAtFrame,
    gridColOffset,
    rowStart = 1,
    rowSpan = 1,
    headerClickBehavior,
    sortState,
    resize: resizeProps,
    reorder,
    onSelect,
    onSort,
    renderHeaderMenu,
    alwaysShowHeaderMenu = false,
    renderHeaderFilter,
    renderHeaderCell,
  } = props;

  const labels = useDataGridLabels();
  const cellTypes = useDataGridCellTypes();
  const filtered = useDataGridIsColumnFiltered(column.id);
  const viewIsEmpty = useDataGridSelector((s) => s.viewIndex.length === 0);
  const showHeaderFilter = showsHeaderFilter(column, { hasHeaderMenu: Boolean(renderHeaderMenu), hasHeaderFilter: Boolean(renderHeaderFilter), cellTypes });
  const pinned = column.pin;
  const cellRef = useRef<HTMLDivElement | null>(null);
  const columnResizable = resizeProps.enabled && (column.resizable ?? true);

  const resize = useColumnResize({
    column,
    currentWidth: width,
    previewColumnWidth: resizeProps.previewColumnWidth,
    cancelColumnResize: resizeProps.cancelColumnResize,
    setColumnWidth: resizeProps.setColumnWidth,
    autosizeColumns: resizeProps.autosizeColumns,
    direction: resizeProps.direction,
  });

  const style: CSSProperties = {
    gridRowStart: rowStart,
    ...(rowSpan > 1 ? { gridRowEnd: `span ${rowSpan}` } : {}),
    gridColumnStart: index + gridColOffset,
    zIndex: pinned ? 3 : 2,
    ...pinnedInsetStyle(pinned, index),
  };

  const isDragging = reorder.state?.draggingId === column.id;

  const handleLabelPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      // the header menu's popup is a React portal: its events still bubble through the REACT tree
      // (not the DOM tree) up to this handler, so a click on e.g. "Hide column" would otherwise also
      // fire the column-select gesture here — bail out for any event actually targeting the popup.
      if (fromPopup(event) || fromInteractiveContent(event)) return;
      // The press handler selects only in "select" mode, and arms the touch long press in every mode.
      onSelect(index, event);
      if (reorder.enabled) reorder.onPointerDown(column.id, event);
    },
    [onSelect, index, reorder, column.id],
  );

  const rename = useColumnRename(column, !isPivotColumn(column));
  const handleClick = (event: ReactMouseEvent<HTMLElement>) => {
    if (fromPopup(event) || fromInteractiveContent(event)) return;
    if (headerClickBehavior !== "sort" || column.sortable === false) return;
    const additive = event.shiftKey;
    const sort = () => onSort(column.id, { additive });
    if (!rename.holdTitleClick(event, sort)) sort();
  };

  const unnamedNodeHeader = typeof column.header !== "string" && column.headerText === undefined && !columnHeaderText(column);
  useEffect(() => {
    if (process.env.NODE_ENV !== "production" && unnamedNodeHeader) warnDevOnce(`column "${column.id}" has a node header with no plain text; set headerText so menus, export, and assistive technology can name it`);
  }, [unnamedNodeHeader, column.id]);
  const sorted = sortState.some((sort) => sort.columnId === column.id);
  const defaultContent = (
    <>
      {rename.renaming ? <ColumnRenameInput column={column} /> : typeof column.header === "string" ? <span {...(rename.canRename && { [GRID_ATTR.headerTitle]: "" })} className="truncate">{column.header}</span> : column.header}
      {column.sortIndicator !== false && <DataGridSortIndicator columnId={column.id} sortState={sortState} />}
      {showHeaderFilter && renderHeaderFilter && (
        <span
          data-grid-header-filter-slot=""
          className="ms-auto shrink-0 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100 group-data-[filtered]:opacity-100 has-[[data-popup-open]]:opacity-100 pointer-coarse:opacity-100"
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => event.stopPropagation()}
        >
          <HeaderFilterSlot render={renderHeaderFilter} column={column} index={index} />
        </span>
      )}
      {reorder.enabled && (
        <span
          {...{ [GRID_ATTR.columnReorderHandle]: "" }}
          aria-hidden="true"
          className="hidden size-6 shrink-0 touch-none items-center justify-center text-muted-foreground pointer-coarse:flex"
          style={{ touchAction: "none" }}
          onPointerDown={(event) => {
            event.stopPropagation();
            reorder.onPointerDown(column.id, event);
          }}
        >
          <GripVertical className="size-3.5" />
        </span>
      )}
      {renderHeaderMenu &&
        !isPivotColumn(column) &&
        renderHeaderMenu({
          column,
          index,
          trigger: (
            <button
              type="button"
              data-grid-header-menu-trigger=""
              tabIndex={viewIsEmpty && !showHeaderFilter ? 0 : -1}
              aria-label={labels.contextMenu.columnMenuAriaLabel(headerLabelText(column))}
              className={cn("shrink-0 rounded-md p-0.5 text-muted-foreground opacity-0 outline-hidden transition-opacity focus-visible:ring-2 focus-visible:ring-ring/50 hover:bg-accent hover:text-accent-foreground focus:opacity-100 group-hover:opacity-100 pointer-coarse:p-1.5 pointer-coarse:opacity-100", alwaysShowHeaderMenu && "opacity-100", !showHeaderFilter && "ms-auto")}
              onPointerDown={(event) => event.stopPropagation()}
              onClick={(event) => event.stopPropagation()}
            >
              <ChevronDown className="size-3.5" />
            </button>
          ),
        })}
    </>
  );

  return (
    <div
      ref={cellRef}
      role="columnheader"
      aria-colindex={index + 1}
      aria-rowspan={rowSpan > 1 ? rowSpan : undefined}
      aria-label={isPivotColumn(column) ? column.pivotLabel : typeof column.header === "string" ? undefined : headerLabelText(column)}
      // sort state is announced to AT in every click behavior
      aria-sort={column.sortable !== false || sorted ? ariaSortFor(column.id, sortState) : undefined}
      data-column-id={column.id}
      data-pinned={pinned || undefined}
      data-filtered={filtered || undefined}
      data-dragging={isDragging || undefined}
      className={cn(
        "group relative flex items-center border-b border-border bg-muted px-2 font-medium select-none",
        COLUMN_BORDER,
        endsAtFrame && "border-e-0",
        isDragging && "opacity-50",
        // the coarse resize handle is fingertip wide; keep the end controls clear of it
        columnResizable && "pointer-coarse:pe-6",
        column.headerClassName,
      )}
      style={style}
      onPointerDown={handleLabelPointerDown}
      onClick={handleClick}
      onDoubleClick={rename.onDoubleClick}
    >
      {renderHeaderCell && !rename.renaming ? renderHeaderCell({ column, index, width, headerClickBehavior, sortState }, defaultContent) : defaultContent}
      {columnResizable && (
        <div
          data-grid-resize-handle=""
          data-resizing={resize.isResizing || undefined}
          role="presentation"
          className="absolute end-0 top-0 z-10 h-full w-2 cursor-col-resize touch-none pointer-coarse:w-6 after:absolute after:inset-y-1.5 after:end-0.5 after:w-1 after:rounded-full after:bg-primary after:opacity-0 after:transition-opacity hover:after:opacity-60 data-[resizing]:after:opacity-100"
          style={{ touchAction: "none" }}
          onPointerDown={resize.onPointerDown}
          onDoubleClick={resize.onDoubleClick}
          onClick={(event) => event.stopPropagation()}
        />
      )}
    </div>
  );
});
