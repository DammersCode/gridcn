import { useCallback, useEffect, useRef } from "react";
import { warnDev } from "./is-dev";
import { isDensityMode, isUsableRowHeight } from "./rows/density";
import type { DensityMode } from "./types";
import { useDataGridStore } from "./store";
import type { DataGridStoreState } from "./store/types";
import { viewShapeOf } from "./store/view-shape";
import { BROWSER_HEIGHT_CAP_PX, exceedsBrowserCap, type RowGeometry } from "./virtualization/row-geometry";
// file-local declaration, so the literal below typechecks in consumers without @types/node
declare const process: { env: { NODE_ENV?: string | undefined } };

/** A warning line per toggle column prop that names no column while its toggle shows; a hidden column is no misuse, as the user can show it. Only reached in development. */
function missingToggleColumns(s: DataGridStoreState): string {
  const known = (id: string | undefined) => id === undefined || s.columns.some((column) => column.id === id);
  const lines: string[] = [];
  if (s.groupLayout === null && viewShapeOf(s) !== null && !known(s.treeToggleColumn)) lines.push(`treeToggleColumn "${s.treeToggleColumn}" names no column, so the tree toggle shows in the first visible column. Pass the id of a column.`);
  if (s.renderDetail !== undefined && s.pivot === null && !known(s.detailToggleColumn)) lines.push(`detailToggleColumn "${s.detailToggleColumn}" names no column, so the detail toggle shows in the first visible column. Pass the id of a column.`);
  return lines.join("\n");
}

function useToggleColumnWarningInDev(): void {
  const missing = useDataGridStore(missingToggleColumns);
  const warned = useRef(new Set<string>());
  useEffect(() => {
    for (const line of missing ? missing.split("\n") : []) {
      const prop = line.slice(0, line.indexOf(" "));
      if (warned.current.has(prop)) continue;
      warned.current.add(prop);
      warnDev(line);
    }
  }, [missing]);
}

function useRowHeightWarningInDev(rowHeight: number | undefined, densityHeight: number): void {
  const warned = useRef(false);
  useEffect(() => {
    if (warned.current || rowHeight === undefined || isUsableRowHeight(rowHeight)) return;
    warned.current = true;
    warnDev(`rowHeight ${rowHeight} is not a finite number >= 1, so the rows take the density height of ${densityHeight}px. Pass a finite number >= 1.`);
  }, [rowHeight, densityHeight]);
}

function useDensityWarningInDev(density: DensityMode | undefined): void {
  const warned = useRef(false);
  useEffect(() => {
    if (warned.current || density === undefined || isDensityMode(density)) return;
    warned.current = true;
    warnDev(`density "${String(density)}" is not "compact", "default", or "comfortable", so the grid uses the default heights.`);
  }, [density]);
}

function useUnnamedGridWarningInDev(ariaLabel: string | undefined, ariaLabelledBy: string | undefined): void {
  const warned = useRef(false);
  useEffect(() => {
    if (warned.current || ariaLabel || ariaLabelledBy) return;
    warned.current = true;
    console.warn("[data-grid] The grid has only the default accessible name. Set aria-label or aria-labelledby on the grid.");
  }, [ariaLabel, ariaLabelledBy]);
}

export function useSecondRootWarning(): (storeHasRoot: boolean) => void {
  const warned = useRef(false);
  return useCallback((storeHasRoot) => {
    if (process.env.NODE_ENV === "production" || !storeHasRoot || warned.current) return;
    warned.current = true;
    console.warn("[data-grid] a second DataGridRoot mounted on a store that another root already serves; the last mount takes the keyboard, scroll, and focus commands. Give each grid its own store.");
  }, []);
}

// Firefox gives an element taller than about 17.9 million px a height of 0; Chromium clamps at 33.5 million.
const BROWSER_HEIGHT_LIMIT_WARN_PX = 17_800_000;
const CHROMIUM_HEIGHT_LIMIT_PX = 33_554_400;

/** Warns when the rows pass the browser height limit; true when it warned. */
function warnHeightLimit(rowCount: number, rowHeight: number, rowGeometry: RowGeometry): boolean {
  if (rowGeometry.uniform === null) {
    if (!exceedsBrowserCap(rowGeometry.total)) return false;
    warnDev(`the rows need ${rowGeometry.total}px of scroll height with getRowHeight or open detail rows, which is above the browser height limit of about 15 million px; with enableScrollScaling={false} the rows past it are unreachable by scrolling. Remove enableScrollScaling={false}, show fewer rows, return smaller heights, or open fewer detail rows.`);
    return true;
  }
  if (rowCount * rowHeight <= BROWSER_HEIGHT_LIMIT_WARN_PX) return false;
  // Two significant digits, so a large row height still names a nonzero row count.
  const roundDown = (px: number) => {
    const rows = Math.floor(px / rowHeight);
    const step = 10 ** Math.max(0, Math.floor(Math.log10(Math.max(rows, 1))) - 1);
    return (Math.floor(rows / step) * step).toLocaleString("en-US");
  };
  warnDev(`${rowCount} rows at ${rowHeight}px need ${rowCount * rowHeight}px of scroll height, which is above the browser height limit (about 17.9 million px in Firefox, 33.5 million px in Chromium). Firefox shows no scroll range above about ${roundDown(BROWSER_HEIGHT_LIMIT_WARN_PX)} rows at this row height. Chromium cannot reach the rows past about ${roundDown(CHROMIUM_HEIGHT_LIMIT_PX)}. The Row limits page (https://gridcn.vercel.app/docs/performance/row-limits) lists the limits.`);
  return true;
}

/** Warns once when rows are out of reach with `enableScrollScaling={false}`, or, while scaled, when the scrollbar skips rows. */
function useHeightLimitWarningInDev(enableScrollScaling: boolean, rowCount: number, rowHeight: number, rowGeometry: RowGeometry): void {
  const warned = useRef(false);
  useEffect(() => {
    if (warned.current) return;
    if (!enableScrollScaling) warned.current = warnHeightLimit(rowCount, rowHeight, rowGeometry);
    // The scaled range is about 15 million px, so past that many rows one scrollbar px spans more than one row.
    else if (rowCount > BROWSER_HEIGHT_CAP_PX) {
      warned.current = true;
      warnDev(`${rowCount} rows need more than one row per px of the scaled scroll range of about 15 million px, so a scrollbar drag skips rows. The keyboard, the wheel, and api.scrollTo still reach every row. Show fewer rows at once, or page them.`);
    }
  }, [enableScrollScaling, rowCount, rowHeight, rowGeometry]);
}

/** Rows past which a grid without virtualization warns: each one mounts its cells. */
export const UNVIRTUALIZED_ROW_WARNING = 1000;

function useUnvirtualizedWarningInDev(enableVirtualization: boolean, rowCount: number): void {
  const warned = useRef(false);
  useEffect(() => {
    if (warned.current || enableVirtualization || rowCount <= UNVIRTUALIZED_ROW_WARNING) return;
    warned.current = true;
    warnDev(`enableVirtualization={false} mounts all ${rowCount} rows. Keep virtualization on above ${UNVIRTUALIZED_ROW_WARNING} rows, or page them. A server source in scroll mode fetches every row.`);
  }, [enableVirtualization, rowCount]);
}

const off = () => {};
// a production bundle folds each to `off`, so it drops the hook calls along with the checks; a build with no `process` gets `off` too
export const useToggleColumnWarning: typeof useToggleColumnWarningInDev = typeof process !== "undefined" && process.env.NODE_ENV !== "production" ? useToggleColumnWarningInDev : off;
export const useRowHeightWarning: typeof useRowHeightWarningInDev = typeof process !== "undefined" && process.env.NODE_ENV !== "production" ? useRowHeightWarningInDev : off;
export const useDensityWarning: typeof useDensityWarningInDev = typeof process !== "undefined" && process.env.NODE_ENV !== "production" ? useDensityWarningInDev : off;
export const useUnnamedGridWarning: typeof useUnnamedGridWarningInDev = typeof process !== "undefined" && process.env.NODE_ENV !== "production" ? useUnnamedGridWarningInDev : off;
export const useUnvirtualizedWarning: typeof useUnvirtualizedWarningInDev = typeof process !== "undefined" && process.env.NODE_ENV !== "production" ? useUnvirtualizedWarningInDev : off;
export const useHeightLimitWarning: typeof useHeightLimitWarningInDev = typeof process !== "undefined" && process.env.NODE_ENV !== "production" ? useHeightLimitWarningInDev : off;
