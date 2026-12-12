"use client";

import { useLayoutEffect, useRef, type CSSProperties, type ReactNode } from "react";

type ErrorBarProps = {
  focusGrid: () => void;
  /** The last `aria-rowindex` of the grid: the bar's row follows every other row in the DOM. */
  ariaRowIndex: number;
  columnCount: number;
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
export function ErrorBar({ focusGrid, ariaRowIndex, columnCount, rowClassName, className, style, children }: ErrorBarProps) {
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
  return (
    <div ref={ref} role="row" aria-rowindex={ariaRowIndex} className={rowClassName} style={style}>
      <div role="gridcell" aria-colindex={1} aria-colspan={Math.max(1, columnCount)} className="h-full">
        <div data-grid-error-state="" role="alert" className={className}>
          {children}
        </div>
      </div>
    </div>
  );
}
