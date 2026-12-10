import type { StoreApi } from "zustand/vanilla";
import type { CellRef, ViewCoord } from "../types";
import { isThenable } from "./async-gate";
import { writableEditTarget } from "./commit";
import { holdInSlot, supersede, type GateRun, type GateSlot, type GateTracker } from "./gate-signal";
import { resolveCellRef, type RowIndexCache } from "./row-index";
import type { DataGridStoreState } from "./types";
import { reportCallbackError } from "./write-ack";
import { gestureRefusal } from "./write-refusal";

type Proceed = (now: DataGridStoreState, coord: ViewCoord) => void;
/** One edit start: the cell, and whether an activation cell type asks. */
export type EditRequest = { coord: ViewCoord; ref: CellRef; activation: boolean };
type EditSession = NonNullable<DataGridStoreState["editing"]>;

type EditStartDeps = {
  getStore: () => StoreApi<DataGridStoreState>;
  gates: GateTracker;
  rowIndexCache: RowIndexCache;
};

/** The cursor moved off the cell, or the grid turned read-only or held, while `onBeforeEditStart` decided. */
function cursorLeft(now: DataGridStoreState, rowIndexCache: RowIndexCache, ref: CellRef, askedActive: ViewCoord | null): boolean {
  if (gestureRefusal(now)) return true;
  const active = now.activeCell;
  if (active === askedActive) return false;
  const coord = resolveCellRef(now, rowIndexCache, ref);
  return !coord || !active || active.row !== coord.row || active.col !== coord.col;
}

/** The edit start gate of one store: `onBeforeEditStart`, the editor session count, and the session that reports its own end. */
export function createEditStart({ getStore, gates, rowIndexCache }: EditStartDeps) {
  const slot: GateSlot = { run: null };
  // The session whose end commit/cancel report themselves; the edit-end subscription skips it.
  let selfReportedSession: DataGridStoreState["editing"] = null;
  let editSessionCount = 0;
  const holdEditStart = (run: GateRun, verdict: PromiseLike<boolean | void>, { ref, activation, askedActive }: EditRequest & { askedActive: ViewCoord | null }, proceed: Proceed): void => {
    const finish = holdInSlot(gates, slot, run);
    verdict.then(
      (allowed) => {
        if (!finish() || allowed === false) return;
        const now = getStore().getState();
        const coord = resolveCellRef(now, rowIndexCache, ref);
        const target = coord && writableEditTarget(now, coord);
        if (!coord || !target || Boolean(target.cellType.activate) !== activation) return;
        const active = now.activeCell;
        if (active !== askedActive && !(active && active.row === coord.row && active.col === coord.col)) return;
        proceed(now, coord);
      },
      (error: unknown) => {
        if (!finish()) return;
        reportCallbackError("onBeforeEditStart rejected, so the edit does not start:", error);
      },
    );
  };
  return {
    slot,
    isSelfReported: (session: DataGridStoreState["editing"]): boolean => session === selfReportedSession,
    openEditor(s: DataGridStoreState, coord: ViewCoord, { rowId, columnId }: CellRef, initialText: string | undefined): void {
      const store = getStore();
      if (s.editing) store.getState().actions.cancelEditing();
      // every way into an edit passes here; before the editor mounts, so a popup is placed at the scrolled cell
      store.getState().scrollToCellImpl?.(coord);
      store.setState({
        editing: { coord, rowId, columnId, initialText, session: ++editSessionCount },
        editingError: null,
        editingRejectionCount: 0,
        activeCell: coord,
      });
    },
    /** Runs `onBeforeEditStart` for a cell, then `proceed` when it allows (at once for a sync verdict, after the promise for an async one). */
    ask(s: DataGridStoreState, request: EditRequest, proceed: Proceed): void {
      const { coord, ref } = request;
      const gate = s.onBeforeEditStart;
      if (gate) {
        supersede(gates, slot);
        const run = gates.begin("onBeforeEditStart", (now) => cursorLeft(now, rowIndexCache, ref, s.activeCell));
        let verdict: ReturnType<typeof gate>;
        try {
          verdict = gate({ ...ref, viewRowIndex: coord.row, viewColumnIndex: coord.col }, { signal: run.signal });
        } catch (error) {
          run.cancel();
          reportCallbackError("onBeforeEditStart threw, so the edit does not start:", error);
          return;
        }
        if (verdict === false) return;
        if (isThenable<boolean | void>(verdict)) {
          holdEditStart(run, verdict, { ...request, askedActive: s.activeCell }, proceed);
          return;
        }
      }
      proceed(s, coord);
    },
    endSession(session: EditSession, write: () => void): void {
      selfReportedSession = session;
      try {
        write();
      } finally {
        selfReportedSession = null;
      }
    },
  };
}

export type EditStart = ReturnType<typeof createEditStart>;
