import type { CellRef } from "../types";
import type { ValidateResult } from "../validation/validate-cell";
import { cellErrorKey } from "./compute";
import type { GateTracker } from "./gate-signal";
import type { DataGridStoreState } from "./types";
import { reportCallbackError } from "./write-ack";

/** Holds the async schema answers of single-cell writes under the `validate` gate. */
export function createVerdictHold(gates: GateTracker, get: () => DataGridStoreState) {
  const newestByCell = new Map<string, number>();
  let token = 0;

  /** `apply` runs with the answer unless the grid turned readOnly or `stale` says a newer state replaced the write. */
  const hold = <T>(pending: Promise<ValidateResult>, stale: (now: DataGridStoreState) => boolean, apply: (verdict: ValidateResult) => T | PromiseLike<T>): Promise<T | null> => {
    const run = gates.begin("validate", (now) => now.readOnly);
    gates.hold(run);
    const aborted = new Promise<null>((resolve) => run.signal.addEventListener("abort", () => resolve(null), { once: true }));
    return Promise.race([pending, aborted])
      .then((verdict) => {
        gates.settle(run);
        const now = get();
        return verdict === null || run.aborted || now.readOnly || stale(now) ? null : apply(verdict);
      })
      .catch((error: unknown) => {
        reportCallbackError("a callback threw during the write, so the write is cancelled:", error);
        return null;
      });
  };

  return {
    /** Whether a single-cell write waits for its answer. */
    holdsCells: () => newestByCell.size > 0,
    /** {@link hold} for a single-cell write to `cell`; a newer write to the same cell drops the older answer. */
    holdCell<T>(cell: CellRef, pending: Promise<ValidateResult>, apply: (verdict: ValidateResult) => T | PromiseLike<T>): Promise<T | null> {
      const key = cellErrorKey(cell.rowId, cell.columnId);
      const mine = ++token;
      newestByCell.set(key, mine);
      const drop = () => {
        if (newestByCell.get(key) === mine) newestByCell.delete(key);
      };
      return hold(pending, () => newestByCell.get(key) !== mine, (verdict) => {
        drop();
        return apply(verdict);
      }).finally(drop);
    },
    /** Drops the held answer of `cell`: a write that needed no wait replaced it. */
    release: (cell: CellRef) => void newestByCell.delete(cellErrorKey(cell.rowId, cell.columnId)),
  };
}
