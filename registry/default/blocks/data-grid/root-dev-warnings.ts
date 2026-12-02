import { useEffect, useRef } from "react";
import { warnDev } from "./is-dev";
import { isDensityMode, isUsableRowHeight } from "./rows/density";
import type { DensityMode } from "./types";
import { useDataGridStore } from "./store";
import type { DataGridStoreState } from "./store/types";
import { viewShapeOf } from "./store/view-shape";
// file-local declaration, so the literal below typechecks in consumers without @types/node
declare const process: { env: { NODE_ENV?: string | undefined } };

/** A warning line per toggle column prop that names no column while its toggle shows; a hidden column is no misuse, as the user can show it. Empty outside development. */
function missingToggleColumns(s: DataGridStoreState): string {
  if (process.env.NODE_ENV === "production") return "";
  const known = (id: string | undefined) => id === undefined || s.columns.some((column) => column.id === id);
  const lines: string[] = [];
  if (s.groupLayout === null && viewShapeOf(s) !== null && !known(s.treeColumn)) lines.push(`treeColumn "${s.treeColumn}" names no column, so the tree toggle shows in the first visible column. Pass the id of a column.`);
  if (s.renderDetail !== undefined && s.pivot === null && !known(s.detailToggleColumn)) lines.push(`detailToggleColumn "${s.detailToggleColumn}" names no column, so the detail toggle shows in the first visible column. Pass the id of a column.`);
  return lines.join("\n");
}

export function useToggleColumnWarning(): void {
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

export function useRowHeightWarning(rowHeight: number | undefined, densityHeight: number): void {
  const warned = useRef(false);
  useEffect(() => {
    if (process.env.NODE_ENV === "production" || warned.current || rowHeight === undefined || isUsableRowHeight(rowHeight)) return;
    warned.current = true;
    warnDev(`rowHeight ${rowHeight} is not a finite number >= 1, so the rows take the density height of ${densityHeight}px. Pass a finite number >= 1.`);
  }, [rowHeight, densityHeight]);
}

export function useDensityWarning(density: DensityMode | undefined): void {
  const warned = useRef(false);
  useEffect(() => {
    if (process.env.NODE_ENV === "production" || warned.current || density === undefined || isDensityMode(density)) return;
    warned.current = true;
    warnDev(`density "${String(density)}" is not "compact", "default", or "comfortable", so the grid uses the default heights.`);
  }, [density]);
}

export function useUnnamedGridWarning(ariaLabel: string | undefined, ariaLabelledBy: string | undefined): void {
  const warned = useRef(false);
  useEffect(() => {
    if (process.env.NODE_ENV === "production" || warned.current || ariaLabel || ariaLabelledBy) return;
    warned.current = true;
    console.warn("[data-grid] The grid has only the default accessible name. Set aria-label or aria-labelledby on the grid.");
  }, [ariaLabel, ariaLabelledBy]);
}

export function useSecondRootWarning(): (storeHasRoot: boolean) => void {
  const warned = useRef(false);
  return (storeHasRoot) => {
    if (process.env.NODE_ENV === "production" || !storeHasRoot || warned.current) return;
    warned.current = true;
    console.warn("[data-grid] a second DataGridRoot mounted on a store that another root already serves; the last mount takes the keyboard, scroll, and focus commands. Give each grid its own store.");
  };
}
