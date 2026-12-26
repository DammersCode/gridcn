"use client";

import { useCallback, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode, type Ref } from "react";
import { Eraser, Filter, FolderPlus, GripVertical, Plus, Trash2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { ButtonGroup } from "@/components/ui/button-group";
import { Badge } from "@/components/ui/badge";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  useDataGridActions,
  useDataGridAllColumns,
  useDataGridCellTypes,
  useDataGridFilterState,
  useDataGridVisibleColumns,
  type AnyColumnDef,
  type DataGridLabels,
  type FilterGroup,
  type FilterNode,
  type FilterOperator,
  type FilterSpec,
  type GridErrorEvent,
} from "@/registry/default/blocks/data-grid/data-grid";
import {
  MAX_FILTER_GROUP_DEPTH,
  DropLine,
  columnLabelText,
  dropEdgeAt,
  forEachFilterSpec,
  hasBlankOperand,
  isFilterGroup,
  operatorsForColumnType,
  resolveCustomFilterOperators,
  reportCallbackError,
  resolveFilterOperators,
  useDataGridSelector,
  useDataGridStoreApi,
  type DropEdge,
} from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { appendChild, locateNode, moveSibling, oppositeJoin, removeNode, updateNode, withNot } from "./filter-tree-edit";
import { emptyValueFor, operatorHasValue, operatorLabel, type CustomOperators } from "./operators-for-column-type";

import { DataGridFilterValueInput } from "./filter-value-input";
import { revealFocusVisible } from "./toolbar";
import { useToolbarLabels } from "./toolbar-labels";

/** The filters that narrow the rows; a row still waiting for its value does not count. */
function activeFilterCount(filters: readonly FilterNode[]): number {
  let count = 0;
  forEachFilterSpec(filters, (spec) => (count += hasBlankOperand(spec) ? 0 : 1));
  return count;
}

/** The id the store gives every filter node; a node without one is a store bug. */
function assignedId(node: FilterNode): string {
  if (node.filterId === undefined) throw new RangeError("[data-grid-toolbar] a filter node has no filterId");
  return node.filterId;
}

const NO_CUSTOM_OPERATORS: CustomOperators = new Map();

type SortableModule = typeof import("./sortable");
type SortableRow = import("./sortable").SortableRow;
let sortableModule: SortableModule | null = null;
let sortableLoad: Promise<unknown> | null = null;
let sortableFailed = false;

// @dnd-kit loads after mount instead of with every page that shows the toolbar. A failed load reports once for all instances; only the next open loads again.
function loadSortable(): void {
  sortableLoad ??= import("./sortable").then(
    (module) => (sortableModule = module),
    (error: unknown) => {
      sortableLoad = null;
      sortableFailed = true;
      reportCallbackError("the drag code of the filter rows failed to load:", error, "[data-grid-toolbar]");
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

/** Props for {@link DataGridFilterMenu}. */
export type DataGridFilterMenuProps = {
  className?: string | undefined;
  /**
   * Offer every column (including hidden ones) in the field select instead of only the visible
   * columns; default false. A filter row on a hidden column always shows that column, whatever
   * this flag says.
   */
  allColumns?: boolean | undefined;
  /** Receives a failed `fetchFilterValues` request of a value list as a `filter-values-load-failed` event, in place of the grid's `onError`. */
  onError?: ((event: GridErrorEvent) => void) | undefined;
  /** Classes merged into the parts of every filter row. */
  classNames?: DataGridFilterMenuClassNames | undefined;
};

/** Class slots of {@link DataGridFilterMenu}, merged with `cn` after the built-in classes. */
export type DataGridFilterMenuClassNames = {
  /** The column select trigger of a row. */
  columnTrigger?: string | undefined;
  /** The operator select trigger of a row. */
  operatorTrigger?: string | undefined;
  /** The wrapper around the value input of a row. */
  valueInput?: string | undefined;
  /** The cell before a row or group that holds "Where" or its list's join. */
  joinLabel?: string | undefined;
};

/** Drag payload of a filter row or group. */
type FilterRowDragData = { index: number; filterId: string };

/** What a row or group needs from the menu root. */
type FilterMenuContext = {
  /** Every grid column: a row resolves its own column here, offered or not. */
  allColumns: readonly AnyColumnDef[];
  filterableColumns: readonly AnyColumnDef[];
  operatorsFor: (column: AnyColumnDef | undefined) => readonly FilterOperator[];
  customFor: (column: AnyColumnDef | undefined) => CustomOperators;
  /** The column labels the picker offers or a row uses, and the operator labels the rows use: each trigger reserves the widest, so the rows line up. */
  usedLabels: UsedLabels;
  classNames: DataGridFilterMenuClassNames;
  labels: DataGridLabels;
  onUpdate: (filterId: string, next: Partial<FilterSpec>) => void;
  /** The join of the top-level list. */
  rootJoin: FilterGroup["join"];
  /** A `parentId` of `undefined` sets the top-level join. */
  onJoinChange: (parentId: string | undefined, join: FilterGroup["join"]) => void;
  /** Negates or restores a group by id. */
  onNotChange: (groupId: string, not: boolean) => void;
  onRemove: (filterId: string) => void;
  onAddFilter: (parent: FilterGroup | undefined) => void;
  onAddGroup: (parent: FilterGroup | undefined) => void;
  onReorder: (parentId: string | undefined, fromIndex: number, toIndex: number, filterId: string) => void;
  gripRef: (filterId: string, el: HTMLButtonElement | null) => void;
  lockRootScroll: () => void;
  unlockRootScroll: () => void;
  onError: DataGridFilterMenuProps["onError"];
};

/**
 * Popover listing the filter tree. The top level is a list of rows and groups joined by `filterJoin`; a
 * group is a bordered box with its own rows; in every list the second row shows an "And"/"Or" select
 * that sets the join of the whole list, and later rows show that join as text. Every row and group has a drag handle and a trash
 * icon-button; a row adds a field select, an operator select, and a typed value input. The title row
 * holds "Add filter", "Add group" (a group nests one more group at most), and "Clear all". Built from this repo's own
 * Base UI components. Reordering uses `@dnd-kit/react`'s sortable primitives (handle-initiated
 * pointer drag with a lifted-row overlay feel via `isDragSource` and a landing line at the target
 * slot), plus a plain ArrowUp/ArrowDown-on-drag handle fallback that always wins over the library's
 * own keyboard sensor (see `gripKeyDown`). Nodes are keyed by `filterId` (stable identity independent of
 * array position) since multiple rows on the same column are allowed and meaningful; a reorder moves
 * a node among its siblings only and persists through `setFilterState`.
 */
/** Focus target that no filter row owns: the pending-focus effect falls back to the Add button. */
const ADD_BUTTON_FOCUS = "add-button";

/** The filter menu of the toolbar: it adds, edits, and removes the filters of the grid. */
export function DataGridFilterMenu(props: DataGridFilterMenuProps): ReactNode {
  const { className, allColumns = false, onError, classNames = {} } = props;
  const actions = useDataGridActions();
  const storeApi = useDataGridStoreApi();
  const filters = useDataGridFilterState();
  const rootJoin = useDataGridSelector((s) => s.filterJoin);
  const visibleColumns = useDataGridVisibleColumns();
  const gridColumns = useDataGridAllColumns();
  const columns = allColumns ? gridColumns : visibleColumns;
  const labels = useToolbarLabels();
  const cellTypes = useDataGridCellTypes();
  const filterableColumns = columns.filter((c) => c.filterable !== false);
  const activeCount = activeFilterCount(filters);

  // per-column operator list: the column's filter.operators > the cell type's declared operators > the name-based type default
  const clientFiltering = useDataGridSelector((s) => s.filterMode !== "server");
  const operatorsFor = useCallback(
    (column: AnyColumnDef | undefined): readonly FilterOperator[] => {
      if (!column) return operatorsForColumnType(undefined);
      const cellType = column.type ? cellTypes[column.type] : undefined;
      const operators = resolveFilterOperators(column, cellType);
      if (!clientFiltering) return operators;
      // A custom operator without `match` cannot narrow rows on the client.
      const custom = resolveCustomFilterOperators(column, cellType);
      return operators.filter((operator) => {
        const entry = custom.get(operator);
        return !entry || entry.match !== undefined;
      });
    },
    [cellTypes, clientFiltering],
  );

  const customFor = useCallback(
    (column: AnyColumnDef | undefined): CustomOperators => (column ? resolveCustomFilterOperators(column, column.type ? cellTypes[column.type] : undefined) : NO_CUSTOM_OPERATORS),
    [cellTypes],
  );

  const [announcement, setAnnouncement] = useState("");
  const gripRefs = useRef(new Map<string, HTMLButtonElement | null>());
  const addButtonRef = useRef<HTMLButtonElement>(null);
  const pendingFocusFilterIdRef = useRef<string | null>(null);
  const idsBeforeAddRef = useRef<Set<string> | null>(null);

  // At drag end the browser re-focuses the drag handle and re-centers it, which jumps the page.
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
  const draggingRef = useRef(false);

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
    const before = idsBeforeAddRef.current;
    if (!before) return;
    idsBeforeAddRef.current = null;
    let added: string | undefined;
    forEachFilterSpec(filters, (f) => {
      if (added === undefined && f.filterId && !before.has(f.filterId)) added = f.filterId;
    });
    const row = added === undefined ? null : gripRefs.current.get(added)?.closest("[data-grid-filter-row]");
    row?.querySelector<HTMLElement>('[role="combobox"]')?.focus({ preventScroll: true });
  }, [filters]);

  useEffect(() => {
    const pendingId = pendingFocusFilterIdRef.current;
    if (!pendingId) return;
    pendingFocusFilterIdRef.current = null;
    (gripRefs.current.get(pendingId) ?? addButtonRef.current)?.focus({ preventScroll: true });
  }, [filters]);

  const releaseDragRafRef = useRef(0);
  useEffect(
    () => () => {
      unlockRootScroll();
      cancelAnimationFrame(releaseDragRafRef.current);
    },
    [unlockRootScroll],
  );

  const rememberFilterIds = () => {
    const ids = new Set<string>();
    forEachFilterSpec(latest(), (f) => f.filterId && ids.add(f.filterId));
    idsBeforeAddRef.current = ids;
  };

  const newRow = (): FilterSpec | undefined => {
    const first = filterableColumns[0];
    if (!first) return undefined;
    const operator = operatorsFor(first)[0]; // empty when the column declares no operators
    if (!operator) return undefined;
    return { columnId: first.id, operator, value: emptyValueFor(operator, customFor(first)) };
  };

  const reorderAnnouncement = (next: readonly FilterNode[], filterId: string, toIndex: number): string | undefined => {
    const at = locateNode(next, filterId);
    const moved = at?.siblings[at.index];
    if (!at || !moved) return undefined;
    let label: string;
    if (isFilterGroup(moved)) label = labels.toolbar.filterGroupName;
    else {
      const column = gridColumns.find((c) => c.id === moved.columnId);
      label = column ? columnLabelText(column) : moved.columnId;
    }
    return labels.toolbar.filterReorderAnnouncement(label, toIndex + 1, at.siblings.length);
  };

  // Handlers read the live tree: a debounced value commit from an older render must not overwrite a newer edit.
  const latest = () => storeApi.getState().filterState;

  const context: FilterMenuContext = {
    onError,
    allColumns: gridColumns,
    filterableColumns,
    operatorsFor,
    customFor,
    usedLabels: usedLabels(filters, filterableColumns, gridColumns, labels.filterOperators, customFor),
    classNames,
    labels,
    onUpdate: (filterId, next) => actions.setFilterState(updateNode(latest(), filterId, (node) => (isFilterGroup(node) ? node : { ...node, ...next }))),
    rootJoin,
    onNotChange: (groupId, not) => actions.setFilterState(updateNode(latest(), groupId, (node) => (isFilterGroup(node) ? withNot(node, not) : node))),
    onJoinChange: (parentId, join) => (parentId === undefined ? actions.setFilterJoin(join) : actions.setFilterState(updateNode(latest(), parentId, (node) => (isFilterGroup(node) ? { ...node, join } : node)))),
    onRemove: (filterId) => {
      const current = latest();
      const at = locateNode(current, filterId);
      actions.setFilterState(removeNode(current, filterId));
      // focus follows deletion: a sibling's drag handle, else the Add button.
      // A sole row takes its group with it: walk up to the first level that keeps a sibling.
      let near = at;
      while (near && near.siblings.length === 1 && near.parentId) near = locateNode(current, near.parentId);
      const nextFocusId = near && (near.siblings[near.index + 1]?.filterId ?? near.siblings[near.index - 1]?.filterId);
      if (nextFocusId) pendingFocusFilterIdRef.current = nextFocusId;
      else pendingFocusFilterIdRef.current = ADD_BUTTON_FOCUS;
    },
    onAddFilter: (parent) => {
      const row = newRow();
      if (row) rememberFilterIds();
      if (row) actions.setFilterState(appendChild(latest(), parent?.filterId, row));
    },
    onAddGroup: (parent) => {
      const row = newRow();
      if (row) rememberFilterIds();
      if (row) actions.setFilterState(appendChild(latest(), parent?.filterId, { join: oppositeJoin(parent, rootJoin), filters: [row] }));
    },
    onReorder: (parentId, fromIndex, toIndex, filterId) => {
      if (fromIndex === toIndex) return;
      const next = moveSibling(latest(), parentId, fromIndex, toIndex);
      actions.setFilterState(next);
      pendingFocusFilterIdRef.current = filterId;
      setAnnouncement(reorderAnnouncement(next, filterId, toIndex) ?? "");
    },
    gripRef: (filterId, el) => {
      gripRefs.current.set(filterId, el);
    },
    lockRootScroll: () => {
      draggingRef.current = true;
      lockRootScroll();
    },
    unlockRootScroll: () => {
      // Escape cancels the drag; the popover must see it as still dragging, or it closes with the cancel.
      releaseDragRafRef.current = requestAnimationFrame(() => (draggingRef.current = false));
      unlockRootScroll();
    },
  };

  const noColumns = filterableColumns.length === 0;

  return (
    <Popover
      onOpenChange={(open, details) => {
        if (open) draggingRef.current = false;
        if (open) takeSortable();
        if (details.reason === "escape-key" && draggingRef.current) details.cancel();
      }}
    >
      <PopoverTrigger
        render={
          <Button type="button" variant="outline" size="sm" className={cn("relative", className)} aria-label={labels.toolbar.filterAriaLabel}>
            <Filter />
            {labels.toolbar.filter}
            {activeCount > 0 && (
              <Badge data-grid-filter-count="" variant="secondary" className="ms-1">
                {labels.grid.number(activeCount)}
              </Badge>
            )}
          </Button>
        }
      />
      <PopoverContent align="start" className="flex max-h-(--available-height) w-max min-w-[min(26.25rem,calc(100vw-2rem))] max-w-[calc(100vw-2rem)] flex-col gap-3.5 overflow-y-auto p-4">
        <div data-grid-filter-menu="" className="flex min-h-0 flex-col gap-3.5">
          <div className="@container flex items-center justify-between gap-2">
            <PopoverTitle className="leading-none text-muted-foreground">{labels.toolbar.filter}</PopoverTitle>
            <ButtonGroup>
              <MenuAction label={labels.toolbar.addFilter} text={labels.toolbar.addFilterShort} icon={<Plus />} buttonRef={addButtonRef} onClick={() => context.onAddFilter(undefined)} disabled={noColumns} />
              <MenuAction label={labels.toolbar.addFilterGroup} text={labels.toolbar.addFilterGroupShort} icon={<FolderPlus />} onClick={() => context.onAddGroup(undefined)} disabled={noColumns} />
              {filters.length > 0 && <MenuAction label={labels.toolbar.clearFilters} text={labels.toolbar.clearFiltersShort} icon={<Eraser />} onClick={() => actions.setFilterState([])} />}
            </ButtonGroup>
          </div>
          {filters.length === 0 && <p className="text-sm text-muted-foreground">{labels.toolbar.noFiltersApplied}</p>}
          <div aria-live="polite" role="status" className="sr-only">
            {announcement}
          </div>
          {filters.length > 0 && (
            <div className="max-h-75 min-h-9 overflow-y-auto supports-[animation-timeline:scroll()]:scroll-fade-y scroll-fade-6 scroll-py-6">
              {/* at sm+ no row shrinks below its content, so a deep group scrolls sideways; the scroll padding keeps a focus ring off the fade */}
              <div className="overflow-x-auto supports-[animation-timeline:scroll()]:scroll-fade-x scroll-fade-6 scroll-px-7" onFocus={revealFocusVisible}>
                <FilterList dnd={dnd} nodes={filters} parent={undefined} depth={0} path="" ctx={context} className="sm:min-w-min" />
              </div>
            </div>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}

type MenuActionProps = { label: string; text: string; icon: ReactNode; onClick: () => void; disabled?: boolean | undefined; buttonRef?: Ref<HTMLButtonElement> | undefined };

/** A title-row action: icon and short text. The text hides in a narrow row; the tooltip and aria-label carry the full label. */
function MenuAction(props: MenuActionProps): ReactNode {
  const { label, text, icon, onClick, disabled, buttonRef } = props;
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button type="button" ref={buttonRef} variant="outline" size="sm" aria-label={label} onClick={onClick} disabled={disabled}>
            {icon}
            <span className="@max-sm:sr-only">{text}</span>
          </Button>
        }
      />
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

type FilterListProps = {
  dnd: SortableModule;
  nodes: readonly FilterNode[];
  /** The group that owns the list; undefined for the top level, which joins by `ctx.rootJoin`. */
  parent: FilterGroup | undefined;
  /** Group levels above this list: 0 for the top level. */
  depth: number;
  /** Dotted 1-based group numbers from the top level to this list; "" for the top level. */
  path: string;
  ctx: FilterMenuContext;
  className?: string | undefined;
};

type DragSlot = { fromIndex: number; toIndex: number };

/** One sibling list with its own drag context, so a drag never leaves its level. */
function FilterList(props: FilterListProps): ReactNode {
  const { dnd, nodes, parent, depth, path, ctx, className } = props;
  const join: FilterGroup["join"] = (parent?.join ?? ctx.rootJoin) === "or" ? "or" : "and";
  const parentId = parent?.filterId;
  const [slot, setSlot] = useState<DragSlot | null>(null);
  return (
    <dnd.SortableList<FilterRowDragData>
      onDragStart={(sourceData) => {
        ctx.lockRootScroll();
        const fromIndex = sourceData?.index;
        if (fromIndex !== undefined) setSlot({ fromIndex, toIndex: fromIndex });
      }}
      onDragOver={(sourceData, targetData) => {
        const fromIndex = sourceData?.index;
        const toIndex = targetData?.index;
        setSlot(fromIndex === undefined || toIndex === undefined ? null : { fromIndex, toIndex });
      }}
      onDragEnd={(sourceData, targetData, canceled) => {
        ctx.unlockRootScroll();
        setSlot(null);
        if (canceled) return;
        const fromIndex = sourceData?.index;
        const toIndex = targetData?.index;
        const filterId = sourceData?.filterId;
        if (fromIndex === undefined || toIndex === undefined || !filterId) return;
        ctx.onReorder(parentId, fromIndex, toIndex, filterId);
      }}
    >
      <div role="list" className={cn("flex flex-col gap-2 p-1", className)}>
        {nodes.map((node, index) => {
          const position = { index, total: nodes.length, parentId, join, path, dropEdge: dropEdgeAt(index, slot), ctx };
          const filterId = assignedId(node);
          const ordinal = nodes.slice(0, index + 1).filter(isFilterGroup).length;
          const groupPath = path ? `${path}.${ordinal}` : String(ordinal);
          return (
            <dnd.Sortable key={filterId} id={filterId} index={index} data={{ index, filterId }}>
              {(sortable) => (isFilterGroup(node) ? <FilterGroupBox dnd={dnd} sortable={sortable} group={node} depth={depth + 1} groupPath={groupPath} {...position} /> : <FilterRow sortable={sortable} filter={node} {...position} />)}
            </dnd.Sortable>
          );
        })}
      </div>
    </dnd.SortableList>
  );
}

/** The first cell of a row or group: "Where" on the first; the second holds the select that sets the list's join; later ones show that join as text. */
function ConnectorCell(props: { index: number; join: FilterGroup["join"]; parentId: string | undefined; path: string; ctx: FilterMenuContext }): ReactNode {
  const { index, join, parentId, path, ctx } = props;
  const { labels } = ctx;
  const items = [
    { value: "and", label: labels.toolbar.filterConnectorAnd },
    { value: "or", label: labels.toolbar.filterConnectorOr },
  ];
  const connector =
    index === 1 ? (
      <Select
        items={items}
        value={join}
        onValueChange={(value) => {
          if (value !== "and" && value !== "or") return;
          ctx.onJoinChange(parentId, value);
        }}
      >
        <SelectTrigger className="h-8 w-full data-[size=default]:h-8" aria-label={labels.toolbar.filterGroupJoinAriaLabel(index + 1, path)}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent role="dialog" aria-label={labels.toolbar.filterGroupJoinAriaLabel(index + 1, path)}>
          {items.map((item) => (
            <SelectItem key={item.value} value={item.value}>
              {item.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    ) : undefined;
  const text = index === 0 ? labels.toolbar.filterWhere : join === "or" ? labels.toolbar.filterConnectorOr : labels.toolbar.filterConnectorAnd;
  return (
    <div data-grid-filter-connector="" className={cn("grid h-8 w-auto min-w-18 shrink-0 items-center justify-items-start *:col-start-1 *:row-start-1", parentId !== undefined && "max-sm:w-full", ctx.classNames.joinLabel)}>
      {/* every cell reserves the widest of the three words, so the rows line up in any language */}
      {[labels.toolbar.filterWhere, labels.toolbar.filterConnectorAnd, labels.toolbar.filterConnectorOr].map((word, key) => (
        <span key={key} aria-hidden="true" data-word={word} className="invisible h-0 pr-8 pl-2.5 text-sm whitespace-nowrap before:content-[attr(data-word)]" />
      ))}
      {/* the transparent border and padding start the text where the select starts its own */}
      {connector ?? <span className="border-s border-transparent ps-2.5 text-sm text-muted-foreground">{text}</span>}
    </div>
  );
}

type NodePosition = { index: number; total: number; parentId: string | undefined; join: FilterGroup["join"]; path: string; dropEdge: DropEdge | undefined; ctx: FilterMenuContext };

/** The keydown of a drag handle: ArrowUp/ArrowDown and Backspace/Delete win over dnd-kit's own keyboard sensor. */
function gripKeyDown(filterId: string, position: NodePosition) {
  const { index, total, parentId, ctx } = position;
  return (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (event.key === "Backspace" || event.key === "Delete") {
      event.preventDefault();
      event.stopPropagation(); // wins over dnd-kit's keyboard sensor regardless of library support
      ctx.onRemove(filterId);
      return;
    }
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    event.preventDefault();
    event.stopPropagation(); // wins over dnd-kit's keyboard sensor regardless of library support
    const target = index + (event.key === "ArrowUp" ? -1 : 1);
    if (target < 0 || target >= total) return;
    ctx.onReorder(parentId, index, target, filterId);
  };
}

type GripButtonProps = {
  label: string;
  isDragSource: boolean;
  handleRef: (el: HTMLButtonElement | null) => void;
  gripRef: (el: HTMLButtonElement | null) => void;
  onKeyDown: (event: ReactKeyboardEvent<HTMLButtonElement>) => void;
  className?: string | undefined;
};

function GripButton(props: GripButtonProps): ReactNode {
  const { label, isDragSource, handleRef, gripRef, onKeyDown, className } = props;
  return (
    <Button
      type="button"
      variant="outline"
      size="icon"
      ref={(el) => {
        handleRef(el);
        gripRef(el);
      }}
      className={cn("size-8 shrink-0 cursor-grab touch-none", isDragSource && "cursor-grabbing", className)}
      aria-label={label}
      // prevent native mousedown focus: Chromium re-centers the focused drag handle in the viewport mid-drag and the page jumps
      onMouseDown={(e) => e.preventDefault()}
      onKeyDown={onKeyDown}
    >
      <GripVertical />
    </Button>
  );
}

type FilterGroupBoxProps = NodePosition & { dnd: SortableModule; sortable: SortableRow; group: FilterGroup; depth: number; groupPath: string };

/** A bordered group with its own rows and footer. The top margin of the buttons is the box border, its padding and the list padding, so they line up with the first row. */
function FilterGroupBox(props: FilterGroupBoxProps): ReactNode {
  const { dnd, sortable, group, index, join, parentId, path, groupPath, dropEdge, depth, ctx } = props;
  const { labels } = ctx;
  const filterId = assignedId(group);
  const { ref, handleRef, isDragSource } = sortable;
  const onGripKeyDown = gripKeyDown(filterId, props);
  const children = Array.isArray(group.filters) ? group.filters : [];
  const noColumns = ctx.filterableColumns.length === 0;

  return (
    <div
      ref={ref}
      data-grid-filter-group=""
      role="listitem"
      className={cn("relative flex items-start gap-1.5 transition-transform motion-reduce:transition-none max-sm:flex-wrap max-sm:[&>[data-grid-filter-connector]]:w-full", isDragSource && "z-10 scale-[1.01] opacity-60 shadow-lg")}
    >
      {dropEdge && <DropLine edge={dropEdge} gap={2} place={(dropEdge === "before" ? index === 0 : index === props.total - 1) ? "inside" : "center"} data-grid-filter-drop-indicator="" />}
      <ConnectorCell index={index} join={join} parentId={parentId} path={path} ctx={ctx} />
      <div className="flex flex-1 flex-col gap-2 rounded-md border p-2 max-sm:min-w-0">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span data-grid-filter-group-summary="" className="flex-1 basis-40 text-xs text-muted-foreground">
            {group.not === true ? (group.join === "or" ? labels.toolbar.filterGroupNone : labels.toolbar.filterGroupNotAll) : group.join === "or" ? labels.toolbar.filterGroupAny : labels.toolbar.filterGroupAll}
          </span>
          <ButtonGroup data-grid-filter-group-header="" className="shrink-0">
            <Button type="button" variant={group.not === true ? "secondary" : "outline"} size="sm" aria-pressed={group.not === true} title={labels.toolbar.filterGroupNotAriaLabel} aria-label={labels.toolbar.filterGroupNotAriaLabel} onClick={() => ctx.onNotChange(filterId, group.not !== true)}>
              {labels.toolbar.filterGroupNot}
            </Button>
          <Button type="button" variant="outline" size="icon-sm" title={labels.toolbar.addFilter} aria-label={labels.toolbar.addFilter} onClick={() => ctx.onAddFilter(group)} disabled={noColumns}>
            <Plus />
          </Button>
          {depth < MAX_FILTER_GROUP_DEPTH && (
            <Button type="button" variant="outline" size="icon-sm" title={labels.toolbar.addFilterGroup} aria-label={labels.toolbar.addFilterGroup} onClick={() => ctx.onAddGroup(group)} disabled={noColumns}>
              <FolderPlus />
            </Button>
          )}
          <Button type="button" variant="outline" size="icon-sm" title={labels.toolbar.removeFilterGroupAriaLabel} aria-label={labels.toolbar.removeFilterGroupAriaLabel} onClick={() => ctx.onRemove(filterId)}>
            <Trash2 />
          </Button>
        </ButtonGroup>
        </div>
        <FilterList dnd={dnd} nodes={children} parent={group} depth={depth} path={groupPath} ctx={ctx} />
      </div>
      <GripButton label={labels.toolbar.reorderFilterAriaLabel} isDragSource={isDragSource} handleRef={handleRef} gripRef={(el) => ctx.gripRef(filterId, el)} onKeyDown={onGripKeyDown} />
    </div>
  );
}

const SEGMENT_TRIGGER = "h-8 data-[size=default]:h-8 flex-[0_1_auto] max-sm:min-w-0 bg-muted dark:bg-muted dark:hover:bg-muted/80 max-sm:flex-[1_1_50%]";

type UsedLabels = { columns: readonly string[]; operators: readonly string[] };

function usedLabels(filters: readonly FilterNode[], offered: readonly AnyColumnDef[], columns: readonly AnyColumnDef[], names: Parameters<typeof operatorLabel>[1], customFor: (column: AnyColumnDef | undefined) => CustomOperators): UsedLabels {
  const columnLabels = new Set(offered.map(columnLabelText));
  const operatorLabels = new Set<string>();
  forEachFilterSpec(filters, (spec) => {
    const column = columns.find((c) => c.id === spec.columnId);
    columnLabels.add(column ? columnLabelText(column) : spec.columnId);
    operatorLabels.add(operatorLabel(spec.operator, names, customFor(column)));
  });
  return { columns: [...columnLabels], operators: [...operatorLabels] };
}

/** The selected label over invisible copies of `words`: the trigger is as wide as the widest word. */
function WidestValue(props: { words: readonly string[]; className?: string | undefined }): ReactNode {
  return (
    <span className={cn("grid grid-cols-[minmax(0,max-content)] justify-items-start max-sm:min-w-0 sm:grid-cols-[max-content] *:col-start-1 *:row-start-1", props.className)}>
      {props.words.map((word, key) => (
        <span key={key} aria-hidden="true" data-word={word} className="invisible h-0 whitespace-nowrap before:content-[attr(data-word)]" />
      ))}
      <SelectValue className="max-w-full truncate" />
    </span>
  );
}
// Value inputs sit in a wrapper: they inherit its square corners and drop the left border so the divider is the neighbour's border.
const VALUE_SEGMENT =
  "flex min-w-0 flex-1 sm:min-w-28 sm:basis-28 sm:has-[input~input]:min-w-56 [&>*]:min-w-0 [&>*]:flex-1 [&_:is(input,button)]:rounded-[inherit] [&_:is(input,button)]:border-s-0 max-sm:basis-[calc(100%-2rem)] max-sm:rounded-es-md! max-sm:[&_:is(input,button)]:border-s max-sm:[&_:is(input,button)]:border-t-0";

type FilterRowProps = NodePosition & { sortable: SortableRow; filter: FilterSpec };

/** One filter row: a field select, an operator select, a typed value input, a trash button, and a drag handle. */
function FilterRow(props: FilterRowProps): ReactNode {
  const { sortable, filter, index, join, parentId, path, dropEdge, ctx } = props;
  const { labels, allColumns, filterableColumns, operatorsFor, customFor } = ctx;
  const filterId = assignedId(filter);
  const column = allColumns.find((c) => c.id === filter.columnId);
  const rowColumns = column && !filterableColumns.includes(column) ? [...filterableColumns, column] : filterableColumns;
  const operators = operatorsFor(column);
  const custom = customFor(column);
  const columnItems = rowColumns.map((c) => ({ value: c.id, label: columnLabelText(c) }));
  const shownOperators = operators.includes(filter.operator) ? operators : [filter.operator, ...operators];
  const operatorItems = shownOperators.map((op) => ({ value: op, label: operatorLabel(op, labels.filterOperators, custom) }));
  const { ref, handleRef, isDragSource } = sortable;
  const onGripKeyDown = gripKeyDown(filterId, props);

  return (
    <div
      ref={ref}
      data-grid-filter-row=""
      role="listitem"
      className={cn(
        "relative flex items-start gap-1.5 transition-transform motion-reduce:transition-none",
        parentId !== undefined && "max-sm:flex-wrap",
        isDragSource && "z-10 scale-[1.01] opacity-60 shadow-lg",
      )}
    >
      {dropEdge && <DropLine edge={dropEdge} gap={2} place={(dropEdge === "before" ? index === 0 : index === props.total - 1) ? "inside" : "center"} data-grid-filter-drop-indicator="" />}
      <ConnectorCell index={index} join={join} parentId={parentId} path={path} ctx={ctx} />
      <ButtonGroup data-grid-filter-segments="" className="flex-1 max-sm:min-w-0 max-sm:flex-wrap">
      <Select
        items={columnItems}
        value={filter.columnId}
        onValueChange={(value) => {
          if (value === null) return;
          const nextColumn = allColumns.find((c) => c.id === value);
          const nextOperators = operatorsFor(nextColumn);
          const nextOperator = nextOperators.includes(filter.operator) ? filter.operator : (nextOperators[0] ?? filter.operator);
          ctx.onUpdate(filterId, { columnId: value, operator: nextOperator, value: emptyValueFor(nextOperator, customFor(nextColumn)) });
        }}
      >
        <SelectTrigger className={cn(SEGMENT_TRIGGER, "max-sm:rounded-es-none sm:max-w-56 sm:shrink-0", parentId === undefined ? "sm:min-w-32" : "sm:min-w-28", ctx.classNames.columnTrigger)} aria-label={labels.toolbar.filterColumnAriaLabel} title={columnItems.find((item) => item.value === filter.columnId)?.label}>
          {/* a long label truncates at the trigger's max width */}
          <WidestValue words={ctx.usedLabels.columns} className="min-w-0 sm:grid-cols-[minmax(0,max-content)]" />
        </SelectTrigger>
        <SelectContent role="dialog" aria-label={labels.toolbar.filterColumnAriaLabel} className="w-max max-w-(--available-width) min-w-(--anchor-width)">
          {rowColumns.map((c) => (
            <SelectItem key={c.id} value={c.id} className="*:whitespace-normal">
              {columnLabelText(c)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Select
        items={operatorItems}
        value={filter.operator}
        onValueChange={(value) => {
          if (value === null) return;
          const nextOperator: FilterOperator = value;
          // each operator family has its own value shape; reset rather than carry a mismatched one
          ctx.onUpdate(filterId, { operator: nextOperator, value: emptyValueFor(nextOperator, custom) });
        }}
      >
        <SelectTrigger className={cn(SEGMENT_TRIGGER, "max-sm:rounded-se-md! sm:min-w-24", ctx.classNames.operatorTrigger)} aria-label={labels.toolbar.filterOperatorAriaLabel} title={operatorItems.find((item) => item.value === filter.operator)?.label}>
          <WidestValue words={ctx.usedLabels.operators} />
        </SelectTrigger>
        <SelectContent role="dialog" aria-label={labels.toolbar.filterOperatorAriaLabel} className="w-max max-w-(--available-width) min-w-(--anchor-width)">
          {shownOperators.map((op) => (
            <SelectItem key={op} value={op} className="*:whitespace-normal">
              {operatorLabel(op, labels.filterOperators, custom)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <div data-grid-filter-value="" className={cn(VALUE_SEGMENT, ctx.classNames.valueInput)}>
        {operatorHasValue(filter.operator, custom) ? (
          <DataGridFilterValueInput column={column} operator={filter.operator} value={filter.value} onValueChange={(value) => ctx.onUpdate(filterId, { value })} onError={ctx.onError} />
        ) : (
          <div className="h-8 w-full border border-input" />
        )}
      </div>
      <Button type="button" variant="outline" size="icon" className="size-8 shrink-0 max-sm:rounded-se-none max-sm:border-t-0" aria-label={labels.toolbar.removeFilterAriaLabel} onClick={() => ctx.onRemove(filterId)}>
        <Trash2 />
      </Button>
      </ButtonGroup>
      <GripButton label={labels.toolbar.reorderFilterAriaLabel} isDragSource={isDragSource} handleRef={handleRef} gripRef={(el) => ctx.gripRef(filterId, el)} onKeyDown={onGripKeyDown} />
    </div>
  );
}
