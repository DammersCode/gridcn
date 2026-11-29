import { resolveColumnValidate } from "../cell-types/capabilities";
import { resolveBulkWrites, type BulkCandidate, type BulkResolution } from "../validation/validate-batch";
import type { AnyColumnDef, DataGridStoreState } from "./types";
import { dataIndexAt } from "./view-rows";
import { isPromise, refusePromise } from "./async-gate";
import { isColumnReadOnly } from "./compute";
import { reportCallbackError } from "./write-ack";

export type ClearWrite = { viewRowIndex: number; columnId: string; value: unknown };

/** Reads each column's `clearValue` on its first cell; a promise throws only for a cell the clear writes, as a read-only cell keeps its value. */
export function clearWriteReader(s: DataGridStoreState): (viewRowIndex: number, column: AnyColumnDef | undefined) => ClearWrite | null {
  const values = new Map<string, { value: unknown } | null>();
  return (viewRowIndex, column) => {
    if (!column) return null;
    let entry = values.get(column.id);
    if (entry === undefined) {
      const cellType = s.cellTypes[column.type ?? "text"];
      values.set(column.id, (entry = cellType ? { value: cellType.clearValue(column.options) } : null));
    }
    if (!entry) return null;
    if (isPromise(entry.value)) {
      const dataRowIndex = dataIndexAt(s, viewRowIndex);
      const row = dataRowIndex === undefined ? undefined : s.data[dataRowIndex];
      if (row !== undefined && !isColumnReadOnly(column, row)) refusePromise(entry.value, `clearValue of cell type "${column.type ?? "text"}" returned a promise, so the grid clears nothing. Return the empty value synchronously.`);
    }
    return { viewRowIndex, columnId: column.id, value: entry.value };
  };
}

/** Validates cleared cells like a paste: a rejected cell stays, a `validationMode: "warn"` column clears and flags it, and an async schema returns a Promise. */
export function resolveClearWrites(s: DataGridStoreState, writes: readonly ClearWrite[]): BulkResolution | Promise<BulkResolution> {
  const columns = new Map(s.columns.map((c) => [c.id, c] as const));
  const candidates: BulkCandidate[] = [];
  for (const write of writes) {
    const column = columns.get(write.columnId);
    const dataRowIndex = dataIndexAt(s, write.viewRowIndex);
    const row = dataRowIndex === undefined ? undefined : s.data[dataRowIndex];
    if (!column || row === undefined) continue;
    const validate = resolveColumnValidate(column, s.cellTypes[column.type ?? "text"]);
    candidates.push({ ...write, validate, row, rowId: s.getRowId(row, dataRowIndex!), warn: column.validationMode === "warn" });
  }
  return resolveBulkWrites(candidates, s);
}

/** Runs `apply` on the resolution at once, or after an async schema settles. */
export function resolveClearWritesThen(s: DataGridStoreState, writes: readonly ClearWrite[], apply: (resolved: BulkResolution) => void): void {
  const resolution = resolveClearWrites(s, writes);
  if (resolution instanceof Promise) void resolution.then(apply).catch((error: unknown) => reportCallbackError("a callback threw during the write, so the write is cancelled:", error));
  else apply(resolution);
}
