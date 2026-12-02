import type { StoreApi } from "zustand";
import type { GridRect } from "../types";
import { nextAnnouncement } from "./announcements";
import type { DataGridStoreState } from "./types";

/** Default of `maxWriteCells`. */
export const DEFAULT_MAX_WRITE_CELLS = 200_000;

/** The cap a `maxWriteCells` prop sets; a value that is not a number >= 0, such as `NaN`, takes the default. */
export function resolveMaxWriteCells(maxWriteCells: number | undefined): number {
  return typeof maxWriteCells === "number" && maxWriteCells >= 0 ? maxWriteCells : DEFAULT_MAX_WRITE_CELLS;
}

/** The cells of `rects` together; overlapping rects count once per rect, as their writes do. */
export function rectsArea(rects: readonly GridRect[]): number {
  let cells = 0;
  for (const rect of rects) cells += rect.width * rect.height;
  return cells;
}

/** The most cells one copy or paste covers: `maxWriteCells`, which the store resolves; a bare state without it takes the default. */
export function cellCap(s: Pick<DataGridStoreState, "maxWriteCells">): number {
  return s.maxWriteCells ?? DEFAULT_MAX_WRITE_CELLS;
}

/** The rows of `columns` columns that one copy keeps: at least one. */
export function copyRowCap(s: Pick<DataGridStoreState, "maxWriteCells">, columns: number): number {
  return Math.max(1, Math.floor(cellCap(s) / Math.max(1, columns)));
}

/** Sets the live-region text `labels.grid.clipboardTruncated`; a store without `setState` announces nothing. */
export function announceClipboardTruncated(storeApi: { setState?: StoreApi<DataGridStoreState>["setState"] | undefined } | undefined, cells: number): void {
  storeApi?.setState?.((s) => ({ liveAnnouncement: nextAnnouncement(s.liveAnnouncement, "clipboardTruncated", cells) }));
}
