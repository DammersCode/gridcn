"use client";

import { useEffect, type RefObject } from "react";
import { useDataGridActions, useDataGridStoreApi } from "../store";
import { gridAttrSelector } from "../data-attributes";
import { wasPortaledPointerDown } from "./portaled-events";
import { hasCellSelection } from "./dispatch-grid-action";

const KEEP_RANGE_SURFACES = (["cellEditor", "headerFilterPopup", "headerMenuPopup", "findReplacePanel", "commentsPopup", "contextMenu", "keepSelection"] as const).map((name) => gridAttrSelector(name)).join(", ");

export function useClickOutsideClear(scrollRef: RefObject<HTMLElement | null>): void {
  const actions = useDataGridActions();
  const storeApi = useDataGridStoreApi();
  // Click-outside clears the cell range and columns, never the checked rows; attached only while one exists.
  useEffect(() => {
    let attached = false;
    let deferredClear: ReturnType<typeof setTimeout> | undefined;
    const onPointerDown = (event: PointerEvent) => {
      if (event.button !== 0) return;
      const target = event.target as Element | null; // a DOM event target is an Element or null
      if (!target || !(target instanceof Element)) return;
      if (scrollRef.current?.contains(target)) return;
      if (target.closest(KEEP_RANGE_SURFACES)) return;
      if (!storeApi.getState().editing) {
        actions.clearCellSelection();
        return;
      }
      // a portaled editor without the marker attribute reaches React after this capture listener
      clearTimeout(deferredClear);
      deferredClear = setTimeout(() => {
        if (!wasPortaledPointerDown(event)) actions.clearCellSelection();
      }, 0);
    };
    const setAttached = (attach: boolean) => {
      if (attach === attached) return;
      if (attach) document.addEventListener("pointerdown", onPointerDown, true);
      else document.removeEventListener("pointerdown", onPointerDown, true);
      attached = attach;
    };
    setAttached(hasCellSelection(storeApi.getState().selection));
    const unsubscribe = storeApi.subscribe((state, prevState) => {
      if (state.selection === prevState.selection) return;
      setAttached(hasCellSelection(state.selection));
    });
    return () => {
      unsubscribe();
      clearTimeout(deferredClear);
      setAttached(false);
    };
  }, [actions, scrollRef, storeApi]);
}
