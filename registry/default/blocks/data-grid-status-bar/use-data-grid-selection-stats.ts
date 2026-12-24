"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  getCellValue,
  useDataGridCellTypes,
  useDataGridSelection,
  useDataGridViewIndex,
  useDataGridVisibleColumns,
  type AnyColumnDef,
} from "@/registry/default/blocks/data-grid/data-grid";
import { pivotCellAt, rowAtViewRow, selectionRects, useDataGridSelector } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { at } from "@/registry/default/blocks/data-grid/data-grid-sdk-shared";
import { computeSelectionStats, EMPTY_SELECTION_STATS, type SelectionStats } from "./compute-selection-stats";

/** Total rect area up to which the walk runs at once; above it, the settle timer defers it. */
export const IMMEDIATE_SELECTION_CELL_LIMIT = 5_000;
/** Trailing delay in ms before a large selection's walk runs, after the last selection change. */
export const SELECTION_STATS_SETTLE_MS = 150;

/**
 * Aggregates (count, sum, avg, min, max) over the selected cells, recomputed after the selection
 * settles: at once for up to {@link IMMEDIATE_SELECTION_CELL_LIMIT} cells, else on a
 * {@link SELECTION_STATS_SETTLE_MS} ms trailing timer. Stops at `MAX_STATUS_CELLS` and flags
 * `approximate`. See {@link computeSelectionStats} for the field semantics.
 */
export function useDataGridSelectionStats(): SelectionStats {
  const shownSelection = useDataGridSelection();
  const shownViewIndex = useDataGridViewIndex();
  const checked = useDataGridSelector((s) => s.treeChecks?.checked);
  const unloaded = useDataGridSelector((s) => s.treeChecks?.count === null);
  const visibleColumns = useDataGridVisibleColumns();
  const cellTypes = useDataGridCellTypes();
  const data = useDataGridSelector((s) => s.data);
  const groupLayout = useDataGridSelector((s) => s.groupLayout);
  // Under checkSubtree the checked rows that have no view row (under a closed parent) follow the view as extra rows.
  const viewIndex = useMemo(() => {
    if (!checked?.length) return shownViewIndex;
    const shown = new Set(shownViewIndex);
    const extra = checked.filter((dataRow) => !shown.has(dataRow));
    return extra.length > 0 ? [...shownViewIndex, ...extra] : shownViewIndex;
  }, [checked, shownViewIndex]);
  const [stats, setStats] = useState(EMPTY_SELECTION_STATS);
  const computeRef = useRef<() => void>(() => {});
  const timerRef = useRef<number | undefined>(undefined);
  const scopeRef = useRef<readonly unknown[]>([]);

  useEffect(
    () => () => {
      window.clearTimeout(timerRef.current);
      timerRef.current = undefined;
    },
    [],
  );


  useEffect(() => {
    const columns: readonly AnyColumnDef[] = visibleColumns;
    const rects = selectionRects(shownSelection, shownViewIndex.length, columns.length);
    const extraRows = viewIndex.length - shownViewIndex.length;
    if (extraRows > 0) rects.push({ x: 0, y: shownViewIndex.length, width: columns.length, height: extraRows });
    let area = 0;
    for (const rect of rects) area += rect.width * rect.height;
    if (area === 0) {
      window.clearTimeout(timerRef.current);
      timerRef.current = undefined;
      setStats(EMPTY_SELECTION_STATS);
      return;
    }
    const compute = () => {
      const result = computeSelectionStats({
          rects,
          rowCount: viewIndex.length,
          colCount: columns.length,
          valueAt: (viewRow, viewCol) => {
            const column = at(columns, viewCol);
            if (column.selectable === false) return undefined;
            const pivotCell = pivotCellAt({ viewIndex, groupLayout }, viewRow, column);
            if (pivotCell !== undefined) return pivotCell;
            const row = rowAtViewRow({ viewIndex, data }, viewRow);
            if (row === undefined) return undefined;
            return getCellValue<unknown, AnyColumnDef>(row, column);
          },
          isEmptyAt: (viewCol, value) => {
            const column = at(columns, viewCol);
            const cellType = cellTypes[column.type ?? "text"] ?? cellTypes["text"];
            if (cellType === undefined) throw new TypeError("[data-grid-status-bar] the grid has no text cell type");
            return cellType.isEmpty(value);
          },
          columnIdAt: (viewCol) => at(columns, viewCol).id,
        });
      // A checked server tree row with unloaded descendants leaves rows out of the walk.
      setStats(unloaded && checked?.length ? { ...result, approximate: true, unloaded: true } : result);
    };
    // Rect area is an upper bound on the union, so overlapping selections can defer to
    // the timer with a small real walk; an exact union count would cost the walk itself.
    if (area <= IMMEDIATE_SELECTION_CELL_LIMIT) {
      window.clearTimeout(timerRef.current);
      timerRef.current = undefined;
      compute();
      return;
    }
    computeRef.current = compute;
    // only a selection or column change restarts the settle timer; a live data write keeps it, or a fast feed would starve the walk
    const scope = [shownSelection, visibleColumns];
    const scopeChanged = scope.some((value, index) => value !== scopeRef.current[index]);
    scopeRef.current = scope;
    if (timerRef.current !== undefined && !scopeChanged) return;
    window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = undefined;
      computeRef.current();
    }, SELECTION_STATS_SETTLE_MS);
  }, [shownSelection, shownViewIndex, viewIndex, checked, unloaded, visibleColumns, cellTypes, data, groupLayout]);

  return stats;
}
