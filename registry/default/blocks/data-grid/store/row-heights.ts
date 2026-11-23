import type { StoreApi } from "zustand/vanilla";
import { resolveRowHeight } from "../rows/density";
import { exceedsBrowserCap, MAX_ROW_HEIGHT_PX, uniformGeometry, variableGeometry, type RowGeometry } from "../virtualization/row-geometry";
import type { DataGridStoreState } from "./types";

type GetRowHeight = (row: unknown, dataRowIndex: number) => number;
type Inputs = Pick<DataGridStoreState, "viewIndex" | "data" | "rowIdentityVersion"> & { rowGeometry?: RowGeometry };

/** Lowest variable row height: the 200-row window covers a fast scroll in a 1080 px viewport only for rows of at least 16 px. */
export const MIN_VARIABLE_ROW_HEIGHT_PX = 16;

const SAMPLES = 32;
/** A cached height that takes `rowHeight`: a hole or an invalid `getRowHeight` result. */
const FALLBACK = 0;

export type RowHeightsState = {
  /** Vertical layout of the view rows; uniform at the root's `rowHeight` without `getRowHeight`. */
  rowGeometry: RowGeometry;
};

export type RowHeightsInternalActions = {
  /** @internal `DataGridRoot` hands over its resolved `rowHeight`: group rows, holes, and invalid heights take it. */
  _setRowHeight(px: number): void;
};

/** The per-grid height cache behind `rowGeometry`: heights by data index, read from the latest `getRowHeight`. */
export function createRowHeights(initial: GetRowHeight | undefined, warnOnce: (key: string, message: () => string) => void) {
  let fn = initial;
  let rowHeight = resolveRowHeight(undefined, undefined);
  let heights: Float64Array | null = null;
  let readFrom: readonly unknown[] = [];
  let readAtVersion = -1;
  let builtView: readonly number[] | null = null;
  let stale = true;

  const read = (row: unknown, index: number): number => {
    const raw: unknown = fn!(row, index);
    if (typeof raw === "number" && Number.isFinite(raw) && raw >= 1) return Math.min(MAX_ROW_HEIGHT_PX, Math.max(MIN_VARIABLE_ROW_HEIGHT_PX, Math.round(raw)));
    warnOnce("row height invalid", () => `getRowHeight returned ${typeof raw === "number" ? raw : typeof raw} for data row ${index}, which is not a finite number >= 1; the row takes rowHeight`);
    return FALLBACK;
  };

  const readAll = (data: readonly unknown[]): Float64Array => {
    const next = new Float64Array(data.length);
    for (let i = 0; i < data.length; i++) if (data[i] !== undefined) next[i] = read(data[i], i);
    return next;
  };

  // shortcut: finds touched rows by object identity, O(n) pointer compares per write; a write path that reports its data indices can replace the scan.
  const readTouched = (data: readonly unknown[], cache: Float64Array): boolean => {
    let changed = false;
    for (let i = 0; i < data.length; i++) {
      if (data[i] === readFrom[i]) continue;
      const height = data[i] === undefined ? FALLBACK : read(data[i], i);
      if (height !== cache[i]) {
        cache[i] = height;
        changed = true;
      }
    }
    return changed;
  };

  const sampledHeightsDiffer = (cache: Float64Array): boolean => {
    const n = readFrom.length;
    for (let k = 0; k < SAMPLES && n > 0; k++) {
      const i = Math.round((k * (n - 1)) / (SAMPLES - 1));
      if (readFrom[i] !== undefined && read(readFrom[i], i) !== cache[i]) return true;
    }
    return false;
  };

  const geometryOf = (s: Inputs): RowGeometry => {
    const prev = s.rowGeometry;
    const view = s.viewIndex;
    if (!fn) {
      heights = null;
      stale = false;
      return prev && prev.uniform === rowHeight && prev.count === view.length ? prev : uniformGeometry(view.length, rowHeight);
    }
    let changed = false;
    if (stale || !heights || heights.length !== s.data.length || readAtVersion !== s.rowIdentityVersion) {
      heights = readAll(s.data);
      changed = true;
    } else if (s.data !== readFrom) {
      changed = readTouched(s.data, heights);
    }
    stale = false;
    readFrom = s.data;
    readAtVersion = s.rowIdentityVersion;
    if (!changed && prev && prev.uniform === null && view === builtView) return prev;
    builtView = view;
    const cache = heights;
    const geometry = variableGeometry(view.length, (viewRow) => (view[viewRow]! >= 0 ? cache[view[viewRow]!] || undefined : undefined), rowHeight, { floor: MIN_VARIABLE_ROW_HEIGHT_PX });
    if (exceedsBrowserCap(geometry.total)) {
      warnOnce("row height cap", () => `the rows need ${geometry.total}px of scroll height with getRowHeight, which is above the browser height limit of about 15 million px; rows past it are unreachable by scrolling`);
    }
    return geometry;
  };

  type SetState = StoreApi<DataGridStoreState>["setState"];
  return {
    initial: geometryOf,
    /** Adopts the `getRowHeight` of this render; true when the cached heights must be read again (a toggle, or a sampled row that differs). */
    adopt(next: GetRowHeight | undefined): boolean {
      if (next === fn) return false;
      const previous = fn;
      fn = next;
      if (next && previous && heights && !sampledHeightsDiffer(heights)) return false;
      stale = true;
      return true;
    },
    /** The `setState` derive step: a write that lands a view or data gets the geometry of the same write. */
    derive(s: DataGridStoreState, patch: Partial<DataGridStoreState>): Partial<DataGridStoreState> {
      if (!stale && !("viewIndex" in patch) && !("data" in patch)) return patch;
      const rowGeometry = geometryOf({ viewIndex: patch.viewIndex ?? s.viewIndex, data: patch.data ?? s.data, rowIdentityVersion: patch.rowIdentityVersion ?? s.rowIdentityVersion, rowGeometry: s.rowGeometry });
      return rowGeometry === s.rowGeometry ? patch : { ...patch, rowGeometry };
    },
    refresh(set: SetState): void {
      stale = true;
      set((s) => ({ rowGeometry: geometryOf(s) }));
    },
    setRowHeight(px: number, set: SetState): void {
      if (px === rowHeight) return;
      rowHeight = px;
      builtView = null;
      set((s) => ({ rowGeometry: geometryOf(s) }));
    },
  };
}

export type RowHeights = ReturnType<typeof createRowHeights>;
