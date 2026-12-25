import type { RefObject } from "react";
import type { StoreApi } from "zustand/vanilla";
import { viewIndex, viewIndexes, type ViewCoord, type GridSelection, type CellType, type GridAction, type GridCommandCtx, type Keymap } from "../types";
import type { AnyColumnDef, RowActionName } from "../store/types";
import { getCellValue } from "../columns/column-helpers";
import { safeHref } from "../cell-types/safe-href";
import { getFocusCell, type DataGridActions, type DataGridStoreState } from "../store";
import { GRID_ATTR, gridAttrSelector } from "../data-attributes";
import { isRowRangeLive, selectionIsCursorOnly } from "../selection/row-range-gesture";
import { offersSetFilter } from "../cell-types/capabilities";
import { callIsolated, callOnce } from "../store/write-ack";
import { warnDev } from "../is-dev";
import { allRowsSelectedState } from "../store/hooks";
import { apiHandleOf } from "../store/api";
import { getInternalActions } from "../store/internal-actions";
import { fullViewOf, holeRowId } from "../store/compute";
import { selectableColumnNear } from "../store/group-positions";
import { reportRowActionSkipped } from "../store/row-action-skip";
import { COLUMN_WIDTH_STEP, shownColumnWidth } from "../columns/column-step";
import { columnStepMove } from "../columns/column-groups";
import { rowOperationTargets } from "../store/row-operation-targets";
import { isReorderMarkerMode } from "../rows/marker-width";
import { dataIndexAt, groupIndexAt } from "../store/view-rows";
import { isPivotColumn, pivotCellAt } from "../store/pivot-view";
import { columnLabelText } from "../columns/column-format-helpers";
import { nextAnnouncement } from "../store/announcements";
import { retryServerTreeParent, treeRowHeldOpen } from "../store/feature-slots";
import { viewShapeOf } from "../store/view-shape";
import { offersHierarchyAction } from "./event-ownership";
import type { RowGeometry } from "../virtualization/row-geometry";
import type { InteractionLayout } from "./pointer-geometry";
import { isBlankColumn } from "../store/blank-columns";
import { hasBlankRows, isSpareRow, layoutGeometryOf } from "../store/spare-row-view";
// file-local declaration, so the literal below typechecks in consumers without @types/node
declare const process: { env: { NODE_ENV?: string | undefined } };

const warnedMissingTriggers = new WeakMap<object, Set<string>>();

function warnMissingTriggerOnce(storeApi: object, slotProp: string, message: string): void {
  const warned = warnedMissingTriggers.get(storeApi) ?? new Set<string>();
  warnedMissingTriggers.set(storeApi, warned);
  if (warned.has(slotProp)) return;
  warned.add(slotProp);
  warnDev(message);
}

/** The ctx of a command's `run` and `when`, built from the live store. */
export function commandCtxOf(storeApi: StoreApi<DataGridStoreState>): GridCommandCtx {
  const state = storeApi.getState();
  const coord = state.activeCell;
  const dataRowIndex = coord === null ? undefined : dataIndexAt(state, coord.row);
  const row = dataRowIndex === undefined ? undefined : state.data[dataRowIndex];
  const cell =
    coord === null
      ? null
      : {
          // Every view rebuild clamps the cursor, so an unresolved row id stays a defensive fallback.
          rowId: dataRowIndex === undefined ? "" : row === undefined ? holeRowId(dataRowIndex) : state.getRowId(row, dataRowIndex),
          columnId: state.visibleColumns[coord.col]?.id ?? "",
        };
  return { api: apiHandleOf<unknown>(storeApi), cell, viewRowIndex: coord?.row ?? null, viewColumnIndex: coord?.col ?? null, row, readOnly: state.readOnly };
}

/** The arguments of one {@link dispatchGridAction} call. */
export type GridActionDispatch = {
  action: keyof Keymap;
  actions: DataGridActions;
  storeApi: StoreApi<DataGridStoreState>;
  scrollRef: RefObject<HTMLElement | null>;
  scrollCellIntoView: (coord: ViewCoord) => void;
  /** The printable seed char for `typeToReplace`, when the trigger was a printable key; undefined otherwise. */
  triggerKey?: string | undefined;
  preventDefault: () => void;
  /** The column of the focused header button; the column menu and filter actions use it instead of the active cell. */
  headerColumnId?: string | undefined;
  /** Holds the pending animation frame of a deferred action so the caller can cancel it on unmount. */
  pendingFrameRef?: RefObject<number | null> | undefined;
  /** The header and pinned bands that a page step leaves out of the viewport; none when omitted. */
  layout?: Pick<InteractionLayout, "dataRowTop" | "pinnedBottomHeight"> | undefined;
  /** The caller already asked the command's `when`, and it did not decline. */
  whenAsked?: boolean | undefined;
};

/** One dispatch: its arguments and the store state it started from. */
type Dispatch = GridActionDispatch & { state: DataGridStoreState; rowCount: number; colCount: number; pageInset: number };

type Column = DataGridStoreState["visibleColumns"][number];

const ORIGIN: ViewCoord = { col: 0, row: 0 };

const targetColumnIndex = ({ state, headerColumnId }: Dispatch): number =>
  headerColumnId === undefined ? (state.activeCell?.col ?? -1) : state.visibleColumns.findIndex((column) => column.id === headerColumnId);

function announceColumn({ storeApi }: Dispatch, kind: "columnMoved" | "columnResized", count: number, column: Parameters<typeof columnLabelText>[0]): void {
  storeApi.setState((s) => ({ liveAnnouncement: nextAnnouncement(s.liveAnnouncement, kind, count, false, columnLabelText(column)) }));
}

function runRowOperation({ state, storeApi }: Dispatch, name: RowActionName, run: (rows: number[], rowIds: readonly string[]) => void, { checkedWins = false } = {}): void {
  // a move keeps acting on the checked rows alone, also while a cell click would clear them (until-click)
  const targets = rowOperationTargets(checkedWins ? { ...state, checkedRowsLifetime: "until-cleared" } : state, state.activeCell?.row);
  if (targets.reason) getInternalActions(storeApi)._skipRowAction(name, targets.reason);
  else if (targets.rows.length > 0 || targets.rowIds?.length) run(targets.rows, targets.rowIds ?? []);
}

function moveAndScroll({ storeApi, scrollCellIntoView }: Dispatch, delta: { dx: number; dy: number }, opts?: { extend?: boolean | undefined; retain?: boolean | undefined }): void {
  getInternalActions(storeApi)._moveActiveCell(delta, opts);
  // extend keeps activeCell pinned at the anchor — scroll the growing selection's edge instead.
  const next = getFocusCell(storeApi.getState());
  if (next) scrollCellIntoView(next);
}

/** Moves the checked row range edge (and the active cell) to the row `targetOf` names for the current edge; false when no row range gesture is waiting for a key step. */
function stepCheckedRows(d: Dispatch, targetOf: (edge: number) => number): boolean {
  const s = d.storeApi.getState();
  const gesture = s.rowRangeGesture;
  if (!s.enableRowSelection || !s.enableRangeSelection || !isRowRangeLive(gesture, s.selection, s.viewIndex)) return false;
  if (gesture.current !== s.selection.current || !selectionIsCursorOnly(s.selection)) return false;
  const target = Math.max(0, Math.min(targetOf(gesture.edge), s.viewIndex.length - 1));
  getInternalActions(d.storeApi)._checkRowRangeAt(target);
  moveAndScroll(d, { dx: 0, dy: target - (s.activeCell?.row ?? 0) }, { retain: true });
  return true;
}

/** `target` in a blank column, or moved off an action column to the nearest selectable column, searched away from `fromCol` first; null when no column is selectable. */
function selectableTarget(state: DataGridStoreState, target: ViewCoord, fromCol: number): ViewCoord | null {
  if (isBlankColumn(state, target.col)) return target;
  const col = selectableColumnNear(state.visibleColumns, target.col, fromCol);
  return col === -1 ? null : col === target.col ? target : { ...target, col };
}

function jumpAndScroll({ state, actions, scrollCellIntoView }: Dispatch, direction: JumpDirection, opts?: { extend?: boolean | undefined }): void {
  const active = (opts?.extend ? getFocusCell(state) : state.activeCell) ?? ORIGIN;
  const target = selectableTarget(state, jumpToDataBoundary(state, active, direction), active.col);
  if (target === null) return;
  if (opts?.extend) actions.extendToAt(target);
  else actions.selectCellAt(target);
  scrollCellIntoView(target);
}

function selectAndScroll({ state, actions, scrollCellIntoView }: Dispatch, to: ViewCoord): void {
  const target = selectableTarget(state, to, (state.activeCell ?? ORIGIN).col);
  if (target === null) return;
  actions.selectCellAt(target);
  scrollCellIntoView(target);
}

function extendAndScroll({ state, actions, storeApi, scrollCellIntoView }: Dispatch, to: ViewCoord): void {
  const target = selectableTarget(state, to, (getFocusCell(state) ?? ORIGIN).col);
  if (target === null) return;
  actions.extendToAt(target);
  const focus = getFocusCell(storeApi.getState());
  if (focus) scrollCellIntoView(focus);
}

/** Clicks the header trigger the `trigger` attribute marks; a virtualized-out header gets two frames to render, then a dev warning names the slot prop. */
function openActiveColumnTrigger(d: Dispatch, trigger: { attr: "headerMenuTrigger" | "headerFilterTrigger"; label: string; slotProp: string }, offered: (column: Column) => boolean = () => true): void {
  const { state, scrollRef, headerColumnId, pendingFrameRef } = d;
  d.preventDefault();
  const active = state.activeCell;
  const column = headerColumnId !== undefined ? state.visibleColumns.find((candidate) => candidate.id === headerColumnId) : active && state.visibleColumns[active.col];
  if (!column || !offered(column)) return;
  const findTrigger = () => scrollRef.current?.querySelector<HTMLElement>(`[data-column-id="${CSS.escape(column.id)}"] ${gridAttrSelector(trigger.attr)}`);
  const open = (element: HTMLElement) => {
    element.setAttribute(GRID_ATTR.keyboardOpen, "");
    element.click();
    element.removeAttribute(GRID_ATTR.keyboardOpen);
  };
  if (headerColumnId === undefined && active) d.scrollCellIntoView(active);
  const mounted = findTrigger();
  if (mounted) return open(mounted);
  // the header is virtualized out until the scroll lands and a frame renders it
  const retry = () => {
    if (!scrollRef.current) return;
    const element = findTrigger();
    if (element) open(element);
    else if (process.env.NODE_ENV !== "production") warnMissingTriggerOnce(d.storeApi, trigger.slotProp, `${d.action} found no ${trigger.label} for "${column.id}"; wire ${trigger.slotProp} to enable it`);
  };
  const frame = requestAnimationFrame(() => {
    const second = requestAnimationFrame(retry);
    if (pendingFrameRef) pendingFrameRef.current = second;
  });
  if (pendingFrameRef) pendingFrameRef.current = frame;
}

/** Runs the command named like `action`; true when it ran, or when it declined during an edit (the editor owns the built-in keys then). */
function runCommand(d: Dispatch): boolean {
  // A command name shadowing a built-in action wins unless its `when` declines; callers check the command's scope.
  const command = d.state.commands?.[d.action];
  if (!command) return false;
  const ctx = commandCtxOf(d.storeApi);
  if (d.whenAsked || command.when?.(ctx) !== false) {
    d.preventDefault();
    callIsolated("a command threw:", () => command.run(ctx));
    return true;
  }
  return Boolean(d.state.editing);
}

function sortTargetColumn(d: Dispatch, additive: boolean): void {
  d.preventDefault();
  const column = d.state.visibleColumns[targetColumnIndex(d)];
  if (!column || column.sortable === false || isPivotColumn(column)) return;
  if (additive) d.actions.toggleSort(column.id, { additive: true });
  else d.actions.toggleSort(column.id);
}

type Handler<A extends GridAction> = (d: Dispatch, action: A) => void;

/** A handler that prevents the key's default first. */
function prevented<A extends GridAction>(run: Handler<A>): Handler<A> {
  return (d, action) => {
    d.preventDefault();
    run(d, action);
  };
}

const move = prevented<MoveAction>((d, action) => moveAndScroll(d, MOVE_DELTA[action]));
const moveKeepingSelection = prevented<MoveAction>((d, action) => moveAndScroll(d, MOVE_DELTA[action], { retain: true }));
const extend = prevented<"extendUp" | "extendDown" | "extendLeft" | "extendRight">((d, action) => {
  if (action !== "extendLeft" && action !== "extendRight" && stepCheckedRows(d, (edge) => edge + MOVE_DELTA[action].dy)) return;
  moveAndScroll(d, MOVE_DELTA[action], { extend: true });
});
const jump = prevented<JumpAction>((d, action) => jumpAndScroll(d, JUMP_DIRECTION[action]));
const extendJump = prevented<JumpAction>((d, action) => jumpAndScroll(d, JUMP_DIRECTION[action], { extend: true }));
const lastCell = (d: Dispatch): ViewCoord => ({ col: Math.max(0, d.colCount - 1), row: Math.max(0, d.rowCount - 1) });

/** Steps the checked row range edge; the key keeps its default when no row range gesture waits for it. */
function extendRows(d: Dispatch, targetOf: (edge: number) => number): void {
  if (stepCheckedRows(d, targetOf)) d.preventDefault();
}

const NAVIGATION_HANDLERS: { [A in GridAction]?: Handler<A> } = {
  moveUp: move,
  moveDown: move,
  moveLeft: move,
  moveRight: move,
  moveUpKeepSelection: moveKeepingSelection,
  moveDownKeepSelection: moveKeepingSelection,
  moveLeftKeepSelection: moveKeepingSelection,
  moveRightKeepSelection: moveKeepingSelection,
  scrollActiveIntoView: prevented((d) => {
    const active = d.storeApi.getState().activeCell;
    if (active) d.scrollCellIntoView(active);
  }),
  extendUp: extend,
  extendDown: extend,
  extendLeft: extend,
  extendRight: extend,
  jumpUp: jump,
  jumpDown: jump,
  jumpLeft: jump,
  jumpRight: jump,
  extendJumpUp: extendJump,
  extendJumpDown: extendJump,
  extendJumpLeft: extendJump,
  extendJumpRight: extendJump,
  moveRowStart: prevented((d) => selectAndScroll(d, { col: 0, row: (d.state.activeCell ?? ORIGIN).row })),
  moveRowEnd: prevented((d) => selectAndScroll(d, { col: Math.max(0, d.colCount - 1), row: (d.state.activeCell ?? ORIGIN).row })),
  moveFirstCell: prevented((d) => selectAndScroll(d, { col: 0, row: 0 })),
  moveLastCell: prevented((d) => selectAndScroll(d, lastCell(d))),
  extendFirstCell: prevented((d) => extendAndScroll(d, { col: 0, row: 0 })),
  extendLastCell: prevented((d) => extendAndScroll(d, lastCell(d))),
  extendRowsToStart: (d) => extendRows(d, () => 0),
  extendRowsToEnd: (d) => extendRows(d, () => d.rowCount - 1),
  extendRowsPageUp: (d) => extendRows(d, (edge) => edge - pageRows(d.scrollRef.current, d.state.rowGeometry, edge, true, d.pageInset)),
  extendRowsPageDown: (d) => extendRows(d, (edge) => edge + pageRows(d.scrollRef.current, d.state.rowGeometry, edge, false, d.pageInset)),
  pageUp: (d) => pageStep(d, true),
  pageDown: (d) => pageStep(d, false),
};

function pageStep(d: Dispatch, up: boolean): void {
  d.preventDefault();
  const visibleRows = pageRows(d.scrollRef.current, layoutGeometryOf(d.state), d.state.activeCell?.row ?? 0, up, d.pageInset);
  moveAndScroll(d, { dx: 0, dy: up ? -visibleRows : visibleRows });
}

const SELECTION_HANDLERS: { [A in GridAction]?: Handler<A> } = {
  selectRow: (d) => {
    d.preventDefault();
    const active = d.state.activeCell;
    if (active) d.actions.selectRowAt(active.row, { additive: false });
  },
  selectColumn: (d) => {
    d.preventDefault();
    const active = d.state.activeCell;
    if (active) d.actions.selectColumnAt(active.col, { additive: false });
  },
  selectAll: prevented((d) => d.actions.selectAll()),
  toggleRow: (d) => {
    d.preventDefault();
    const active = d.state.activeCell;
    if (active) d.actions.setRowCheckedAt(viewIndex(active.row), !d.state.selection.rows.hasIndex(active.row));
  },
  toggleAllRows: prevented((d) => d.actions.setAllRowsChecked(allRowsSelectedState(d.state) !== "checked")),
  openColumnMenu: (d) => {
    // a grid without header menus sorts the column instead, so the keyboard can sort it
    if (d.scrollRef.current?.querySelector(gridAttrSelector("headerMenuTrigger"))) return openActiveColumnTrigger(d, { attr: "headerMenuTrigger", label: "column menu trigger", slotProp: "renderHeaderMenu" });
    sortTargetColumn(d, false);
  },
  addSort: (d) => sortTargetColumn(d, true),
  openColumnFilter: (d) => openActiveColumnTrigger(d, { attr: "headerFilterTrigger", label: "column filter trigger", slotProp: "renderHeaderFilter" }, (column) => offersSetFilter(column, d.state.cellTypes[column.type ?? "text"])),
  focusSearch: (d) => {
    if (!d.state.focusSearchImpl) return;
    d.preventDefault();
    d.state.focusSearchImpl();
  },
  cancel: prevented((d) => getInternalActions(d.storeApi)._cancelSelection()),
};

const EDITING_HANDLERS: { [A in GridAction]?: Handler<A> } = {
  edit: (d) => {
    d.preventDefault();
    const { state } = d;
    if (state.readOnly || !state.activeCell) return;
    const spare = isSpareRow(state, state.activeCell.row);
    if (hasActivateCell(state, state.activeCell) && (!spare || mayWriteSpareCell(state, state.activeCell))) getInternalActions(d.storeApi)._activateCellAt(state.activeCell);
    else if (spare && !hasBlankRows(state) && !isBlankColumn(state, state.activeCell.col)) getInternalActions(d.storeApi)._addSpareRow();
    else d.actions.startEditingAt(state.activeCell);
  },
  typeToReplace: (d) => {
    const { state } = d;
    if (state.readOnly || !state.activeCell) return;
    d.preventDefault();
    if (hasActivateCell(state, state.activeCell)) return; // checkbox cells have no edit mode; the edit action toggles them, type-to-replace ignores them
    // printable trigger seeds the typed char (Excel replace mode); a non-printable binding (e.g. F3) starts a plain edit
    d.actions.startEditingAt(state.activeCell, d.triggerKey);
  },
  clearContents: (d) => {
    d.preventDefault();
    if (!d.state.readOnly) d.actions.deleteSelection();
  },
  insertRowBelow: (d, action) => insertRowAtActive(d, action),
  insertRowAbove: (d, action) => insertRowAtActive(d, action),
  duplicateRow: (d) => {
    d.preventDefault();
    runRowOperation(d, "duplicateRows", (rows, rowIds) => (d.state.treeChecks ? d.actions.duplicateRows(rowIds) : d.actions.duplicateRowsAt(viewIndexes(rows))));
  },
  moveRowsUp: (d, action) => moveCheckedRows(d, action),
  moveRowsDown: (d, action) => moveCheckedRows(d, action),
  deleteRows: (d) => {
    d.preventDefault();
    if (!d.state.enableRowDelete) {
      reportRowActionSkipped(d.state, "deleteRows", "disabled");
      return;
    }
    runRowOperation(d, "deleteRows", (rows, rowIds) => (d.state.treeChecks ? d.actions.deleteRows(rowIds) : d.actions.deleteRowsAt(viewIndexes(rows))));
  },
  moveColumnTowardStart: (d, action) => moveTargetColumn(d, action),
  moveColumnTowardEnd: (d, action) => moveTargetColumn(d, action),
  widenColumn: (d, action) => resizeTargetColumn(d, action),
  narrowColumn: (d, action) => resizeTargetColumn(d, action),
};

function insertRowAtActive(d: Dispatch, action: "insertRowBelow" | "insertRowAbove"): void {
  const { state } = d;
  d.preventDefault();
  if (!state.activeCell) return;
  // Without createRow, insertRowsAt warns on every press; report the skip here instead.
  if (state.readOnly) reportRowActionSkipped(state, "insertRowsAt", "readOnly");
  else if (!state.createRow) reportRowActionSkipped(state, "insertRowsAt", "no-factory");
  else d.actions.insertRowsAt(state.activeCell.row, 1, action === "insertRowBelow" ? "below" : "above");
}

function moveCheckedRows(d: Dispatch, action: "moveRowsUp" | "moveRowsDown"): void {
  d.preventDefault();
  if (!isReorderMarkerMode(d.state.rowMarkers)) {
    reportRowActionSkipped(d.state, "moveRows", "disabled");
    return;
  }
  let moved = false;
  runRowOperation(d, "moveRows", (rows) => {
    moved = d.actions.moveRowsBy(rows, action === "moveRowsUp" ? -1 : 1).ok;
  }, { checkedWins: true });
  const active = d.storeApi.getState().activeCell;
  if (moved && active) d.scrollCellIntoView(active);
}

/** Whether the columns in both lists changed places, so a column that only hides or joins is no move. */
function reordered(prev: readonly AnyColumnDef[], next: readonly AnyColumnDef[]): boolean {
  const before = new Set(prev.map((column) => column.id));
  const after = new Set(next.map((column) => column.id));
  const kept = next.filter((column) => before.has(column.id));
  return prev.filter((column) => after.has(column.id)).some((column, i) => column.id !== kept[i]?.id);
}

const pendingMoves = new WeakMap<object, () => void>();

function moveTargetColumn(d: Dispatch, action: "moveColumnTowardStart" | "moveColumnTowardEnd"): void {
  const { state, storeApi } = d;
  if (!state.enableColumnReorder) return;
  d.preventDefault();
  const index = targetColumnIndex(d);
  const step = action === "moveColumnTowardStart" ? -1 : 1;
  const column = state.visibleColumns[index];
  const move = column && columnStepMove(state.visibleColumns, state.columnGroupModel, column.id, step);
  if (!column || !move || !d.actions.setColumnOrder(move.moving, move.targetId, move.place).ok) return;
  const announceMoved = () => {
    announceColumn(d, "columnMoved", storeApi.getState().visibleColumns.findIndex((candidate) => candidate.id === column.id) + 1, column);
    const active = storeApi.getState().activeCell;
    if (active) d.scrollCellIntoView(active);
  };
  if (!state.columnActions?.move) return announceMoved();
  // the app moves the column: speak once its new `columns` shows the move, and never for a move it refused
  pendingMoves.get(storeApi)?.();
  const off = storeApi.subscribe((next, prev) => {
    if (next.visibleColumns === prev.visibleColumns) return;
    off();
    // the columns sync runs during a render
    if (reordered(prev.visibleColumns, next.visibleColumns)) queueMicrotask(announceMoved);
  });
  pendingMoves.set(storeApi, off);
}

function resizeTargetColumn(d: Dispatch, action: "widenColumn" | "narrowColumn"): void {
  const { state } = d;
  if (!state.enableColumnResize) return;
  d.preventDefault();
  const column = state.visibleColumns[targetColumnIndex(d)];
  if (!column || column.resizable === false) return;
  const width = shownColumnWidth(d.scrollRef.current, column, state.columnWidths);
  d.actions.setColumnWidth(column.id, width + (action === "widenColumn" ? COLUMN_WIDTH_STEP : -COLUMN_WIDTH_STEP));
  announceColumn(d, "columnResized", d.storeApi.getState().columnWidths[column.id] ?? width, column);
}

/** Opens or closes the group or tree parent at the active row; a row that cannot toggle moves the cursor to its parent or along the row instead. */
function hierarchyStep(d: Dispatch, action: "toggleGroupRow" | "expandGroupRow" | "collapseGroupRow"): void {
  const { state } = d;
  const active = state.activeCell;
  const shape = viewShapeOf(state);
  const key = active && shape?.keyAt(state.viewIndex, active.row);
  if (!active || !shape || !key || !offersHierarchyAction(state, action)) return;
  d.preventDefault();
  const onGroupRow = groupIndexAt(state.viewIndex, active.row) !== undefined;
  // A held-open tree parent shows no toggle, so the keys move instead.
  const opens = onGroupRow || (shape.expandable(state, active.row) && !treeRowHeldOpen(state, fullViewOf(state.viewIndex), active.row));
  const parent = onGroupRow ? -1 : shape.parentViewRow(state.viewIndex, active.row);
  // The toggle of a failed open parent reads "Retry loading", so its key asks again; ArrowLeft still closes.
  if (action === "toggleGroupRow" && retryServerTreeParent(fullViewOf(state.viewIndex), key)) return;
  if (opens && (action === "toggleGroupRow" || (action === "expandGroupRow") !== shape.expanded(state, active.row))) d.actions.toggleGroup(key);
  else if (action === "collapseGroupRow" && parent !== -1) moveAndScroll(d, { dx: 0, dy: parent - active.row });
  else if (action !== "toggleGroupRow") dispatchGridAction({ ...d, action: action === "expandGroupRow" ? "moveRight" : "moveLeft" });
}

function openCellMenu(d: Dispatch): void {
  const { state, scrollRef, headerColumnId } = d;
  if (headerColumnId === undefined) {
    if (!state.activeCell) return;
    d.scrollCellIntoView(state.activeCell);
  }
  const surface = headerColumnId === undefined ? scrollRef.current?.querySelector(gridAttrSelector("active")) : scrollRef.current?.querySelector(`[role='columnheader'][data-column-id="${CSS.escape(headerColumnId)}"]`);
  if (!surface) return;
  const rect = surface.getBoundingClientRect();
  const menuEvent = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2 });
  surface.dispatchEvent(menuEvent);
  // with no menu the browser keeps the key, unless a cell consumer already ran from the synthetic event: the native one would run it twice
  if (menuEvent.defaultPrevented || (headerColumnId === undefined && state.onCellContextMenu)) d.preventDefault();
}

function openLink(d: Dispatch): void {
  // reads data only: runs in a read-only grid; during an edit session the grid's keydown never fires.
  d.preventDefault();
  const { state } = d;
  const active = state.activeCell;
  if (!active) return;
  const column = state.visibleColumns[active.col];
  const href = cellTypeAt(state, active)?.href;
  if (!column || !href) return;
  const dataRowIndex = dataIndexAt(state, active.row);
  const row = dataRowIndex === undefined ? undefined : state.data[dataRowIndex];
  if (row === undefined) return; // lazy hole: nothing to link
  const link = callOnce(href, "href", () => href(getCellValue<unknown, typeof column>(row, column), column.options), () => null);
  const safe = link ? safeHref(link) : null;
  if (safe) window.open(safe, "_blank", "noopener,noreferrer");
}

const ROW_HANDLERS: { [A in GridAction]?: Handler<A> } = {
  toggleGroupRow: hierarchyStep,
  expandGroupRow: hierarchyStep,
  collapseGroupRow: hierarchyStep,
  toggleDetail: (d) => {
    const { state, storeApi } = d;
    // without renderDetail no detail shows, so the key stays free for the content around the grid
    const target = state.renderDetail && state.activeCell ? getInternalActions(storeApi)._detailAt(state.activeCell.row) : null;
    if (!target) return;
    d.preventDefault();
    d.actions.toggleDetail(target.rowId);
    if (!target.open) state.detail?.requestDetailFocus(storeApi, target.rowId);
  },
  openCellMenu,
  openLink,
};

const GRID_ACTION_HANDLERS: { [A in GridAction]?: Handler<A> } = { ...NAVIGATION_HANDLERS, ...SELECTION_HANDLERS, ...EDITING_HANDLERS, ...ROW_HANDLERS };

function hasHandler(action: keyof Keymap): action is GridAction {
  return Object.hasOwn(GRID_ACTION_HANDLERS, action);
}

function runHandler<A extends GridAction>(d: Dispatch, action: A): void {
  const handler: Handler<A> | undefined = GRID_ACTION_HANDLERS[action];
  handler?.(d, action);
}

const SPARE_ROW_SKIPS: ReadonlySet<string> = new Set(["selectRow", "toggleRow", "clearContents", "insertRowBelow", "insertRowAbove", "duplicateRow", "deleteRows", "moveRowsUp", "moveRowsDown", "toggleDetail", "openLink", "openCellMenu"]);
const SELECTED_ROW_ACTIONS: ReadonlySet<string> = new Set(["duplicateRow", "deleteRows", "moveRowsUp", "moveRowsDown"]);

/** Whether `action` works on selected cells or rows, wherever the cursor is. */
function actsOnSelection({ selection }: DataGridStoreState, action: string): boolean {
  const selected = !selectionIsCursorOnly(selection) || selection.rows.length > 0;
  return action === "clearContents" ? selected || selection.columns.length > 0 : selected && SELECTED_ROW_ACTIONS.has(action);
}

/**
 * Executes one already-resolved keymap action against the store — the dispatch shared by the
 * in-grid keydown handler and the global-shortcut window layer, so a globally registered action
 * behaves EXACTLY like its in-grid binding (same scrolling, same store-side guards: `insertRowBelow`
 * without `createRow` no-ops, ...). `preventDefault` is the caller's event handler, invoked only for the
 * actions that would preventDefault in-grid.
 * Not part of the public hook surface.
 */
export function dispatchGridAction(args: GridActionDispatch): void {
  const state = args.storeApi.getState();
  const d: Dispatch = {
    ...args,
    state,
    rowCount: state.viewIndex.length,
    colCount: state.visibleColumns.length,
    pageInset: args.layout ? args.layout.dataRowTop + args.layout.pinnedBottomHeight : 0,
  };
  if (runCommand(d) || !hasHandler(args.action)) return;
  // the spare row holds no data, so a row or range action has nothing to act on
  const inBlankColumn = isBlankColumn(state, state.activeCell?.col ?? 0);
  if (inBlankColumn && args.action === "selectColumn") return;
  if ((inBlankColumn || isSpareRow(state, state.activeCell?.row ?? 0)) && (args.action.startsWith("extend") || (SPARE_ROW_SKIPS.has(args.action) && !actsOnSelection(state, args.action)))) return;
  // with no row to move to, the arrow and page keys keep their native scroll of the focused root
  if (d.rowCount === 0 && !isSpareRow(state, 0) && NAVIGATION_HANDLERS[args.action]) return;
  runHandler(d, args.action);
}

function cellTypeAt(state: DataGridStoreState, coord: ViewCoord): CellType | undefined {
  return state.cellTypes[state.visibleColumns[coord.col]?.type ?? "text"];
}

/** Whether a spare cell may take a value before `createRow` gives its row: a `readOnly` function still decides on that row. */
function mayWriteSpareCell(state: DataGridStoreState, coord: ViewCoord): boolean {
  const column = state.visibleColumns[coord.col];
  return column !== undefined && column.readOnly !== true && (column.setValue !== undefined || column.accessorKey !== undefined);
}

/** Whether the cell's type declares `activate` — the gesture semantics come from the type, not the name. */
export function hasActivateCell(state: DataGridStoreState, coord: ViewCoord): boolean {
  return cellTypeAt(state, coord)?.activate != null;
}

/** Direction for a data-boundary (Ctrl/Cmd+Arrow) jump. */
export type JumpDirection = "up" | "down" | "left" | "right";

/**
 * Excel-style Ctrl/Cmd+Arrow "jump to data boundary": from `active`, scans view rows/columns in
 * `direction` using the cell type's `isEmpty`. If `active` and the next cell are both non-empty, jumps
 * to the last non-empty cell of the contiguous run; if `active` is empty and the next cell is not,
 * jumps to the next cell; otherwise jumps to the first non-empty cell found (or the grid edge if none).
 * Clamped at the grid edges either way.
 * Exported for direct unit testing of the boundary-scan math; not part of the public hook surface.
 */
export function jumpToDataBoundary(state: DataGridStoreState, active: ViewCoord, direction: JumpDirection): ViewCoord {
  const rowCount = state.viewIndex.length;
  const colCount = state.visibleColumns.length;
  const dx = direction === "left" ? -1 : direction === "right" ? 1 : 0;
  const dy = direction === "up" ? -1 : direction === "down" ? 1 : 0;
  if (isBlankColumn(state, active.col)) {
    if (dy !== 0) return { row: dy < 0 ? 0 : Math.max(active.row, rowCount - 1), col: active.col };
    if (dx > 0) return active;
    // the blank columns between the cursor and the last column hold nothing to stop at
    active = { row: active.row, col: colCount };
  }
  if (hasBlankRows(state) && isSpareRow(state, active.row)) {
    if (dx !== 0) return { row: active.row, col: dx < 0 ? 0 : Math.max(0, colCount - 1) };
    // the blank rows between the cursor and the last row hold nothing to stop at
    if (dy < 0) active = { row: rowCount, col: active.col };
  }

  const isEmptyAt = (coord: ViewCoord): boolean => {
    const column = state.visibleColumns[coord.col];
    if (!column || column.selectable === false) return true;
    if (isPivotColumn(column)) return pivotCellAt(state, coord.row, column) === null;
    const dataRowIndex = dataIndexAt(state, coord.row);
    const row = dataRowIndex === undefined ? undefined : state.data[dataRowIndex];
    if (row === undefined) return true;
    const cellType = state.cellTypes[column.type ?? "text"];
    if (!cellType) return true;
    // explicit TData=unknown: row's `undefined`-narrowed type ({} | null) would otherwise drive inference instead of column's own already-unknown TData.
    return callOnce(column.accessorFn ?? column, "accessorFn", () => cellType.isEmpty(getCellValue<unknown, typeof column>(row, column)), () => true);
  };

  const inBounds = (coord: ViewCoord): boolean =>
    coord.col >= 0 && coord.col < colCount && coord.row >= 0 && coord.row < rowCount;

  const clampToEdge = (): ViewCoord => {
    // no data at all beyond `active` in this direction: land on the grid edge
    let coord = active;
    while (inBounds({ col: coord.col + dx, row: coord.row + dy })) {
      coord = { col: coord.col + dx, row: coord.row + dy };
    }
    return coord;
  };

  const next = { col: active.col + dx, row: active.row + dy };
  if (!inBounds(next)) return active;

  if (!isEmptyAt(next)) {
    // from an empty cell the first non-empty cell is the target; from a filled one, land on the last cell of the run
    if (isEmptyAt(active)) return next;
    let coord = next;
    while (true) {
      const after = { col: coord.col + dx, row: coord.row + dy };
      if (!inBounds(after) || isEmptyAt(after)) return coord;
      coord = after;
    }
  }

  // next is empty: scan forward for the first non-empty cell; else land on the grid edge
  let coord = next;
  while (inBounds(coord)) {
    if (!isEmptyAt(coord)) return coord;
    const after = { col: coord.col + dx, row: coord.row + dy };
    if (!inBounds(after)) return clampToEdge();
    coord = after;
  }
  return clampToEdge();
}

/** Rows a page step moves from `fromRow` to the row one data viewport (without `inset` px of header and bands) away, at least 1; 10 before the scroll element mounts. */
function pageRows(scrollElement: HTMLElement | null, geometry: RowGeometry, fromRow: number, up: boolean, inset: number): number {
  if (!scrollElement) return 10;
  const row = Math.max(0, Math.min(fromRow, geometry.count - 1));
  const from = geometry.offsetOf(row);
  const page = scrollElement.clientHeight - inset;
  if (!up) return Math.max(1, geometry.indexAt(from + page) - row);
  // PageUp lands on the first row whose top is at or below the target, so equal heights step alike both ways.
  const target = from - page;
  const above = geometry.indexAt(target);
  return Math.max(1, row - (geometry.offsetOf(above) < target ? above + 1 : above));
}

/** Move/extend actions that resolve through {@link MOVE_DELTA} — kept as its own union so the map is total (no `!` needed at the call site). */
type MoveAction = "moveUp" | "moveDown" | "moveLeft" | "moveRight" | "moveUpKeepSelection" | "moveDownKeepSelection" | "moveLeftKeepSelection" | "moveRightKeepSelection" | "extendUp" | "extendDown" | "extendLeft" | "extendRight";

/** Jump/extend-jump actions that resolve through {@link JUMP_DIRECTION} — kept as its own union so the map is total (no `!` needed at the call site). */
type JumpAction = "jumpUp" | "jumpDown" | "jumpLeft" | "jumpRight" | "extendJumpUp" | "extendJumpDown" | "extendJumpLeft" | "extendJumpRight";

/** Movement deltas for the plain move* / extend* actions. */
const MOVE_DELTA: Record<MoveAction, { dx: number; dy: number }> = {
  moveUp: { dx: 0, dy: -1 },
  moveDown: { dx: 0, dy: 1 },
  moveLeft: { dx: -1, dy: 0 },
  moveRight: { dx: 1, dy: 0 },
  moveUpKeepSelection: { dx: 0, dy: -1 },
  moveDownKeepSelection: { dx: 0, dy: 1 },
  moveLeftKeepSelection: { dx: -1, dy: 0 },
  moveRightKeepSelection: { dx: 1, dy: 0 },
  extendUp: { dx: 0, dy: -1 },
  extendDown: { dx: 0, dy: 1 },
  extendLeft: { dx: -1, dy: 0 },
  extendRight: { dx: 1, dy: 0 },
};

const JUMP_DIRECTION: Record<JumpAction, JumpDirection> = {
  jumpUp: "up",
  jumpDown: "down",
  jumpLeft: "left",
  jumpRight: "right",
  extendJumpUp: "up",
  extendJumpDown: "down",
  extendJumpLeft: "left",
  extendJumpRight: "right",
};

export function hasCellSelection(selection: GridSelection): boolean {
  return selection.current !== null || selection.columns.length > 0;
}
