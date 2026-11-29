import { callIsolated } from "./write-ack";
import type { DataGridStoreState, RowActionName, RowActionResult, RowActionSkipReason } from "./types";

/** Calls `onRowActionSkipped` and returns the failed result; a throw or a rejection of the handler goes to `reportError`. */
export function reportRowActionSkipped(state: Pick<DataGridStoreState, "onRowActionSkipped">, action: RowActionName, reason: RowActionSkipReason, count?: number): RowActionResult {
  const handler = state.onRowActionSkipped;
  if (handler) callIsolated("onRowActionSkipped threw:", () => handler(count === undefined ? { action, reason } : { action, reason, count }));
  return { ok: false, reason };
}
