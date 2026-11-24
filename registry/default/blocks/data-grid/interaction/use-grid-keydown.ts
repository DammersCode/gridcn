"use client";

import { useCallback, useRef, type KeyboardEvent as ReactKeyboardEvent, type RefObject } from "react";
import type { GridAction, Keymap, ViewCoord } from "../types";
import type { DataGridStoreState, SelectionPointer } from "../store/types";
import { isPrintableKey, matchKeymap, type KeymapEvent } from "../keyboard";
import { useDataGridActions, useDataGridStoreApi } from "../store";
import { visualArrowKey } from "../virtualization/direction";
import { isForeignEvent } from "./portaled-events";
import { stepColumn } from "../store/group-positions";
import { isComposingKey } from "./is-composing-key";
import { dispatchGridAction } from "./dispatch-grid-action";
import type { InteractionLayout } from "./pointer-geometry";
import { GROUP_ROW_ACTIONS, isFromEditorInput, offersHierarchyAction } from "./event-ownership";

const MODIFIER_KEYS: ReadonlySet<string> = new Set(["Shift", "Control", "Alt", "Meta", "AltGraph"]);

/** A Tab bound to a move at the first or last column leaves the grid, so a remapped Tab never traps the keyboard. */
function leavesGridOnTab(action: GridAction, key: string, state: DataGridStoreState): boolean {
  if (key !== "Tab" || !state.activeCell) return false;
  const dx = action === "moveRight" || action === "moveRightKeepSelection" ? 1 : action === "moveLeft" || action === "moveLeftKeepSelection" ? -1 : 0;
  const { col, row } = state.activeCell;
  return dx !== 0 && stepColumn(state, row, col, dx) === col;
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
  const storeApi = useDataGridStoreApi();
  const lastKeyEvent = useRef<Event | null>(null);
  const onKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLElement>) => {
      // A key from a nested grid or this grid's detail is theirs; portaled editor keys go on to the edit checks below.
      if (isComposingKey(event) || isForeignEvent(event)) return;
      if (!MODIFIER_KEYS.has(event.key)) markSelectionPointer("keyboard");
      // Base UI mounts its popup container through a React portal, so React dispatches a popup keydown twice.
      if (lastKeyEvent.current === event.nativeEvent) return;
      lastKeyEvent.current = event.nativeEvent;

      const target = event.target as HTMLElement | null;
      const fromEditorInput = isFromEditorInput(event);

      const state = storeApi.getState();
      const editing = state.editing;

      // Arrow keys move VISUALLY: under RTL, ArrowRight goes to the next column on the screen,
      // which is the PREVIOUS column index. Swapping the KEY here — the one place a key becomes
      // an action — is what lets every navigation helper, and any consumer's custom keymap, stay
      // written in logical terms (moveLeft/moveRight/extendLeft/jumpLeft). Tab/Shift+Tab are not
      // swapped: they are already reading-order logical. Home/End need no swap either, since
      // moveRowStart/moveRowEnd are logically named and "row start" is column 0 in both directions.
      const keymapEvent: KeymapEvent = {
        key: visualArrowKey(event.key, layoutRef.current.direction ?? "ltr"),
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
        shiftKey: event.shiftKey,
        altKey: event.altKey,
        altGraph: event.getModifierState?.("AltGraph"),
      };

      const dispatch = (action: GridAction) =>
        leavesGridOnTab(action, event.key, storeApi.getState()) ||
        dispatchGridAction({
          action,
          actions,
          storeApi,
          scrollRef,
          scrollCellIntoView: scrollActiveCellIntoView,
          triggerKey: isPrintableKey(keymapEvent, isMacRef.current) ? keymapEvent.key : undefined,
          preventDefault: () => event.preventDefault(),
          headerColumnId: target?.closest<HTMLElement>("[role='columnheader'][data-column-id]")?.dataset["columnId"],
          pendingFrameRef: pendingActionFrameRef,
          layout: layoutRef.current,
        });

      // While a session is open the editor owns the built-in keys; only editor-scoped commands dispatch.
      if (editing || fromEditorInput) {
        const commands = state.commands;
        if (editing && commands) {
          const action = matchKeymap(keymapEvent, keymap, isMacRef.current, (a) => {
            const scope = commands[a]?.scope;
            return scope === "editing" || scope === "always";
          });
          if (action !== null) dispatch(action);
        }
        return;
      }

      const commands = state.commands;
      // An innermost pivot row never opens, so Enter falls to `edit`, which it refuses, and the arrows move.
      const offered = (a: GridAction) => (!GROUP_ROW_ACTIONS.has(a) || offersHierarchyAction(state, a)) && commands?.[a]?.scope !== "editing";
      // unbound printable key = implicit typeToReplace trigger (Excel behavior); a consumer keymap that DEFINES typeToReplace (even []) takes it over and disables the fallback
      const action =
        matchKeymap(keymapEvent, keymap, isMacRef.current, offered) ??
        (isPrintableKey(keymapEvent, isMacRef.current) && keymap.typeToReplace === undefined ? "typeToReplace" : null);

      if (action) dispatch(action);
    },
    [actions, isMacRef, keymap, layoutRef, markSelectionPointer, pendingActionFrameRef, scrollActiveCellIntoView, scrollRef, storeApi],
  );
  return onKeyDown;
}
