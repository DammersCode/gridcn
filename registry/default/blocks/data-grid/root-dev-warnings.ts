import { useEffect, useRef } from "react";
import { isDev, warnDev } from "./is-dev";
import { useDataGridStore } from "./store";
import type { DataGridStoreState } from "./store/types";
import { viewShapeOf } from "./store/view-shape";

/** A warning line per toggle column prop that names no visible column while its toggle shows; empty outside development. */
function missingToggleColumns(s: DataGridStoreState): string {
  if (!isDev()) return "";
  const shows = (id: string | undefined) => id === undefined || s.visibleColumns.some((column) => column.id === id);
  const lines: string[] = [];
  if (s.groupLayout === null && viewShapeOf(s) !== null && !shows(s.treeColumn)) lines.push(`treeColumn "${s.treeColumn}" names no visible column, so the tree toggle shows in the first visible column. Pass the id of a visible column.`);
  if (s.renderDetail !== undefined && s.pivot === null && !shows(s.detailToggleColumn)) lines.push(`detailToggleColumn "${s.detailToggleColumn}" names no visible column, so the detail toggle shows in the first visible column. Pass the id of a visible column.`);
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

export function useUnnamedGridWarning(ariaLabel: string | undefined, ariaLabelledBy: string | undefined): void {
  const warned = useRef(false);
  useEffect(() => {
    if (!isDev() || warned.current || ariaLabel || ariaLabelledBy) return;
    warned.current = true;
    console.warn("[data-grid] The grid has no accessible name. Set aria-label or aria-labelledby on the grid.");
  }, [ariaLabel, ariaLabelledBy]);
}

export function useSecondRootWarning(): (storeHasRoot: boolean) => void {
  const warned = useRef(false);
  return (storeHasRoot) => {
    if (!isDev() || !storeHasRoot || warned.current) return;
    warned.current = true;
    console.warn("[data-grid] a second DataGridRoot mounted on a store that another root already serves; the last mount takes the keyboard, scroll, and focus commands. Give each grid its own store.");
  };
}
