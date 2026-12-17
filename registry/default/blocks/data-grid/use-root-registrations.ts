"use client";

import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import type { StoreApi } from "zustand/vanilla";
import type { ViewCoord } from "./types";
import type { AutosizeMeasureContext, DataGridStoreState } from "./store/types";
import type { DataGridActions } from "./store/action-types";
import type { DataGridInternalActions } from "./store/internal-action-types";
import { readChipMetrics } from "./columns/measure-chips";
import { canvasFont } from "./columns/measure-column-text";
import { GRID_ATTR, gridAttrSelector } from "./data-attributes";
import { closestGridRoot } from "./interaction/closest-grid-root";
import { dispatchGridAction, type InteractionLayout } from "./interaction/use-grid-interaction";
import { scrollColumnIntoView, type ScrollCellOptions } from "./interaction/pointer-geometry";
import { useDataGridStore } from "./store/provider";

type InternalActions = DataGridInternalActions & DataGridActions;

function focusActiveCell(root: HTMLElement): void {
  const active = Array.from(root.querySelectorAll<HTMLElement>(gridAttrSelector("active"))).find((el) => closestGridRoot(el) === root);
  (active ?? root).focus({ preventScroll: true });
}

/** The fonts, toggle widths, and mounted row window autosize measures with, read from the rendered grid. */
function measureGridFonts(root: HTMLElement, menus: { hasHeaderMenu: boolean; hasHeaderFilter: boolean }): AutosizeMeasureContext {
  const canvas = root.querySelector<HTMLElement>("[data-grid-rows-canvas]");
  const cell = root.querySelector<HTMLElement>('[role="gridcell"][data-column-id]');
  const header = root.querySelector<HTMLElement>('[role="columnheader"]');
  // Body cells inherit the root's font; with no row mounted yet the root stands in.
  const cellStyle = getComputedStyle(cell ?? root);
  const toggle = root.querySelector<HTMLElement>("[data-grid-group-toggle]");
  // A probe resolves `--grid-group-indent` with its 1rem fallback, from a value the scroll root inherits.
  const indentProbe = root.ownerDocument.createElement("div");
  indentProbe.style.cssText = "position:absolute;visibility:hidden;width:var(--grid-group-indent, 1rem)";
  root.append(indentProbe);
  const groupIndent = indentProbe.getBoundingClientRect().width;
  indentProbe.remove();
  const treeLead = root.querySelector<HTMLElement>("[data-grid-tree-lead]");
  const treeToggle = treeLead?.lastElementChild;
  return {
    groupIndent,
    treeToggleWidth: treeLead && treeToggle ? treeToggle.getBoundingClientRect().width + (parseFloat(getComputedStyle(treeLead).marginInlineEnd) || 0) : undefined,
    detailToggleWidth: root.querySelector("[data-grid-detail-toggle]")?.getBoundingClientRect().width,
    groupToggleWidth: toggle?.parentElement ? toggle.getBoundingClientRect().width + (parseFloat(getComputedStyle(toggle.parentElement).columnGap) || 0) : undefined,
    cellFont: canvasFont(cellStyle),
    cellPadding: cell ? parseFloat(cellStyle.paddingLeft) + parseFloat(cellStyle.paddingRight) : undefined,
    chip: () => readChipMetrics(root),
    headerFont: header ? canvasFont(getComputedStyle(header)) : "",
    window: canvas ? { start: Number(canvas.dataset["gridWindowStart"] ?? 0), end: Number(canvas.dataset["gridWindowEnd"] ?? 0) } : null,
    hasHeaderMenu: menus.hasHeaderMenu,
    hasHeaderFilter: menus.hasHeaderFilter,
  };
}

type ScrollToCellOptions = {
  scrollRef: RefObject<HTMLDivElement | null>;
  storeApi: StoreApi<DataGridStoreState>;
  internalActions: InternalActions;
  rowHeight: number;
  scrollCellIntoView: (coord: ViewCoord, options?: ScrollCellOptions) => void;
  warnSecondRoot: (another: boolean) => void;
};

/** Registers this mount's row height and scroll-into-view on the store, so add-ons outside this subtree reach it; cleared on unmount. */
export function useScrollToCellRegistration({ scrollRef, storeApi, internalActions, rowHeight, scrollCellIntoView, warnSecondRoot }: ScrollToCellOptions): void {
  // Before paint: group rows, holes, and invalid heights take this height in the geometry.
  useLayoutEffect(() => internalActions._setRowHeight(rowHeight), [internalActions, rowHeight]);
  useEffect(() => {
    warnSecondRoot(storeApi.getState().scrollToCellImpl !== null);
    internalActions._registerScrollToCell(scrollCellIntoView);
    const root = scrollRef.current;
    root?.setAttribute(GRID_ATTR.settled, "");
    return () => {
      internalActions._registerScrollToCell(null);
      // a StrictMode remount runs the cells' focus effects again before this effect; unsettled, they keep the page focus
      root?.removeAttribute(GRID_ATTR.settled);
    };
  }, [internalActions, scrollCellIntoView, storeApi, scrollRef, warnSecondRoot]);
}

type StoreRegistrationOptions = {
  scrollRef: RefObject<HTMLDivElement | null>;
  storeApi: StoreApi<DataGridStoreState>;
  actions: DataGridActions;
  internalActions: InternalActions;
  interactionLayout: InteractionLayout;
  scrollCellIntoView: (coord: ViewCoord, options?: ScrollCellOptions) => void;
  hasHeaderMenu: boolean;
  hasHeaderFilter: boolean;
};

/** Registers focus, the shortcut runner, and the autosize measure context of this mount on the store; each is cleared on unmount. */
export function useStoreRegistrations({ scrollRef, storeApi, actions, internalActions, interactionLayout, scrollCellIntoView, hasHeaderMenu, hasHeaderFilter }: StoreRegistrationOptions): void {
  useEffect(() => {
    internalActions._registerFocus(() => {
      if (scrollRef.current) focusActiveCell(scrollRef.current);
    });
    return () => internalActions._registerFocus(null);
  }, [internalActions, scrollRef]);
  // Read at dispatch time, so a layout change does not register the shortcut runner again.
  const pageLayoutRef = useRef(interactionLayout);
  useLayoutEffect(() => {
    pageLayoutRef.current = interactionLayout;
  }, [interactionLayout]);
  useEffect(() => {
    internalActions._registerRunShortcut((action, event) => {
      const state = storeApi.getState();
      const scope = state.commands?.[action]?.scope;
      if (state.editing ? scope !== "editing" && scope !== "always" : scope === "editing") return;
      dispatchGridAction({
        action,
        actions,
        storeApi,
        scrollRef,
        scrollCellIntoView,
        triggerKey: event?.triggerKey,
        preventDefault: event?.preventDefault ?? (() => {}),
        layout: pageLayoutRef.current,
      });
    });
    return () => internalActions._registerRunShortcut(null);
  }, [internalActions, actions, storeApi, scrollRef, scrollCellIntoView]);
  const renamingId = useDataGridStore((s) => s.renamingColumnId);
  const renamingCol = useDataGridStore((s) => (s.renamingColumnId === null ? -1 : s.visibleColumns.findIndex((c) => c.id === s.renamingColumnId)));
  // The header cell of a column outside the rendered range mounts, and takes the focus, after this scroll.
  useEffect(() => {
    if (renamingId === null) return;
    if (renamingCol === -1) internalActions._setRenamingColumn(null);
    else if (scrollRef.current) scrollColumnIntoView(scrollRef.current, renamingCol, pageLayoutRef.current);
  }, [internalActions, scrollRef, renamingId, renamingCol]);
  // Store actions size columns with canvas `measureText` from this context, without their own DOM query.
  useEffect(() => {
    internalActions._registerMeasureFonts(() => (scrollRef.current ? measureGridFonts(scrollRef.current, { hasHeaderMenu, hasHeaderFilter }) : null));
    return () => internalActions._registerMeasureFonts(null);
  }, [internalActions, scrollRef, hasHeaderMenu, hasHeaderFilter]);
}
