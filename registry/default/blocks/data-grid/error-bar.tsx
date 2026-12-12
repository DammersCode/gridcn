"use client";

import { useLayoutEffect, useRef, type ReactNode, type RefObject } from "react";
import type { GridDirection } from "./virtualization/direction";

type ErrorBarProps = {
  gridRef: RefObject<HTMLElement | null>;
  /** The header height: the bar starts under it. */
  insetBlockStart: number;
  /** Covers the grid box under the header, for a grid with no rows; else a bar along the top. */
  fill: boolean;
  direction: GridDirection;
  focusGrid: () => void;
  className: string;
  children: ReactNode;
};

/** Moves `bar` over the box of `grid` under `insetBlockStart`, measured against the containing block the two share. */
function placeOver(bar: HTMLElement, grid: HTMLElement, insetBlockStart: number, fill: boolean): void {
  const box = grid.getBoundingClientRect();
  const at = bar.getBoundingClientRect();
  const originTop = at.top - (Number.parseFloat(bar.style.top) || 0);
  const originLeft = at.left - (Number.parseFloat(bar.style.left) || 0);
  bar.style.top = `${box.top - originTop + grid.clientTop + insetBlockStart}px`;
  bar.style.left = `${box.left - originLeft + grid.clientLeft}px`;
  bar.style.width = `${grid.clientWidth}px`;
  bar.style.height = fill ? `${Math.max(0, grid.clientHeight - insetBlockStart)}px` : "";
}

/**
 * The error bar is a sibling of the grid element, as `role="grid"` owns only rows, and it lays itself over the grid box.
 * It unmounts with a focused control inside it; focus moves to the grid unless the user moved it elsewhere.
 */
export function ErrorBar({ gridRef, insetBlockStart, fill, direction, focusGrid, className, children }: ErrorBarProps) {
  const ref = useRef<HTMLDivElement>(null);
  const latest = useRef(focusGrid);
  useLayoutEffect(() => {
    latest.current = focusGrid;
  });
  useLayoutEffect(
    () => () => {
      if (ref.current !== null && ref.current.contains(document.activeElement)) latest.current();
    },
    [],
  );
  useLayoutEffect(() => {
    const bar = ref.current;
    const grid = gridRef.current;
    if (!bar || !grid) return;
    const place = () => placeOver(bar, grid, insetBlockStart, fill);
    // the grid's own scroll leaves its box in place
    const onScroll = (event: Event) => {
      if (!(event.target instanceof Node && grid.contains(event.target))) place();
    };
    place();
    // shortcut: a reflow that moves the grid without resizing it, its parent or the page is missed; observe the mover if one turns up
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(place);
    for (const element of [grid, grid.parentElement, document.documentElement]) if (element) observer?.observe(element);
    window.addEventListener("scroll", onScroll, { capture: true, passive: true });
    return () => {
      observer?.disconnect();
      window.removeEventListener("scroll", onScroll, { capture: true });
    };
  }, [gridRef, insetBlockStart, fill]);
  return (
    <div ref={ref} data-grid-error-state="" role="alert" dir={direction} className={className}>
      {children}
    </div>
  );
}
