import { useEffect, useRef, type RefObject } from "react";
import { GRID_ATTR, GRID_ROLE_SELECTOR, gridAttrSelector } from "../data-attributes";
import { useDataGridRawStore } from "../store";
import type { RowGeometry } from "./row-geometry";
import { getElementStore } from "./use-scroll-snapshot";

const ROW_SELECTOR = `[role="row"]:is(${gridAttrSelector("rowIndex")}, ${gridAttrSelector("pinnedRowIndex")})`;
const LINE_SELECTOR = "[data-grid-blank-line]";

/**
 * Marks the body row under the pointer with `data-hovered`. A CSS `:hover` rule on rows makes Chrome
 * restyle the rows that move under a resting pointer on every scroll tick; an attribute that only
 * moves between scroll bursts costs nothing per tick. A `viewIndex` or `rowGeometry` change moves the rows under a
 * resting pointer (sort, filter, data, row height); the tint is then re-read from the pointer position. The store
 * subscription detects the change without a React render.
 */
export function useRowHover(scrollRef: RefObject<HTMLElement | null>, rowGeometry: RowGeometry): void {
  const storeApi = useDataGridRawStore();
  const reevaluateRef = useRef<(() => void) | null>(null);
  const hoveredRef = useRef<HTMLElement | null>(null);
  // A uniform geometry changes identity with the row count, which the viewIndex check below already covers.
  const geometryKey = rowGeometry.uniform ?? rowGeometry;

  useEffect(() => {
    let frame = 0;
    let previousViewIndex = storeApi.getState().viewIndex;
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => reevaluateRef.current?.());
    };
    schedule();
    const unsubscribe = storeApi.subscribe(() => {
      const { viewIndex } = storeApi.getState();
      const hoveredDetached = hoveredRef.current !== null && !hoveredRef.current.isConnected;
      if (viewIndex === previousViewIndex && !hoveredDetached) return;
      previousViewIndex = viewIndex;
      schedule();
    });
    return () => {
      unsubscribe();
      cancelAnimationFrame(frame);
    };
  }, [storeApi, geometryKey]);

  useEffect(() => {
    const scrollElement = scrollRef.current;
    if (!scrollElement) return;
    const store = getElementStore(scrollElement);
    let pointer: { x: number; y: number } | null = null;
    let wasScrolling = false;

    const inGrid = (row: HTMLElement | null | undefined) => (row?.closest(GRID_ROLE_SELECTOR) === scrollElement ? row : null);
    const rowOf = (target: Element | null) => {
      const line = inGrid(target?.closest<HTMLElement>(LINE_SELECTOR));
      const dataRow = line && [...scrollElement.querySelectorAll<HTMLElement>(`[role="row"][${GRID_ATTR.rowIndex}="${line.dataset["gridBlankLine"]}"]`)].find(inGrid);
      return dataRow ?? line ?? inGrid(target?.closest<HTMLElement>(ROW_SELECTOR));
    };

    // the blank cells of a row are lines of their own, beside the row or its number
    let hoveredLine: string | null | undefined = null;
    const markLines = (line: string | null) => {
      for (const old of scrollElement.querySelectorAll(`${LINE_SELECTOR}[${GRID_ATTR.hovered}]`)) old.removeAttribute(GRID_ATTR.hovered);
      if (line !== null) for (const part of scrollElement.querySelectorAll<HTMLElement>(`[data-grid-blank-line="${line}"]`)) if (inGrid(part) !== null) part.setAttribute(GRID_ATTR.hovered, "");
      hoveredLine = line;
    };

    const setHovered = (found: HTMLElement | null) => {
      const blank = found?.getAttribute("data-grid-blank-line") ?? null;
      const line = blank ?? found?.getAttribute(GRID_ATTR.rowIndex) ?? null;
      if (line !== hoveredLine) markLines(line);
      const row = blank === null ? found : null;
      if (row === hoveredRef.current) return;
      hoveredRef.current?.removeAttribute(GRID_ATTR.hovered);
      row?.setAttribute(GRID_ATTR.hovered, "");
      hoveredRef.current = row;
    };

    const onPointerMove = (event: PointerEvent) => {
      if (event.pointerType === "touch") return;
      pointer = { x: event.clientX, y: event.clientY };
      if (!store.getSnapshot().isScrolling) setHovered(rowOf(event.target instanceof Element ? event.target : null));
    };

    const onPointerLeave = () => {
      pointer = null;
      setHovered(null);
    };

    const reevaluate = () => {
      if (hoveredRef.current && !hoveredRef.current.isConnected) hoveredRef.current = null;
      // a scroll or a new row count mounts other lines
      hoveredLine = undefined;
      if (pointer && !store.getSnapshot().isScrolling) setHovered(rowOf(document.elementFromPoint(pointer.x, pointer.y)));
    };
    reevaluateRef.current = reevaluate;

    const onSnapshot = () => {
      const { isScrolling } = store.getSnapshot();
      if (isScrolling === wasScrolling) return;
      wasScrolling = isScrolling;
      if (!isScrolling) reevaluate();
    };

    scrollElement.addEventListener("pointermove", onPointerMove, { passive: true });
    scrollElement.addEventListener("pointerleave", onPointerLeave, { passive: true });
    const unsubscribe = store.subscribe(onSnapshot);
    return () => {
      scrollElement.removeEventListener("pointermove", onPointerMove);
      scrollElement.removeEventListener("pointerleave", onPointerLeave);
      unsubscribe();
      reevaluateRef.current = null;
      setHovered(null);
    };
  }, [scrollRef]);
}
