import type { StoreApi } from "zustand/vanilla";
import { resolveRowHeight } from "../rows/density";
import { exceedsBrowserCap, MAX_ROW_HEIGHT_PX, uniformGeometry, variableGeometry, type RowGeometry } from "../virtualization/row-geometry";
import type { DataWriteContext } from "./data-write";
import { createDetailRows, type DetailRowsState } from "./detail-rows";
import type { DataGridActions, DataGridStoreState, InternalSyncProps } from "./types";

type GetRowHeight = (row: unknown, dataRowIndex: number) => number;
type Inputs = Pick<DataGridStoreState, "viewIndex" | "data" | "getRowId" | "dataWrite" | "detailExpanded"> & { rowGeometry?: RowGeometry };
type HeightProps = Pick<InternalSyncProps, "getRowHeight" | "detailHeight" | "hasDetail">;

/** Lowest `getRowHeight` result: at 16 px the 200-row window covers a fast scroll in viewports up to about 1080 px, like a uniform 16 px `rowHeight`. */
export const MIN_VARIABLE_ROW_HEIGHT_PX = 16;

const SAMPLES = 32;
/** A cached height that takes `rowHeight`: a hole or an invalid `getRowHeight` result. */
const FALLBACK = 0;

export type RowHeightsState = DetailRowsState & {
  /** Vertical layout of the view rows; uniform at the root's `rowHeight` without `getRowHeight` and open detail rows. */
  rowGeometry: RowGeometry;
};

export type RowHeightsInternalActions = {
  /** @internal `DataGridRoot` hands over its resolved `rowHeight`: group rows, holes, and invalid heights take it. */
  _setRowHeight(px: number): void;
};

/** The per-grid height cache behind `rowGeometry`: heights by data index, read from the latest `getRowHeight`, plus the open detail rows. */
export function createRowHeights(init: HeightProps & Pick<InternalSyncProps, "detailExpanded" | "defaultDetailExpanded">, warnOnce: (key: string, message: () => string) => void) {
  let fn: GetRowHeight | undefined = init.getRowHeight;
  const detail = createDetailRows(init, warnOnce, MIN_VARIABLE_ROW_HEIGHT_PX);
  let rowHeight = resolveRowHeight(undefined, undefined);
  let heights: Float64Array | null = null;
  let readFrom: readonly unknown[] = [];
  let builtView: readonly number[] | null = null;
  let stale = true;

  const read = (row: unknown, index: number): number => {
    const raw: unknown = fn!(row, index);
    if (typeof raw === "number" && Number.isFinite(raw) && raw >= 1) return Math.min(MAX_ROW_HEIGHT_PX, Math.max(MIN_VARIABLE_ROW_HEIGHT_PX, Math.round(raw)));
    warnOnce("row height invalid", () => `getRowHeight returned ${typeof raw === "number" ? raw : typeof raw} for data row ${index}, which is not a finite number >= 1; the row takes rowHeight`);
    return FALLBACK;
  };

  /** Reads every row into the cache; true when some height differs from the cache it replaces. */
  const readAll = (data: readonly unknown[]): boolean => {
    const next = new Float64Array(data.length);
    for (let i = 0; i < data.length; i++) if (data[i] !== undefined) next[i] = read(data[i], i);
    const previous = heights;
    heights = next;
    if (!previous || previous.length !== next.length) return true;
    for (let i = 0; i < next.length; i++) if (next[i] !== previous[i]) return true;
    return false;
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

  // A sample in a run of holes moves on to the next loaded row, so a sparse scroll-mode view still samples loaded rows; each index is scanned once.
  const sampledHeightsDiffer = (cache: Float64Array): boolean => {
    const n = readFrom.length;
    let next = 0;
    for (let k = 0; k < SAMPLES && n > 0; k++) {
      let i = Math.max(next, Math.round((k * (n - 1)) / (SAMPLES - 1)));
      while (i < n && readFrom[i] === undefined) i++;
      if (i >= n) return false;
      if (read(readFrom[i], i) !== cache[i]) return true;
      next = i + 1;
    }
    return false;
  };

  /** The geometry for `s`, and the open ids after dropping rows that stopped existing or having a detail row (null: none dropped). */
  const geometryOf = (s: Inputs): { rowGeometry: RowGeometry; pruned: DetailRowsState["detailExpanded"] | null } => {
    const prev = s.rowGeometry;
    const view = s.viewIndex;
    const details = detail.openOf(s);
    const open = details.open;
    const uniform = (shownFrom: readonly number[] | null) => {
      heights = null;
      stale = false;
      builtView = shownFrom;
      return { rowGeometry: prev && prev.uniform === rowHeight && prev.count === view.length ? prev : uniformGeometry(view.length, rowHeight), pruned: details.pruned };
    };
    if (!fn && !open) return uniform(null);
    let changed = details.changed;
    if (!fn) {
      changed ||= heights !== null;
      heights = null;
    } else if (stale || !heights || heights.length !== s.data.length) {
      changed = readAll(s.data) || changed;
    } else if (s.data !== readFrom) {
      changed = readTouched(s.data, heights) || changed;
    }
    stale = false;
    readFrom = s.data;
    // Without getRowHeight a kept geometry is uniform when the view shows none of the open rows.
    if (!changed && prev && (prev.uniform === null || !fn) && view === builtView) return { rowGeometry: prev, pruned: details.pruned };
    builtView = view;
    const cache = heights;
    let shownDetails = 0;
    const detailOf = (viewRow: number) => {
      const px = view[viewRow]! >= 0 ? (open!.px.get(view[viewRow]!) ?? 0) : 0;
      if (px > 0) shownDetails++;
      return px;
    };
    // The cache holds floored heights; group rows and holes take `rowHeight` as it is in uniform mode.
    const rowGeometry = variableGeometry(view.length, (viewRow) => (cache && view[viewRow]! >= 0 ? cache[view[viewRow]!] || undefined : undefined), rowHeight, { detailOf: open ? detailOf : undefined });
    // Open rows that the view leaves out keep the uniform layout.
    if (!fn && shownDetails === 0) return uniform(view);
    if (exceedsBrowserCap(rowGeometry.total)) {
      warnOnce("row height cap", () => `the rows need ${rowGeometry.total}px of scroll height with getRowHeight or open detail rows, which is above the browser height limit of about 15 million px; rows past it are unreachable by scrolling`);
    }
    return { rowGeometry, pruned: details.pruned };
  };

  type SetState = StoreApi<DataGridStoreState>["setState"];
  /** The geometry and the pruned open ids of `s` as a patch, emitting the pruned ids after the write. */
  const derived = (s: DataGridStoreState, inputs: Inputs): Partial<DataGridStoreState> | null => {
    const { rowGeometry, pruned } = geometryOf(inputs);
    if (pruned) detail.emit(s, pruned, null);
    if (rowGeometry === s.rowGeometry && !pruned) return null;
    return pruned ? { rowGeometry, detailExpanded: pruned } : { rowGeometry };
  };
  // An unchanged geometry returns the state itself, so the store does not notify.
  const applyGeometry = (s: DataGridStoreState) => derived(s, s) ?? s;
  return {
    detail,
    initialState(s: Omit<Inputs, "detailExpanded">): RowHeightsState {
      const detailState = detail.initialState();
      return { ...detailState, rowGeometry: geometryOf({ ...s, ...detailState }).rowGeometry };
    },
    /** Adopts the height functions of this render; true when the cached heights must be read again (a toggle, or a sampled row that differs). */
    adopt(props: HeightProps): boolean {
      const detailStale = detail.adopt(props);
      const next = props.getRowHeight;
      if (next === fn) return detailStale;
      const previous = fn;
      fn = next;
      if (next && previous && heights && !sampledHeightsDiffer(heights)) return detailStale;
      stale = true;
      return true;
    },
    /** The `setState` derive step: a write that lands a view, data, or open detail rows gets the geometry of the same write. */
    derive(s: DataGridStoreState, patch: Partial<DataGridStoreState>): Partial<DataGridStoreState> {
      if (!stale && !("viewIndex" in patch) && !("data" in patch) && !("detailExpanded" in patch)) return patch;
      const inputs = { viewIndex: patch.viewIndex ?? s.viewIndex, data: patch.data ?? s.data, getRowId: patch.getRowId ?? s.getRowId, dataWrite: s.dataWrite, detailExpanded: patch.detailExpanded ?? s.detailExpanded, rowGeometry: s.rowGeometry };
      const extra = derived({ ...s, ...patch }, inputs);
      return extra ? { ...patch, ...extra } : patch;
    },
    actions(set: SetState, get: StoreApi<DataGridStoreState>["getState"], dataWrite: DataWriteContext): Pick<DataGridActions, "refreshRowHeights" | "setDetailExpanded" | "toggleDetail"> {
      return {
        ...detail.actions(set, get, dataWrite),
        refreshRowHeights: () => {
          stale = true;
          detail.refresh();
          set(applyGeometry);
        },
      };
    },
    setRowHeight(px: number, set: SetState): void {
      if (px === rowHeight) return;
      rowHeight = px;
      builtView = null;
      set(applyGeometry);
    },
  };
}

export type RowHeights = ReturnType<typeof createRowHeights>;
