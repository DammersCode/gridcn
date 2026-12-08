"use client";

import { useCallback, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { getCellValue } from "../columns/column-helpers";
import type { AnyColumnDef } from "../store";
import { useDataGridRawStore } from "../store";
import type { GetCellClassName, GetRowClassName, RowClassNameCtx } from "../types";
import { dataIndexOf } from "../store/view-rows";
import { callOnce } from "../store/write-ack";

type ClassNameHooks = {
  getRowClassName: GetRowClassName<unknown> | undefined;
  getCellClassName: GetCellClassName<unknown> | undefined;
};

/** Reads the row class; `revision` changes when the class hooks return different classes. */
export type RowClassNameReader = (ctx: RowClassNameCtx<unknown>, revision: number) => string | undefined;
/** Reads the cell class; `revision` changes when the class hooks return different classes, so a memoized cell that passes it re-reads. */
export type CellClassNameReader = (ctx: Parameters<GetCellClassName<unknown>>[0], revision?: number) => string | undefined;

/** The rows and columns that a render pass paints, for the class name revision. */
export type RenderedRows = { viewRowIndices: readonly number[]; rowIds: readonly (string | undefined)[]; columns: readonly AnyColumnDef[] };

/** A class name hook that throws gives no extra class. */
export const safeClass = (scope: object | undefined, hook: string, call: () => string | undefined): string | undefined => callOnce(scope, hook, call, () => undefined);

function classNameSignature(
  hooks: ClassNameHooks,
  data: readonly unknown[],
  viewIndex: ArrayLike<number>,
  { viewRowIndices, rowIds, columns }: RenderedRows,
): string {
  const parts: (string | undefined)[] = [];
  viewRowIndices.forEach((viewRowIndex, i) => {
    const dataIndex = dataIndexOf(viewIndex, viewRowIndex);
    const row = dataIndex === undefined ? undefined : data[dataIndex];
    const rowId = rowIds[i];
    if (row === undefined || rowId === undefined || dataIndex === undefined) return;
    parts.push(hooks.getRowClassName?.({ row, rowId, viewRowIndex, dataRowIndex: dataIndex }));
    if (hooks.getCellClassName === undefined) return;
    for (const column of columns) {
      parts.push(hooks.getCellClassName({ value: getCellValue<unknown, typeof column>(row, column), row, column, rowId, columnId: column.id, viewRowIndex }));
    }
  });
  return JSON.stringify(parts);
}

/**
 * Reads `getRowClassName` and `getCellClassName` through a ref, so an inline callback leaves the memoized
 * rows alone. `revision` increments when a new callback returns different classes for the rendered rows;
 * pass it to rows and cells to re-render them. With `catchThrows` false, a throw of a hook reaches the app.
 */
export function useClassNameRevision(hooks: ClassNameHooks, renderedRef: RefObject<RenderedRows | null>, catchThrows: boolean) {
  const storeApi = useDataGridRawStore();
  const latest = useRef(hooks);
  const previous = useRef(hooks);
  const [revision, setRevision] = useState(0);

  useLayoutEffect(() => {
    latest.current = hooks;
    const before = previous.current;
    previous.current = hooks;
    if (before.getRowClassName === hooks.getRowClassName && before.getCellClassName === hooks.getCellClassName) return;
    const rendered = renderedRef.current;
    if (rendered === null) return;
    const { data, viewIndex } = storeApi.getState();
    let changed = true;
    try {
      changed = classNameSignature(before, data, viewIndex, rendered) !== classNameSignature(hooks, data, viewIndex, rendered);
    } catch {
      // a throw counts as a change: the readers run the hooks again and report it
    }
    if (changed) setRevision((r) => r + 1);
  }, [hooks, renderedRef, storeApi]);

  const getRowClassName = useCallback<RowClassNameReader>((ctx) => safeClass(catchThrows ? storeApi.getState().dataWrite : undefined, "getRowClassName", () => latest.current.getRowClassName?.(ctx)), [storeApi, catchThrows]);
  const getCellClassName = useCallback<CellClassNameReader>((ctx) => safeClass(catchThrows ? storeApi.getState().dataWrite : undefined, "getCellClassName", () => latest.current.getCellClassName?.(ctx)), [storeApi, catchThrows]);
  const hasRowHook = hooks.getRowClassName !== undefined;
  const hasCellHook = hooks.getCellClassName !== undefined;
  return useMemo(
    () => ({ getRowClassName: hasRowHook ? getRowClassName : undefined, getCellClassName: hasCellHook ? getCellClassName : undefined, revision }),
    [hasRowHook, hasCellHook, getRowClassName, getCellClassName, revision],
  );
}
