import { isThenable } from "./async-gate";
import type { DataGridStoreState, RowActionName, RowActionResult, RowActionSkipReason } from "./types";

/** Calls `onRowActionSkipped` and returns the failed result; a throwing handler logs a console error. */
export function reportRowActionSkipped(state: Pick<DataGridStoreState, "onRowActionSkipped">, action: RowActionName, reason: RowActionSkipReason, count?: number): RowActionResult {
  const handler = state.onRowActionSkipped;
  if (handler) {
    const report = (error: unknown) => console.error("[data-grid] onRowActionSkipped threw:", error);
    try {
      const result: unknown = handler(count === undefined ? { action, reason } : { action, reason, count });
      if (isThenable(result)) void result.then(undefined, report);
    } catch (error) {
      report(error);
    }
  }
  return { ok: false, reason };
}
