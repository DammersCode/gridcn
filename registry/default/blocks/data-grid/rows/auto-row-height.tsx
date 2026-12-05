"use client";

import { useLayoutEffect, useRef, type ReactNode } from "react";
import type { StoreApi } from "zustand/vanilla";
import { useDataGridStore, useDataGridStoreApi } from "../store";
import { getInternalActions } from "../store/internal-actions";
import type { DataGridStoreState } from "../store/types";
import { dataIndexAt } from "../store/view-rows";

/** Marks a row whose height follows its cells. */
export const AUTO_HEIGHT_ATTR = "data-grid-auto-height";

const pendingMeasures = new WeakMap<object, Map<string, number>>();

/** Reports the px of an "auto" row; the reports of one tick reach the store in one write. */
function reportRowHeight(storeApi: StoreApi<DataGridStoreState>, rowId: string, px: number): void {
  const pending = pendingMeasures.get(storeApi);
  if (pending) {
    pending.set(rowId, px);
    return;
  }
  const batch = new Map([[rowId, px]]);
  pendingMeasures.set(storeApi, batch);
  queueMicrotask(() => {
    pendingMeasures.delete(storeApi);
    getInternalActions(storeApi)._measureRows(batch);
  });
}

/**
 * Sizes a data row whose `getRowHeight` returns "auto" to its cells: the row takes its content
 * height, at least `minHeight`, and each change of it reaches the row geometry. It renders a hidden span in the row to find the row element.
 */
export function AutoRowHeight({ row, rowId, viewRowIndex, minHeight }: { row: unknown; rowId: string; viewRowIndex: number; minHeight: number }): ReactNode {
  const storeApi = useDataGridStoreApi();
  const markerRef = useRef<HTMLSpanElement>(null);
  // read again only with a new geometry or row: a switch between "auto" and a number lays the rows out again
  const read = useRef<{ geometry: unknown; row: unknown; auto: boolean } | null>(null);
  const auto = useDataGridStore((s) => {
    if (read.current?.geometry !== s.rowGeometry || read.current.row !== row) {
      const dataIndex = dataIndexAt(s, viewRowIndex);
      read.current = { geometry: s.rowGeometry, row, auto: dataIndex !== undefined && getInternalActions(storeApi)._rowIsAuto(row, dataIndex) };
    }
    return read.current.auto;
  });
  useLayoutEffect(() => {
    const rowElement = markerRef.current?.parentElement;
    if (!auto || !rowElement) return undefined;
    const { style } = rowElement;
    style.alignSelf = "start";
    style.minHeight = `${minHeight}px`;
    rowElement.setAttribute(AUTO_HEIGHT_ATTR, "");
    // shortcut: a row that shares its track with an open detail row has a fixed height and keeps its last measure; measure the cells to lift this.
    const report = () => rowElement.offsetHeight > 0 && reportRowHeight(storeApi, rowId, rowElement.offsetHeight);
    report();
    const observer = new ResizeObserver(report);
    observer.observe(rowElement);
    return () => {
      observer.disconnect();
      style.alignSelf = "";
      style.minHeight = "";
      rowElement.removeAttribute(AUTO_HEIGHT_ATTR);
    };
  }, [auto, storeApi, rowId, minHeight]);
  return <span ref={markerRef} hidden />;
}
