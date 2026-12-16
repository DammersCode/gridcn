import type { StoreApi } from "zustand/vanilla";
import { cellErrorKey, EMPTY_CELL_ERRORS, flashCellKey, flashKeyRowId, mergeCellErrors, rowIdAtViewRow } from "./compute";
import type { CellRef } from "../types";
import type { DataGridActions, DataGridInternalActions, DataGridStoreState } from "./types";

type Access = { set: StoreApi<DataGridStoreState>["setState"]; get: StoreApi<DataGridStoreState>["getState"] };

/** The cell flashes of one store: their expiry sweep, the one-frame replay of a live key, and their cleanup. */
export function createFlashCells({ set, get }: Access) {
  const flashExpiry = new Map<string, number>();
  let sweepTimer: ReturnType<typeof setTimeout> | undefined;
  let sweepDue = Infinity;
  const replayKeys = new Set<string>();
  let replayFrame: number | undefined;
  const sweep = () => {
    sweepTimer = undefined;
    sweepDue = Infinity;
    const now = Date.now();
    const expired: string[] = [];
    for (const [key, expiry] of flashExpiry) {
      if (expiry <= now) expired.push(key);
      else if (expiry < sweepDue) sweepDue = expiry;
    }
    for (const key of expired) flashExpiry.delete(key);
    if (sweepDue !== Infinity) sweepTimer = setTimeout(sweep, sweepDue - now);
    const current = get().flashingCells;
    if (!expired.some((key) => current.has(key))) return;
    const lifted = new Set(current);
    for (const key of expired) lifted.delete(key);
    set({ flashingCells: lifted });
  };
  const replay = () => {
    replayFrame = undefined;
    const current = get().flashingCells;
    const restored = new Set(current);
    for (const key of replayKeys) if (flashExpiry.has(key)) restored.add(key);
    replayKeys.clear();
    if (restored.size !== current.size) set({ flashingCells: restored });
  };
  /** Arms the expiry and replay of `cells` and returns the next `flashingCells`, or `null` for no cells; the caller writes it. */
  const nextFlashingCells = (cells: readonly CellRef[], durationMs = 1400): ReadonlySet<string> | null => {
    if (cells.length === 0) return null;
    const live = get().flashingCells;
    const next = new Set(live);
    const expiry = Date.now() + durationMs;
    let replayed = false;
    for (const { rowId, columnId } of cells) {
      const key = flashCellKey(rowId, columnId);
      // A live key leaves the set for one frame so its animation restarts.
      if (live.has(key)) {
        next.delete(key);
        replayKeys.add(key);
        replayed = true;
      } else next.add(key);
      flashExpiry.set(key, expiry);
    }
    if (expiry < sweepDue) {
      clearTimeout(sweepTimer);
      sweepDue = expiry;
      sweepTimer = setTimeout(sweep, durationMs);
    }
    if (replayed && replayFrame === undefined) replayFrame = requestAnimationFrame(replay);
    return next;
  };
  const flashCells: DataGridActions["flashCells"] = (cells, durationMs) => {
    const next = nextFlashingCells(cells, durationMs);
    if (next) set({ flashingCells: next });
  };
  const dispose = (): void => {
    clearTimeout(sweepTimer);
    sweepTimer = undefined;
    sweepDue = Infinity;
    if (replayFrame !== undefined) cancelAnimationFrame(replayFrame);
    replayFrame = undefined;
    replayKeys.clear();
    flashExpiry.clear();
  };
  return { flashCells, nextFlashingCells, dispose };
}

/** Drops the flashes of the rows outside `keptViewRows`. */
export function pruneFlashingCells({ set, get }: Access, keptViewRows: Parameters<DataGridInternalActions["_pruneFlashingCells"]>[0]): void {
  const s = get();
  if (s.flashingCells.size === 0) return;
  const keptRowIds = new Set<string>();
  for (const viewRow of keptViewRows) {
    const rowId = rowIdAtViewRow(s, viewRow);
    if (rowId !== undefined) keptRowIds.add(rowId);
  }
  const next = new Set(s.flashingCells);
  for (const key of next) {
    if (!keptRowIds.has(flashKeyRowId(key))) next.delete(key);
  }
  if (next.size === s.flashingCells.size) return;
  set({ flashingCells: next });
}

/** The actions that set and clear the error marks of cells. */
export function createCellErrorActions({ set, get }: Access): Pick<DataGridActions, "setCellErrors" | "clearCellErrors"> {
  return {
    setCellErrors(errors) {
      if (errors.length === 0) return;
      set({ cellErrors: mergeCellErrors(get().cellErrors, errors) });
    },
    clearCellErrors(targets) {
      const s = get();
      if (s.cellErrors.size === 0) return;
      if (!targets) {
        set({ cellErrors: EMPTY_CELL_ERRORS });
        return;
      }
      if (targets.length === 0) return;
      const next = new Map(s.cellErrors);
      let changed = false;
      for (const target of targets) {
        if (next.delete(cellErrorKey(target.rowId, target.columnId))) changed = true;
      }
      if (changed) set({ cellErrors: next });
    },
  };
}
