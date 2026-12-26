"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { ArrowUpDown, GripVertical, Trash2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { ButtonGroup } from "@/components/ui/button-group";
import { Badge } from "@/components/ui/badge";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  useDataGridActions,
  useDataGridAllColumns,
  useDataGridLabels,
  useDataGridSortState,
  useDataGridVisibleColumns,
  type DataGridLabels,
  type DataGridSortLabels,
  type DeepPartialLabels,
  type SortSpec,
} from "@/registry/default/blocks/data-grid/data-grid";
import { withLocalLabels } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { columnLabelText, DropLine, dropEdgeAt, reportCallbackError, useDataGridSelector, type DropEdge } from "@/registry/default/blocks/data-grid/data-grid-sdk";

type SortableModule = typeof import("./sortable");
let sortableModule: SortableModule | null = null;
let sortableLoad: Promise<unknown> | null = null;
let sortableFailed = false;

// @dnd-kit loads after mount instead of with every page that shows the sort button. A failed load reports once for all instances; only the next open loads again.
function loadSortable(): void {
  sortableLoad ??= import("./sortable").then(
    (module) => (sortableModule = module),
    (error: unknown) => {
      sortableLoad = null;
      sortableFailed = true;
      reportCallbackError("the drag code of the sort rows failed to load:", error, "[data-grid-sort-list]");
    },
  );
}

const preloadSortable = () => {
  if (!sortableFailed) loadSortable();
};

const noop = () => {};
// Until @dnd-kit is in, the rows render the same elements without pointer drag; the keys of the drag handle still reorder.
const INERT_SORTABLE: SortableModule = {
  SortableList: ({ children }) => children,
  Sortable: ({ children }) => children({ ref: noop, handleRef: noop, isDragSource: false }),
};

/** Props for {@link DataGridSortList}. */
export type DataGridSortListProps = {
  className?: string | undefined;
  /**
   * Offer every column (including hidden ones) when adding or changing a sort instead of only the
   * visible columns; default false. A sort row on a hidden column always shows that column,
   * whatever this flag says.
   */
  allColumns?: boolean | undefined;
  /** Overrides the strings of the sort list. A key set to `undefined` keeps its default. */
  labels?: DeepPartialLabels<DataGridSortLabels> | undefined;
  /** Classes merged into the parts of every sort row. */
  classNames?: DataGridSortListClassNames | undefined;
};

/** Class slots of {@link DataGridSortList}, merged with `cn` after the built-in classes. */
export type DataGridSortListClassNames = {
  /** The column select trigger of a row. */
  columnTrigger?: string | undefined;
  /** The direction select trigger of a row. */
  directionTrigger?: string | undefined;
};

/** Drag payload of a sort row. */
type SortRowDragData = { index: number; columnId: string };

/** Moves the item at `fromIndex` to `toIndex`, returning a new array (no mutation of `list`). */
function moveItem<T>(list: readonly T[], fromIndex: number, toIndex: number): readonly T[] {
  const next = list.slice();
  const [moved] = next.splice(fromIndex, 1);
  if (moved === undefined) return list;
  next.splice(toIndex, 0, moved);
  return next;
}

type KeyedRow = { columnId: string; key: number };

/** A key per row that moves with its column and stays when the column of a row changes, so no row element is remounted or swaps values. */
function keyRows(previous: readonly KeyedRow[], columnIds: readonly string[]): readonly KeyedRow[] {
  let next = previous.reduce((max, row) => Math.max(max, row.key + 1), 0);
  return columnIds.map((columnId, index) => {
    const replaced = previous[index];
    const key = previous.find((row) => row.columnId === columnId)?.key ?? (replaced && !columnIds.includes(replaced.columnId) ? replaced.key : next++);
    return { columnId, key };
  });
}

/**
 * Popover listing active sorts as one aligned grid row per sort (field select, direction select,
 * trash icon-button, drag handle; footer "Add sort" and "Clear all" (`labels.sort.clearSorts`) buttons), built from this
 * repo's own Base UI components. Reordering uses `@dnd-kit/react`'s
 * sortable primitives (handle-initiated pointer drag; the rows stay in place and a {@link DropLine} shows where the row lands),
 * plus a plain ArrowUp/ArrowDown-on-drag handle fallback that always wins over the library's own keyboard
 * sensor (see {@link SortRow}'s `onKeyDown`). Precedence is array order in `SortSpec[]`; a
 * reorder round-trips through `setSortState` in the new order.
 */
export function DataGridSortList(props: DataGridSortListProps): ReactNode {
  const { className, allColumns = false, labels: localLabels, classNames } = props;
  const actions = useDataGridActions();
  const sorts = useDataGridSortState();
  const visibleColumns = useDataGridVisibleColumns();
  const gridColumns = useDataGridAllColumns();
  const gridLabels = useDataGridLabels();
  const labels = useMemo(() => withLocalLabels(gridLabels, "sort", localLabels), [gridLabels, localLabels]);
  const pivotColumnId = useDataGridSelector((s) => (s.pivot === null ? undefined : s.pivotColumnIds[0]));
  // Under a pivot the pivot column is hidden, and its sort orders the generated columns.
  const pivotColumn = useMemo(() => {
    const column = pivotColumnId === undefined ? undefined : gridColumns.find((c) => c.id === pivotColumnId);
    return column && { ...column, headerText: labels.pivot.sortColumn(columnLabelText(column)) };
  }, [gridColumns, pivotColumnId, labels]);
  const columns = (allColumns ? gridColumns : visibleColumns).filter((c) => c.id !== pivotColumnId);
  const sortableColumns = (pivotColumn ? [...columns, pivotColumn] : columns).filter((c) => c.sortable !== false);
  const sortedColumnIds = useMemo(() => new Set(sorts.map((s) => s.columnId)), [sorts]);

  // The rows stay in place while a row is dragged; the line shows where it lands, and the sort changes once, on drop.
  const [slot, setSlot] = useState<{ fromIndex: number; toIndex: number } | null>(null);
  const rowIds = sorts.map((s) => s.columnId);
  const [keyedRows, setKeyedRows] = useState(() => keyRows([], rowIds));
  if (keyedRows.length !== rowIds.length || keyedRows.some((row, i) => row.columnId !== rowIds[i])) setKeyedRows(keyRows(keyedRows, rowIds));

  const [announcement, setAnnouncement] = useState("");
  const gripRefs = useRef(new Map<string, HTMLButtonElement | null>());
  const addButtonRef = useRef<HTMLButtonElement>(null);
  const pendingFocusColumnIdRef = useRef<string | null>(null);

  // At drag end the browser re-focuses the drag handle and re-centers it, jumping the page; lock root scroll during a drag.
  const rootScrollLockRef = useRef<(() => void) | null>(null);
  const lockRootScroll = useCallback(() => {
    if (rootScrollLockRef.current) return;
    const y = window.scrollY;
    const onScroll = () => {
      if (window.scrollY !== y) window.scrollTo(0, y);
    };
    document.addEventListener("scroll", onScroll, true);
    rootScrollLockRef.current = () => {
      document.removeEventListener("scroll", onScroll, true);
      rootScrollLockRef.current = null;
    };
  }, []);
  const unlockRootScroll = useCallback(() => rootScrollLockRef.current?.(), []);

  // Taken when the popup opens, so a load that lands while it is open never remounts the rows.
  const [dnd, setDnd] = useState(() => sortableModule ?? INERT_SORTABLE);
  useEffect(() => {
    if (sortableModule) return;
    if (typeof requestIdleCallback !== "function") {
      const timer = setTimeout(preloadSortable);
      return () => clearTimeout(timer);
    }
    const idle = requestIdleCallback(preloadSortable);
    return () => cancelIdleCallback(idle);
  }, []);
  const takeSortable = () => {
    setDnd(sortableModule ?? INERT_SORTABLE);
    if (!sortableModule) loadSortable();
  };

  useEffect(() => {
    const pendingId = pendingFocusColumnIdRef.current;
    if (!pendingId) return;
    pendingFocusColumnIdRef.current = null;
    const grip = gripRefs.current.get(pendingId);
    grip?.focus({ preventScroll: true });
    grip?.scrollIntoView({ block: "nearest" });
  }, [sorts]);

  useEffect(() => unlockRootScroll, [unlockRootScroll]);

  const updateSort = useCallback(
    (index: number, next: Partial<SortSpec>) => {
      actions.setSortState(sorts.map((s, i) => (i === index ? { ...s, ...next } : s)));
    },
    [actions, sorts],
  );

  const removeSort = useCallback(
    (index: number) => {
      actions.setSortState(sorts.filter((_, i) => i !== index));
      const nextFocusId = sorts[index + 1]?.columnId ?? sorts[index - 1]?.columnId;
      if (nextFocusId) pendingFocusColumnIdRef.current = nextFocusId;
      else requestAnimationFrame(() => addButtonRef.current?.focus({ preventScroll: true }));
    },
    [actions, sorts],
  );

  const announceMove = useCallback(
    (columnId: string, toIndex: number, total: number) => {
      const column = gridColumns.find((c) => c.id === columnId);
      const label = column ? columnLabelText(column) : columnId;
      setAnnouncement(labels.sort.sortReorderAnnouncement(label, toIndex + 1, total));
    },
    [gridColumns, labels],
  );

  const reorderSorts = useCallback(
    (fromIndex: number, toIndex: number, columnId: string) => {
      if (fromIndex === toIndex) return;
      const next = moveItem(sorts, fromIndex, toIndex);
      actions.setSortState(next);
      pendingFocusColumnIdRef.current = columnId;
      announceMove(columnId, toIndex, next.length);
    },
    [actions, sorts, announceMove],
  );

  const multiSort = useDataGridSelector((s) => s.enableMultiSort !== false);
  const addSort = useCallback(() => {
    const first = sortableColumns.find((c) => !sortedColumnIds.has(c.id));
    if (!first) return;
    actions.setSortState([...sorts, { columnId: first.id, direction: "asc" }]);
    // Without multi-sort the button unmounts, so focus goes to the new row instead of the body.
    if (!multiSort) pendingFocusColumnIdRef.current = first.id;
  }, [actions, multiSort, sortableColumns, sortedColumnIds, sorts]);

  const resetSorting = useCallback(() => {
    actions.setSortState([]);
  }, [actions]);

  const showAddSort = multiSort || sorts.length === 0;
  const canAddSort = sortableColumns.some((c) => !sortedColumnIds.has(c.id));

  return (
    <Popover onOpenChange={(open) => open && takeSortable()}>
      <PopoverTrigger
        render={
          <Button type="button" variant="outline" size="sm" className={cn("relative", className)} aria-label={labels.sort.sortAriaLabel}>
            <ArrowUpDown />
            {labels.sort.sort}
            {sorts.length > 0 && (
              <Badge data-grid-sort-count="" variant="secondary" className="ms-1">
                {labels.grid.number(sorts.length)}
              </Badge>
            )}
          </Button>
        }
      />
      <PopoverContent align="start" className="flex max-h-(--available-height) w-full min-w-95 flex-col gap-3.5 overflow-y-auto p-4">
        <div data-grid-sort-list="" className="flex min-h-0 flex-col gap-3.5">
          <PopoverTitle className="font-medium leading-none text-muted-foreground">{labels.sort.sort}</PopoverTitle>
          {sorts.length === 0 && <p className="text-sm text-muted-foreground">{labels.sort.noSortsApplied}</p>}
          <div aria-live="polite" role="status" className="sr-only">
            {announcement}
          </div>
          {sorts.length > 0 && (
            <dnd.SortableList<SortRowDragData>
              onDragStart={(sourceData) => {
                lockRootScroll();
                if (sourceData) setSlot({ fromIndex: sourceData.index, toIndex: sourceData.index });
              }}
              onDragOver={(sourceData, targetData) => {
                setSlot(sourceData && targetData ? { fromIndex: sourceData.index, toIndex: targetData.index } : null);
              }}
              onDragEnd={(sourceData, targetData, canceled) => {
                unlockRootScroll();
                // dnd-kit calls this in a transition; a sync commit lets a controlled sortState land before the browser paints the old order.
                flushSync(() => {
                  setSlot(null);
                  const columnId = sourceData?.columnId;
                  if (canceled || !columnId || !targetData) return;
                  // by column, so a sort change from outside during the drag never moves the wrong row
                  const fromIndex = sorts.findIndex((s) => s.columnId === columnId);
                  const toIndex = sorts.findIndex((s) => s.columnId === targetData.columnId);
                  if (fromIndex === -1 || toIndex === -1) return;
                  reorderSorts(fromIndex, toIndex, columnId);
                });
              }}
            >
              <div role="list" className="flex max-h-75 min-h-9 flex-col gap-2 overflow-y-auto p-1 supports-[animation-timeline:scroll()]:scroll-fade-y scroll-fade-6 scroll-py-6">
                {keyedRows.map((row, index) => {
                  const sort = sorts.find((s) => s.columnId === row.columnId);
                  if (!sort) return null;
                  const sortIndex = sorts.indexOf(sort);
                  // a column already used by another row is excluded from this row's own options, not from every row.
                  const offered = sortableColumns.filter((c) => c.id === sort.columnId || !sortedColumnIds.has(c.id));
                  const own = gridColumns.find((c) => c.id === sort.columnId);
                  const availableColumns = own && !offered.some((c) => c.id === own.id) ? [...offered, own] : offered;
                  return (
                    <dnd.Sortable key={row.key} id={sort.columnId} index={index} data={{ index, columnId: sort.columnId }}>
                      {(sortable) => (
                        <SortRow
                          sort={sort}
                          index={sortIndex}
                          total={sorts.length}
                          availableColumns={availableColumns}
                          labels={labels}
                          classNames={classNames}
                          sortable={sortable}
                          dropEdge={dropEdgeAt(index, slot)}
                          onUpdate={updateSort}
                          onRemove={removeSort}
                          onArrowReorder={(toIndex) => reorderSorts(sortIndex, toIndex, sort.columnId)}
                          gripRef={(el) => {
                            gripRefs.current.set(sort.columnId, el);
                          }}
                        />
                      )}
                    </dnd.Sortable>
                  );
                })}
              </div>
            </dnd.SortableList>
          )}
          <div className="flex w-full items-center gap-2">
            {showAddSort && (
              <Button type="button" ref={addButtonRef} onClick={addSort} disabled={!canAddSort}>
                {labels.sort.addSort}
              </Button>
            )}
            {sorts.length > 0 && (
              <Button type="button" variant="outline" onClick={resetSorting}>
                {labels.sort.clearSorts}
              </Button>
            )}
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}

type SortableRow = import("./sortable").SortableRow;

type SortRowProps = {
  sort: SortSpec;
  index: number;
  total: number;
  availableColumns: { id: string; header: string | ReactNode; headerText?: string | undefined }[];
  labels: DataGridLabels;
  classNames: DataGridSortListClassNames | undefined;
  sortable: SortableRow;
  dropEdge: DropEdge | undefined;
  onUpdate: (index: number, next: Partial<SortSpec>) => void;
  onRemove: (index: number) => void;
  onArrowReorder: (toIndex: number) => void;
  gripRef: (el: HTMLButtonElement | null) => void;
};

/** One sort row: `sortable` wires pointer-drag reorder via `@dnd-kit/react`; the drag handle's `onKeyDown` implements the ArrowUp/ArrowDown fallback, which always takes precedence over dnd-kit's own keyboard sensor (checked first, `stopPropagation`'d). */
function SortRow(props: SortRowProps): ReactNode {
  const { sort, index, total, availableColumns, labels, classNames, sortable, dropEdge, onUpdate, onRemove, onArrowReorder, gripRef } = props;
  const { ref, handleRef, isDragSource } = sortable;
  const sorted = availableColumns.find((c) => c.id === sort.columnId);
  const columnText = sorted ? columnLabelText(sorted) : sort.columnId;

  const onGripKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLButtonElement>) => {
      if (event.key === "Backspace" || event.key === "Delete") {
        event.preventDefault();
        event.stopPropagation(); // wins over dnd-kit's keyboard sensor regardless of library support
        onRemove(index);
        return;
      }
      if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
      event.preventDefault();
      event.stopPropagation(); // wins over dnd-kit's keyboard sensor regardless of library support
      const target = index + (event.key === "ArrowUp" ? -1 : 1);
      if (target < 0 || target >= total) return;
      onArrowReorder(target);
    },
    [index, total, onArrowReorder, onRemove],
  );

  return (
    <div
      ref={ref}
      data-grid-sort-row=""
      role="listitem"
      className={cn(
        "relative flex items-center gap-1.5 transition-transform motion-reduce:transition-none",
        isDragSource && "z-10 scale-[1.01] opacity-60 shadow-lg",
      )}
    >
      {/* the scrolling list clips a line in the gap past the first or the last row */}
      {dropEdge && <DropLine edge={dropEdge} gap={2} place={(dropEdge === "before" ? index === 0 : index === total - 1) ? "inside" : "center"} />}
      <ButtonGroup className="min-w-0 flex-1">
      <Select
        value={sort.columnId}
        onValueChange={(value) => {
          // Base UI calls setValue(null) when the selected item disappears from the rendered items.
          if (value === null) return;
          onUpdate(index, { columnId: value });
        }}
      >
        <SelectTrigger className={cn("h-8 data-[size=default]:h-8 min-w-32 flex-1 bg-muted dark:bg-muted dark:hover:bg-muted/80", classNames?.columnTrigger)} aria-label={labels.sort.columnAriaLabel} title={columnText}>
          {/* explicit label lookup: SelectValue only resolves a mounted SelectItem's label, which
              the popup content isn't until first opened — this control's own trigger text must be
              correct on first render (no open required), same rationale as the filter menu's group select. */}
          <SelectValue className="truncate">{() => columnText}</SelectValue>
        </SelectTrigger>
        <SelectContent role="dialog" aria-label={labels.sort.columnAriaLabel}>
          {availableColumns.map((c) => (
            <SelectItem key={c.id} value={c.id}>
              {columnLabelText(c)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Select
        value={sort.direction}
        onValueChange={(value) => {
          if (value !== "asc" && value !== "desc") return;
          onUpdate(index, { direction: value });
        }}
      >
        <SelectTrigger className={cn("h-8 data-[size=default]:h-8 min-w-24 flex-[0_1_auto] bg-muted dark:bg-muted dark:hover:bg-muted/80", classNames?.directionTrigger)} aria-label={labels.sort.directionAriaLabel}>
          {/* explicit label lookup, same rationale as the column select above. */}
          {/* every row reserves the wider direction, so the rows line up */}
          <span className="grid min-w-0 grid-cols-[minmax(0,max-content)] justify-items-start *:col-start-1 *:row-start-1">
            {[labels.sort.ascending, labels.sort.descending].map((word, key) => (
            <span key={key} aria-hidden="true" data-word={word} className="invisible h-0 whitespace-nowrap before:content-[attr(data-word)]" />
          ))}
            <SelectValue className="max-w-full truncate">{(value: SortSpec["direction"]) => (value === "desc" ? labels.sort.descending : labels.sort.ascending)}</SelectValue>
          </span>
        </SelectTrigger>
        <SelectContent role="dialog" aria-label={labels.sort.directionAriaLabel}>
          <SelectItem value="asc">{labels.sort.ascending}</SelectItem>
          <SelectItem value="desc">{labels.sort.descending}</SelectItem>
        </SelectContent>
      </Select>
      <Button type="button" variant="outline" size="icon" className="size-8 shrink-0" aria-label={labels.sort.removeSortAriaLabel} onClick={() => onRemove(index)}>
        <Trash2 />
      </Button>
      </ButtonGroup>
      <Button
        type="button"
        variant="outline"
        size="icon"
        ref={(el) => {
          handleRef(el);
          gripRef(el);
        }}
        className={cn("size-8 shrink-0 cursor-grab touch-none", isDragSource && "cursor-grabbing")}
        aria-label={labels.sort.reorderSortAriaLabel}
        // prevent native mousedown focus: Chromium re-centers the focused drag handle in the viewport mid-drag and the page jumps
        onMouseDown={(e) => e.preventDefault()}
        onKeyDown={onGripKeyDown}
      >
        <GripVertical />
      </Button>
    </div>
  );
}
