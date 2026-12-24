"use client";

import { useCallback, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type RefObject } from "react";
import type { Keymap, ViewCoord } from "../types";
import type { StoreApi } from "zustand/vanilla";
import type { DataGridStoreState, SelectionPointer } from "../store/types";
import { isPrintableKey, matchKeymap, type KeymapEvent } from "../keyboard";
import { useDataGridActions, useDataGridRawStore } from "../store";
import { visualArrowKey } from "../virtualization/direction";
import { isForeignEvent } from "./portaled-events";
import { gridAttrSelector } from "../data-attributes";
import { findLastIndex } from "../lib/typed";
import { isComposingKey } from "./is-composing-key";
import { commandCtxOf, dispatchGridAction } from "./dispatch-grid-action";
import { isBuiltInAction } from "../keyboard/default-keymap";
import type { InteractionLayout } from "./pointer-geometry";
import type { DataGridKeyDownCtx, OnCellKeyDown } from "../store/key-props";
import { callOnce, reportOnce } from "../store/write-ack";
import { isThenable } from "../store/async-gate";
import { getCellValue } from "../columns/column-helpers";
import { createWarnOnce } from "../is-dev";
import { closestGridRoot } from "./closest-grid-root";
import { getInternalActions } from "../store/internal-actions";
import { blankColumnCount } from "../store/blank-columns";
import { columnAfterStep } from "../store/selection-internals";
import { cellControls, cellTakesEnter, GROUP_ROW_ACTIONS, isFromEditorInput, offersDetailOnActivate, offersHierarchyAction } from "./event-ownership";

const MODIFIER_KEYS: ReadonlySet<string> = new Set(["Shift", "Control", "Alt", "Meta", "AltGraph"]);

/** A Tab bound to a move at the first or last column leaves the grid, so a remapped Tab never traps the keyboard. */
function leavesGridOnTab(action: keyof Keymap, key: string, state: DataGridStoreState): boolean {
  if (key !== "Tab" || !state.activeCell) return false;
  const dx = action === "moveRight" || action === "moveRightKeepSelection" ? 1 : action === "moveLeft" || action === "moveLeftKeepSelection" ? -1 : 0;
  const { col, row } = state.activeCell;
  return dx !== 0 && columnAfterStep(state, { row, col }, dx) === col;
}

/**
 * The move of an unbound Tab: with blank columns the grid is a sheet, so Tab steps through its cells, out of an inline editor too.
 * It leaves the grid at the last blank column, and from the cell where Escape was pressed, and never moves in a popup, whose cell is not its ancestor.
 */
function tabMove(event: ReactKeyboardEvent<HTMLElement>, state: DataGridStoreState, cell: HTMLElement | null | undefined): "moveRight" | "moveLeft" | null {
  if (event.key !== "Tab" || event.ctrlKey || event.metaKey || event.altKey || !cell || blankColumnCount(state) === 0) return null;
  return event.shiftKey ? "moveLeft" : "moveRight";
}

/** The active cell, when `cell` sits in an action column (`selectable: false`): Escape from its control returns there, as the cell itself never takes the cursor. */
function actionCellHome(state: DataGridStoreState, cell: HTMLElement | null | undefined): HTMLElement | null {
  const columnId = cell?.dataset["columnId"];
  if (!cell || state.visibleColumns.find((column) => column.id === columnId)?.selectable !== false) return null;
  const root = closestGridRoot(cell);
  // a detail row can hold a nested grid with its own active cell
  return Array.from(root?.querySelectorAll<HTMLElement>('[role="gridcell"][data-active]') ?? []).find((active) => closestGridRoot(active) === root) ?? null;
}

/** Focuses the first of `candidates` that takes the focus, with no scroll; false when none does. */
function focusFirst(candidates: readonly HTMLElement[]): boolean {
  for (const candidate of candidates) {
    candidate.focus({ preventScroll: true });
    if (candidate.ownerDocument.activeElement === candidate) return true;
  }
  return false;
}

/** APG grid: the controls that Enter or F2 on a focused cell with no edit of its own moves the focus into; none when the key edits. */
function cellControlsToEnter(key: string, state: DataGridStoreState, cell: HTMLElement | null | undefined, target: HTMLElement | null): HTMLElement[] {
  if ((key !== "Enter" && key !== "F2") || state.commands?.["edit"] || !cell || target !== cell || !state.activeCell || cellTakesEnter(state, state.activeCell)) return [];
  return cellControls(cell);
}

/** Runs the column's `onCellKeyDown`, then the grid's; true when one returns `false`. */
function keyDownVetoed(storeApi: StoreApi<DataGridStoreState>, event: KeyboardEvent, action: keyof Keymap | null, headerColumnId: string | undefined, warnOnce: (key: string, message: string) => void): boolean {
  const state = storeApi.getState();
  const gridHook = state.onCellKeyDown;
  const active = state.activeCell;
  const column = (headerColumnId === undefined ? active && state.visibleColumns[active.col] : state.visibleColumns.find((candidate) => candidate.id === headerColumnId)) ?? null;
  if (!gridHook && !column?.onCellKeyDown) return false;
  const { api, cell, row, viewRowIndex, viewColumnIndex } = commandCtxOf(storeApi);
  const onDataCell = headerColumnId === undefined && cell !== null && row !== undefined && column !== null && viewRowIndex !== null && viewColumnIndex !== null;
  const ctx: DataGridKeyDownCtx = {
    event,
    action,
    cell: onDataCell ? { ...cell, row, column, viewRowIndex, viewColumnIndex, value: callOnce(storeApi, "accessorFn", () => getCellValue<unknown, typeof column>(row, column), () => undefined) } : null,
    column,
    editing: state.editing !== null || state.blankEdit !== null,
    api,
  };
  const answer = (hook: OnCellKeyDown | undefined, name: string) => {
    const result = hook && callOnce(storeApi, name, () => hook(ctx), () => undefined);
    if (isThenable(result)) {
      warnOnce(name, `${name} returned a promise, so the grid acts on the key; return false synchronously to stop it`);
      result.then(undefined, (error: unknown) => reportOnce(storeApi, name, error));
    }
    return result;
  };
  return (column !== null && answer(column.onCellKeyDown, `the onCellKeyDown of column "${column.id}"`) === false) || answer(gridHook, "onCellKeyDown") === false;
}

type UseGridKeyDownOptions = {
  scrollRef: RefObject<HTMLElement | null>;
  keymap: Keymap;
  isMacRef: RefObject<boolean>;
  layoutRef: RefObject<InteractionLayout>;
  pendingActionFrameRef: RefObject<number | null>;
  markSelectionPointer: (pointer: SelectionPointer) => void;
  scrollActiveCellIntoView: (coord: ViewCoord) => void;
};

/** The grid root's keydown handler: maps a key through the keymap to a grid action. */
export function useGridKeyDown(options: UseGridKeyDownOptions): (event: ReactKeyboardEvent<HTMLElement>) => void {
  const { scrollRef, keymap, isMacRef, layoutRef, pendingActionFrameRef, markSelectionPointer, scrollActiveCellIntoView } = options;
  const actions = useDataGridActions();
  const storeApi = useDataGridRawStore();
  // weak, so the last key event and its removed editor input are not kept alive
  const [handledKeyEvents] = useState(() => new WeakSet<Event>());
  const [warnOnce] = useState(createWarnOnce);
  // The cell of the last Escape: a Tab from it leaves a grid whose Tab moves the cell
  const escaped = useRef<ViewCoord | null>(null);
  const onKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLElement>) => {
      // A key from a nested grid or this grid's detail is theirs; portaled editor keys go on to the edit checks below.
      if (isComposingKey(event) || isForeignEvent(event)) return;
      if (!MODIFIER_KEYS.has(event.key)) markSelectionPointer("keyboard");
      // Base UI mounts its popup container through a React portal, so React dispatches a popup keydown twice.
      if (handledKeyEvents.has(event.nativeEvent)) return;
      handledKeyEvents.add(event.nativeEvent);

      const target = event.target instanceof HTMLElement ? event.target : null;
      const fromEditorInput = isFromEditorInput(event);

      const state = storeApi.getState();
      const editing = state.editing;
      const afterEscape = escaped.current !== null && escaped.current === state.activeCell;
      if (!MODIFIER_KEYS.has(event.key)) escaped.current = event.key === "Escape" && editing === null ? state.activeCell : null;

      // Arrow keys move on screen: under RTL, ArrowRight is the previous column index. Swapping the key here, where a key
      // becomes an action, keeps every navigation helper and custom keymap logical. Tab and Home/End are logical already.
      const keymapEvent: KeymapEvent = {
        key: visualArrowKey(event.key, layoutRef.current.direction ?? "ltr"),
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
        shiftKey: event.shiftKey,
        altKey: event.altKey,
        altGraph: event.getModifierState?.("AltGraph"),
        code: event.code,
      };

      const headerColumnId = target?.closest<HTMLElement>("[role='columnheader'][data-column-id]")?.dataset["columnId"];
      const dispatch = (action: keyof Keymap) =>
        (event.key === "Tab" && afterEscape && blankColumnCount(state) > 0) ||
        leavesGridOnTab(action, event.key, storeApi.getState()) ||
        dispatchGridAction({
          action,
          actions,
          storeApi,
          scrollRef,
          scrollCellIntoView: scrollActiveCellIntoView,
          triggerKey: isPrintableKey(keymapEvent, isMacRef.current) ? keymapEvent.key : undefined,
          preventDefault: () => event.preventDefault(),
          headerColumnId,
          pendingFrameRef: pendingActionFrameRef,
          layout: layoutRef.current,
          whenAsked: !isBuiltInAction(action),
        });

      // A custom command whose `when` declines releases its key to the next binding; a shadowed built-in falls through in dispatch.
      const declined = new Set<keyof Keymap>();
      const match = (include: (action: keyof Keymap) => boolean): keyof Keymap | null => {
        let action: keyof Keymap | null;
        while ((action = matchKeymap(keymapEvent, keymap, isMacRef.current, (a) => !declined.has(a) && include(a))) !== null && !isBuiltInAction(action) && state.commands?.[action]?.when?.(commandCtxOf(storeApi)) === false) declined.add(action);
        return action;
      };

      const commands = state.commands;
      // While a session is open the editor owns the built-in keys; only editor-scoped commands dispatch.
      const inEditor = editing !== null || fromEditorInput;
      let action: keyof Keymap | null;
      if (inEditor) {
        action = editing && commands ? match((a) => commands[a]?.scope === "editing" || commands[a]?.scope === "always") : null;
      } else {
        // An innermost pivot row never opens, so Enter falls to `edit`, which it refuses, and the arrows move.
        const offered = (a: keyof Keymap) => (!GROUP_ROW_ACTIONS.has(a) || offersHierarchyAction(state, a)) && commands?.[a]?.scope !== "editing";
        // unbound printable key = implicit typeToReplace trigger (Excel behavior); a consumer keymap that DEFINES typeToReplace (even []) takes it over and disables the fallback
        const matched = match(offered) ?? (isPrintableKey(keymapEvent, isMacRef.current) && keymap.typeToReplace === undefined ? "typeToReplace" : null);
        const detailOnActivate =
          matched === "edit" && (keymapEvent.key === "Enter" || keymapEvent.key === " ") && keymap.toggleDetail?.length && offersDetailOnActivate(state) && state.activeCell !== null && getInternalActions(storeApi)._detailAt(state.activeCell.row) !== null;
        action = detailOnActivate ? "toggleDetail" : matched;
      }
      const cell = target?.closest<HTMLElement>('[role="gridcell"]');
      const plainKey = !event.ctrlKey && !event.metaKey && !event.altKey;
      // An editor that ended its session in its own handler leaves the cell's data-editing on until the next render.
      const controls =
        !editing && cell?.hasAttribute("tabindex") && !cell.hasAttribute("data-editing") && plainKey && !event.defaultPrevented && (event.key === "Escape" || event.key === "Tab")
          ? cellControls(cell)
          : [];
      // The innermost entry that holds the target, so a focused child of a data-grid-control wrapper counts.
      const index = target ? findLastIndex(controls, (control) => control.contains(target)) : -1;
      // APG grid: in a cell's control, Escape returns the focus to the cell and Tab moves among the cell's controls.
      const inControl = cell && target && index !== -1 && target.closest(gridAttrSelector("cellEditor")) === null;
      const bound = inControl ? matchKeymap(keymapEvent, keymap, isMacRef.current) : null;
      const escapeToCell = inControl && event.key === "Escape" && target.getAttribute("aria-expanded") !== "true" && (bound === null || (bound === "cancel" && !commands?.["cancel"]));
      const tabTargets = inControl && event.key === "Tab" && bound === null ? (event.shiftKey ? controls.slice(0, index).reverse() : controls.slice(index + 1)) : [];
      const enterTargets = !inEditor && action === "edit" ? cellControlsToEnter(keymapEvent.key, state, cell, target) : [];
      // the hook sees no action for a key that only moves the focus among a cell's controls
      const handledByControls = escapeToCell || tabTargets.length > 0 || enterTargets.length > 0;
      if (keyDownVetoed(storeApi, event.nativeEvent, handledByControls ? null : action, headerColumnId, warnOnce)) return;

      if (escapeToCell) {
        event.preventDefault();
        (actionCellHome(state, cell) ?? cell)?.focus({ preventScroll: true });
        return;
      }
      if (focusFirst(tabTargets.length > 0 ? tabTargets : enterTargets)) {
        event.preventDefault();
        if (state.activeCell) scrollActiveCellIntoView(state.activeCell);
        return;
      }
      const tab = action === null && !inControl && !afterEscape ? tabMove(event, state, cell) : null;
      const run = action ?? tab;
      if (run) dispatch(run);
    },
    [actions, handledKeyEvents, isMacRef, keymap, layoutRef, markSelectionPointer, pendingActionFrameRef, scrollActiveCellIntoView, scrollRef, storeApi, warnOnce],
  );
  return onKeyDown;
}
