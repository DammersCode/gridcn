"use client";

import { useLayoutEffect, useRef, type CSSProperties, type ReactNode } from "react";
import { GRID_ATTR } from "./data-attributes";

type ErrorBarProps = {
  focusGrid: () => void;
  /** The `aria-rowindex` of the bar's row, after the header rows and the pinned-top rows. */
  ariaRowIndex: number;
  columnCount: number;
  /** Receives the height of the bar's row on mount and on each resize. */
  onHeight?: ((height: number) => void) | undefined;
  /** Places the bar's row in the grid. */
  rowClassName: string;
  /** The look of the bar. */
  className: string;
  style: CSSProperties;
  children: ReactNode;
};

/**
 * A grid owns only rows, so the alert sits in a row with one cell that spans every column.
 * The bar unmounts with a focused control inside it; focus moves to the grid unless the user moved it elsewhere.
 */
export function ErrorBar({ focusGrid, ariaRowIndex, columnCount, onHeight, rowClassName, className, style, children }: ErrorBarProps) {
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
    const row = ref.current;
    if (!onHeight || !row) return;
    onHeight(row.offsetHeight);
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => onHeight(row.offsetHeight));
    observer.observe(row);
    return () => observer.disconnect();
  }, [onHeight]);
  return (
    <div ref={ref} role="row" aria-rowindex={ariaRowIndex} className={rowClassName} style={style}>
      <div role="gridcell" aria-colindex={1} aria-colspan={Math.max(1, columnCount)} className="flex flex-1 flex-col">
        <div {...{ [GRID_ATTR.errorState]: "" }} role="alert" className={className}>
          {children}
        </div>
      </div>
    </div>
  );
}
