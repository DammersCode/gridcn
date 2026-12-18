"use client";

import { memo, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { GripVertical } from "lucide-react";
import { cn } from "@/lib/utils";
import { COLUMN_BORDER } from "../columns/column-border";
import { Checkbox } from "@/components/ui/checkbox";
import type { RowMarkersMode } from "../types";
import { GRID_LAYER } from "../layers";
import { gridAttrSelector } from "../data-attributes";
import { useDataGridCellContext, type MarkerCellRenderCtx, type MarkerCellRenderer } from "../layout-context";
import { isReorderMarkerMode, markerContent } from "./marker-width";
import { useDataGridRawStore } from "../store";
import { RenderBoundary } from "./render-boundary";
import { rowMoveBlockText, type HandleMoveBlock } from "../store/row-moves";

const REORDER_HANDLE_PROPS = { "data-grid-reorder-handle": "", style: { touchAction: "none" } } as const;

/** Props for {@link DataGridMarkerCell}. */
export type DataGridMarkerCellProps = {
  mode: RowMarkersMode;
  viewRowIndex: number;
  /** The row's stable id; a placeholder id on an unloaded (lazy) hole. */
  rowId: string;
  /** Number/rest zone of the cell: resolves the plain/shift/ctrl click-select gesture and starts a row-range drag. */
  onPointerDown: (viewRowIndex: number, event: ReactPointerEvent<HTMLDivElement>) => void;
  /** Arms the same row-range drag from a press on the checkbox glyph itself, without pre-empting its own click->toggle. */
  onCheckboxPointerDown: (viewRowIndex: number, event: ReactPointerEvent<HTMLElement>) => void;
  /** Arms the row-reorder drag from a press on the drag handle zone; a stable callback from the body's useRowReorder instance. */
  onReorderPointerDown: (viewRowIndex: number, event: ReactPointerEvent<HTMLElement>) => void;
  /** Custom marker renderer from the root; replaces the built-in number, checkbox, and drag handle content. */
  renderMarker?: MarkerCellRenderer | undefined;
  /** True while this row is the reorder-drag source (dims the marker, like the column reorder does to its header cell). */
  isReorderDragging: boolean;
  /** Why a row move does nothing now: the drag handle shows disabled with the matching label as its tooltip. */
  moveBlock?: HandleMoveBlock | null | undefined;
  /** The row object `renderMarker` receives; undefined without `renderMarker` and for an unloaded (lazy) row. */
  row?: unknown;
  /** The row's index in `data` that `renderMarker` receives; -1 without `renderMarker`. */
  dataRowIndex?: number | undefined;
  /** The report scope of a `renderMarker` throw; undefined lets it reach the app. */
  cellErrorScope?: object | undefined;
  /** The number the row shows; default `viewRowIndex + 1`. A grouped grid passes the position inside the innermost group, and a tree the position among the siblings. The checkbox name always uses `viewRowIndex + 1`. */
  rowNumber?: number | undefined;
  /** The row accepts a check; the built-in checkbox is disabled otherwise. */
  selectable: boolean;
  /** The rows channel holds this row. */
  checked: boolean;
  /** A tree parent under `checkSubtree` with a partly checked subtree. */
  mixed: boolean;
  /** A cell range covers this row. */
  inCellRange: boolean;
  /** A cell range or a selected column covers a cell of this row. */
  cellSelected: boolean;
};

type CustomMarkerProps = { renderMarker: MarkerCellRenderer; ctx: Omit<MarkerCellRenderCtx, "reorderHandleProps">; ownHandle: ReactNode; handleProps: NonNullable<MarkerCellRenderCtx["reorderHandleProps"]> };

/** The `renderMarker` content as its own component, after the built-in drag handle unless the renderer reads `reorderHandleProps`. */
function CustomMarker({ renderMarker, ctx, ownHandle, handleProps }: CustomMarkerProps): ReactNode {
  // the compiler would cache the renderMarker call on its inputs and skip the hooks inside it on a state change
  "use no memo";
  const handleRead = { current: false };
  const markerCtx = { ...ctx } as MarkerCellRenderCtx; // reorderHandleProps is defined on the copy next, completing the marker context
  Object.defineProperty(markerCtx, "reorderHandleProps", {
    enumerable: true,
    get() {
      handleRead.current = true;
      return ownHandle ? handleProps : undefined;
    },
  });
  const content = renderMarker(markerCtx);
  return (
    <>
      {!handleRead.current && ownHandle}
      {content}
    </>
  );
}

/**
 * The marker column's per-row cell: row number (modes whose content includes number), a row-select
 * checkbox (content includes checkbox), both with the number hidden on hover/selected via
 * group-hover (content 'both'), and — for the `reorder` family — a drag handle that drags the row
 * to a new position on top of the suffix's content. Always pinned-left
 * at grid track 1 with a fixed zero offset (nothing pins before it) — outside the data column's
 * aria-colindex space (see {@link DataGridMarkerHeader} for why it carries no `aria-colindex`).
 *
 * Hit registration is zone-based so the press location — not later pointer movement — decides the
 * gesture: the checkbox glyph is a pure row-select toggle/range, the drag handle zone (reorder family, a
 * fixed 20px column at the inline start, the whole cell for pure `reorder`) is the only zone that
 * arms the row-reorder drag and never changes the selection, and the number/rest of the cell is
 * the plain row-select surface.
 */
export const DataGridMarkerCell = memo(function DataGridMarkerCell(props: DataGridMarkerCellProps): ReactNode {
  const { mode, viewRowIndex, rowId, row, dataRowIndex = -1, onPointerDown, onCheckboxPointerDown, onReorderPointerDown, renderMarker, isReorderDragging, cellErrorScope, selectable, checked: isRowChannelSelected, mixed: isMixed, inCellRange, cellSelected: isCellSelected } = props;
  const rowNumber = props.rowNumber === undefined ? viewRowIndex + 1 : props.rowNumber;
  const storeApi = useDataGridRawStore();
  const { labels } = useDataGridCellContext();
  // chrome (wrapper tint/data-row-selected) keeps the rows-or-range union; the built-in checkbox shows the checked rows only
  const isSelected = isRowChannelSelected || inCellRange;

  const style: CSSProperties = {
    gridColumnStart: 1,
    position: "relative",
    insetInlineStart: "var(--grid-scroll-left, 0px)",
    // every cell is position:relative, so DOM order decides paint order among them — the
    // marker is FIRST in the row, so without this it paints under every scrolled data cell.
    zIndex: GRID_LAYER.markerCell,
  };

  const content = markerContent(mode);
  const showNumber = content === "number" || content === "both";
  const showCheckbox = content === "checkbox" || content === "both";
  // the drag handle renders (and the grab cursor + reorder aria-label apply) only in the reorder family
  // — plain modes keep the marker a pure row-select surface.
  const showGrip = isReorderMarkerMode(mode);
  const swapOnHover = content === "both";
  const moveBlockText = props.moveBlock ? rowMoveBlockText(labels, props.moveBlock) : undefined;
  // a disabled handle lets a touch swipe scroll the grid
  const handleProps = moveBlockText === undefined ? REORDER_HANDLE_PROPS : { "data-grid-reorder-handle": "" as const, style: {}, "aria-disabled": true as const, title: moveBlockText };

  const ownHandle = (
    <span
      {...handleProps}
      aria-hidden="true"
      className={cn(
        "flex h-full items-center justify-center text-muted-foreground select-none",
        renderMarker || showNumber || showCheckbox ? "w-5 shrink-0" : "flex-1",
        moveBlockText !== undefined ? "cursor-not-allowed opacity-50" : isReorderDragging ? "touch-none cursor-grabbing" : "touch-none cursor-grab",
      )}
    >
      <GripVertical className="size-3.5" />
    </span>
  );

  const builtIn = (showNumber || showCheckbox) && (
    <span className={cn("flex h-full items-center justify-center", showGrip ? "min-w-0 flex-1" : "flex-1")}>
      {showCheckbox && (
        <Checkbox
          data-grid-marker-checkbox=""
          className={cn(
            // the default 12px-wide ::after hit extension would overlap the neighbouring drag handle zone
            "after:inset-x-0",
            showGrip && "cursor-pointer",
            // the checkbox is a span, so the `disabled:` variant of the base style never matches
            "data-disabled:cursor-not-allowed data-disabled:opacity-50",
            swapOnHover && "hidden group-hover:flex data-checked:flex",
            (isRowChannelSelected || isMixed) && "flex",
          )}
          checked={isRowChannelSelected}
          disabled={!selectable}
          indeterminate={isMixed}
          tabIndex={-1}
          onCheckedChange={(checked, details) => {
            // a pointer Shift press already extended the range in onCheckboxPointerDown
            if (details.event instanceof MouseEvent && details.event.shiftKey && details.event.detail > 0) return;
            storeApi.getState().actions.setRowChecked(rowId, checked === true);
          }}
          // a stationary press toggles via onCheckedChange; a press that drags to another row selects a range and its click is swallowed.
          onPointerDown={(event) => onCheckboxPointerDown(viewRowIndex, event)}
          aria-label={labels.markers.selectRow(viewRowIndex + 1)}
        />
      )}
      {showNumber && (
        <span
          data-grid-marker-number=""
          className={cn(
            "select-none text-xs tabular-nums text-muted-foreground",
            showGrip && "cursor-default",
            swapOnHover && "group-hover:hidden",
            swapOnHover && (isRowChannelSelected || isMixed) && "hidden",
          )}
        >
          {labels.grid.number(rowNumber)}
        </span>
      )}
    </span>
  );

  return (
    <div
      role="gridcell"
      data-grid-marker-cell=""
      data-row-selected={isSelected || undefined}
      data-dragging={isReorderDragging || undefined}
      aria-label={showGrip ? labels.markers.reorderRow(rowNumber) : undefined}
      className={cn(
        "group flex items-center border-b border-border bg-background",
        COLUMN_BORDER,
        // Opaque over scrolled content: srgb color-mix() pre-composites the row hover and selection tints exactly as the translucent layers do.
        "group-data-hovered/row:bg-[color-mix(in_srgb,var(--color-muted)_50%,var(--color-background))]",
        isSelected && "bg-[color-mix(in_srgb,var(--color-primary)_10%,var(--color-background))] group-data-hovered/row:bg-[color-mix(in_srgb,var(--color-primary)_10%,color-mix(in_srgb,var(--color-muted)_50%,var(--color-background)))]",
        !showGrip && "justify-center",
        isReorderDragging && "opacity-50",
      )}
      style={style}
      onPointerDown={(event) => {
        // Zone routing: the press location decides the gesture, not later pointer movement.
        const target = event.target instanceof Element ? event.target : null;
        if (target?.closest(gridAttrSelector("markerCheckbox"))) {
          // the checkbox glyph's own onPointerDown (below) already ran for this press: additive
          // toggle on a stationary click, row-range drag on move. Running the wrapper's exclusive
          // selectRow here too would clobber an existing multi-row selection.
          return;
        }
        if (showGrip && (content === "none" || target?.closest(gridAttrSelector("reorderHandle")))) {
          // drag handle zone: arms the reorder drag only; the press never touches the selection
          onReorderPointerDown(viewRowIndex, event);
          return;
        }
        // the number (reorder family) / rest of the cell (plain modes): the plain row-select
        // surface — range drag, never reorder
        onPointerDown(viewRowIndex, event);
      }}
    >
      {renderMarker ? (
        <RenderBoundary
          scope={cellErrorScope}
          slot="renderMarker"
          row={rowId}
          value={isRowChannelSelected}
          column={isCellSelected}
          fallback={
            <>
              {showGrip && ownHandle}
              {builtIn}
            </>
          }
        >
          <CustomMarker renderMarker={renderMarker} ctx={{ rowId, row, viewRowIndex, dataRowIndex, isChecked: isRowChannelSelected, isRowChannelSelected, isMixed, isCellSelected, isSelectable: selectable }} ownHandle={showGrip ? ownHandle : null} handleProps={handleProps} />
        </RenderBoundary>
      ) : (
        <>
          {showGrip && ownHandle}
          {builtIn}
        </>
      )}
    </div>
  );
});

/** The marker cell of a group row: empty, with no checkbox and no gesture, since a group row is never checked or moved. */
export function DataGridGroupMarkerCell(): ReactNode {
  return (
    <div
      role="gridcell"
      data-grid-marker-cell=""
      className={cn("border-b border-border bg-[color-mix(in_srgb,var(--color-muted)_40%,var(--color-background))]", COLUMN_BORDER)}
      style={{ gridColumnStart: 1, position: "relative", insetInlineStart: "var(--grid-scroll-left, 0px)", zIndex: GRID_LAYER.markerCell }}
    />
  );
}
