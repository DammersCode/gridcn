"use client";

import { useLayoutEffect, useRef, type ReactNode } from "react";
import { useDataGridStore, useDataGridRawStore } from "../store";
import { getInternalActions } from "../store/internal-actions";
import { dataIndexAt } from "../store/view-rows";
import { batchedReports, observeSize } from "./measure-size";

/** Marks a row whose height follows its cells. */
export const AUTO_HEIGHT_ATTR = "data-grid-auto-height";

/** Reports the px of an "auto" row; the reports of one tick reach the store in one write. */
const reportRowHeight = batchedReports((storeApi, reports) => getInternalActions(storeApi)._measureRows(reports));

/**
 * Sizes a data row whose `getRowHeight` returns "auto" to its cells: the row takes its content
 * height, at least `minHeight`, and each change of it reaches the row geometry. It renders a hidden span in the row to find the row element.
 */
export function AutoRowHeight({ row, rowId, viewRowIndex, minHeight }: { row: unknown; rowId: string; viewRowIndex: number; minHeight: number }): ReactNode {
  const storeApi = useDataGridRawStore();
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
    // Read after every row of the commit wrote its styles: a read per write forced a layout per mounted row.
    let live = true;
    queueMicrotask(() => live && report());
    const unobserve = observeSize(storeApi, rowElement, report);
    return () => {
      live = false;
      unobserve();
      style.alignSelf = "";
      style.minHeight = "";
      rowElement.removeAttribute(AUTO_HEIGHT_ATTR);
    };
  }, [auto, storeApi, rowId, minHeight]);
  return <span ref={markerRef} hidden />;
}
