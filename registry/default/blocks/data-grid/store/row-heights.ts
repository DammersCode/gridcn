import type { StoreApi } from "zustand/vanilla";
import { reportCallbackErrorOnce } from "./write-ack";
import { resolveRowHeight } from "../rows/density";
import { MAX_ROW_HEIGHT_PX, openDetailCount, uniformGeometry, variableGeometry, type RowGeometry } from "../virtualization/row-geometry";
import type { DataWriteContext } from "./data-write";
import type { DetailAt, DetailRowsState } from "./detail-state";
import { createNoDetailRows } from "./feature-slots";
import { sampleDiffers } from "./row-samples";
import type { DataGridActions, DataGridStoreState, InternalSyncProps, RowHeightCtx } from "./types";
// file-local declaration, so the literal below typechecks in consumers without @types/node
declare const process: { env: { NODE_ENV?: string | undefined } };

type GetRowHeight = (row: unknown, dataRowIndex: number, ctx: RowHeightCtx) => number | "auto";
type Inputs = Pick<DataGridStoreState, "viewIndex" | "data" | "getRowId" | "dataWrite" | "detailExpanded"> & { rowGeometry?: RowGeometry | undefined };
type HeightProps = Pick<InternalSyncProps, "getRowHeight" | "detailHeight" | "hasDetail">;

/** Lowest `getRowHeight` result: at 16 px the 200-row window covers a fast scroll in viewports up to about 1080 px, like a uniform 16 px `rowHeight`. */
export const MIN_VARIABLE_ROW_HEIGHT_PX = 16;

/** A cached height that takes `rowHeight`: a hole or an invalid `getRowHeight` result. */
const FALLBACK = 0;

/** More changed rows than this rebuild the whole layout. */
const MAX_REUSED_ROWS = 256;

type DetailPx = ReadonlyMap<number, number> | null;

/** The data indices whose open detail px differ between `a` and `b`; null past `MAX_REUSED_ROWS`. */
function changedDetailRows(a: DetailPx, b: DetailPx): number[] | null {
  const rows: number[] = [];
  for (const [index, px] of b ?? []) if ((a?.get(index) ?? 0) !== px) rows.push(index);
  for (const index of a?.keys() ?? []) if (!b?.has(index)) rows.push(index);
  return rows.length > MAX_REUSED_ROWS ? null : rows;
}

export type RowHeightsState = DetailRowsState & {
  /** Vertical layout of the view rows; uniform at the root's `rowHeight` without `getRowHeight` and open detail rows. */
  rowGeometry: RowGeometry;
};

export type RowHeightsInternalActions = {
  /** @internal `DataGridRoot` hands over its resolved `rowHeight`: group rows, holes, and invalid heights take it. */
  _setRowHeight(px: number): void;
  /** @internal The detail row that `viewRow` can open: its row id, open state, and px; null for a hole, a group row, or a row without a detail row. */
  _detailAt(viewRow: number): DetailAt | null;
  _detailIsAuto(row: unknown, dataIndex: number): boolean;
  _measureDetails(reports: ReadonlyMap<string, number>): void;
  /** @internal Whether a data row can open a detail row by the latest `hasDetail`; false for `undefined`. Cheaper than `_detailAt` for a selector. */
  _hasDetail(s: Pick<DataGridStoreState, "viewIndex" | "data">, viewRow: number): boolean;
  /** @internal Whether the grid has a `getRowHeight`, so a row can size itself to its cells. */
  _usesGetRowHeight(): boolean;
  /** @internal Whether `getRowHeight` sizes the row at `dataIndex` to its cells. */
  _rowIsAuto(row: unknown, dataIndex: number): boolean;
  /** @internal Takes the measured px of "auto" rows by row id. */
  _measureRows(reports: ReadonlyMap<string, number>): void;
};

const DETAIL_PROPS = ["detailExpanded", "defaultDetailExpanded", "onDetailExpandedChange", "detailHeight", "hasDetail", "detailToggleColumn", "keepDetailsMounted"] as const;

type WarnOnce = (key: string, message: () => string) => void;
type DetailRows = ReturnType<typeof createNoDetailRows>;

/** The mutable height cache of one grid; `fn` and `rowHeight` are the latest `getRowHeight` and row height. */
type HeightCache = {
  fn: GetRowHeight | undefined;
  rowHeight: number;
  // One object for every call, so a read of 100k rows allocates nothing.
  ctx: { -readonly [K in keyof RowHeightCtx]: RowHeightCtx[K] };
  heights: Float64Array | null;
  readFrom: readonly unknown[];
  builtView: readonly number[] | null;
  lastGeometry: RowGeometry | null;
  lastPx: DetailPx;
  // Without renderDetail no detail row renders, so open ids keep their state but take no height.
  showsDetails: boolean;
  stale: boolean;
  // "auto" rows: the measured px by row id, outliving a scroll out; the data index of each read id; the indices a measure changed
  measured: Map<string, number>;
  autoIndex: Map<string, number>;
  measuredRows: number[];
  // replaced by the grid getRowId on the first layout, which runs before any read
  rowIdOf: Inputs["getRowId"];
};

/** The reads of `getRowHeight` into the cache: one row, every row, the replaced rows, and a sample. */
function createHeightReads(c: HeightCache, warnOnce: WarnOnce) {
  // a plain call, so a getRowId that reads `this` does not see the cache
  const idOf = (row: unknown, index: number) => {
    const { rowIdOf } = c;
    return rowIdOf(row, index);
  };
  const read = (row: unknown, index: number): number => {
    const fn = c.fn;
    let raw: unknown;
    try {
      raw = fn?.(row, index, c.ctx);
    } catch (error) {
      reportCallbackErrorOnce(warnOnce, "getRowHeight", "getRowHeight threw, so the row takes the grid row height:", error);
      return FALLBACK;
    }
    if (raw === "auto") {
      const id = idOf(row, index);
      c.autoIndex.set(id, index);
      const px = c.measured.get(id);
      return px === undefined ? FALLBACK : Math.max(c.rowHeight, px);
    }
    if (typeof raw === "number" && Number.isFinite(raw) && raw >= 1) return Math.min(MAX_ROW_HEIGHT_PX, Math.max(MIN_VARIABLE_ROW_HEIGHT_PX, Math.round(raw)));
    if (process.env.NODE_ENV !== "production") warnOnce("row height invalid", () => `getRowHeight returned ${typeof raw === "number" ? raw : typeof raw} for data row ${index}, which is not a finite number >= 1; the row takes the grid row height. Return a finite number >= 1, or "auto", for every row.`);
    return FALLBACK;
  };

  /** Reads every row into the cache; true when some height differs from the cache it replaces. */
  const readAll = (data: readonly unknown[]): boolean => {
    const next = new Float64Array(data.length);
    c.autoIndex.clear();
    for (let i = 0; i < data.length; i++) if (data[i] !== undefined) next[i] = read(data[i], i);
    for (const id of c.measured.keys()) if (!c.autoIndex.has(id)) c.measured.delete(id);
    const previous = c.heights;
    c.heights = next;
    if (!previous || previous.length !== next.length) return true;
    for (let i = 0; i < next.length; i++) if (next[i] !== previous[i]) return true;
    return false;
  };

  // shortcut: finds touched rows by object identity, O(n) pointer compares per write; a write path that reports its data indices can replace the scan.
  /** Rereads the replaced rows into `cache`; the data indices whose height changed, or null past `MAX_REUSED_ROWS`. */
  const readTouched = (data: readonly unknown[], cache: Float64Array): number[] | null => {
    let rows: number[] | null = [];
    const { readFrom, autoIndex } = c;
    const left: string[] = [];
    for (let i = 0; i < data.length; i++) {
      if (data[i] === readFrom[i]) continue;
      // a moved row can already sit at its new index, set earlier in this loop
      if (autoIndex.size > 0 && readFrom[i] !== undefined) {
        const oldId = idOf(readFrom[i], i);
        if (autoIndex.get(oldId) === i) {
          autoIndex.delete(oldId);
          left.push(oldId);
        }
      }
      const height = data[i] === undefined ? FALLBACK : read(data[i], i);
      if (height === cache[i]) continue;
      cache[i] = height;
      if (rows && rows.length < MAX_REUSED_ROWS) rows.push(i);
      else rows = null;
    }
    // a row that moved sits in autoIndex again at its new index, so only a row that left the data loses its measure
    for (const id of left) if (!autoIndex.has(id)) c.measured.delete(id);
    return rows;
  };

  const isAuto = (row: unknown, index: number): boolean => {
    const fn = c.fn;
    try {
      return fn?.(row, index, c.ctx) === "auto";
    } catch {
      return false;
    }
  };
  // A row that turns "auto" or back changes its styling, also when its px stays.
  const sampleChanged = (cache: Float64Array, i: number): boolean => {
    const wasAuto = c.autoIndex.size > 0 && c.autoIndex.has(idOf(c.readFrom[i], i));
    return read(c.readFrom[i], i) !== cache[i] || wasAuto !== isAuto(c.readFrom[i], i);
  };
  const sampledHeightsDiffer = (cache: Float64Array, activeDataIndex: number): boolean => sampleDiffers(c.readFrom.length, (i) => c.readFrom[i] !== undefined, (i) => sampleChanged(cache, i), activeDataIndex);
  return { readAll, readTouched, isAuto, sampledHeightsDiffer };
}

type HeightReads = ReturnType<typeof createHeightReads>;

/** The geometry builder over the cache: uniform, reused between the changed rows, or rebuilt. */
function createGeometryOf(c: HeightCache, { readAll, readTouched }: HeightReads, detail: DetailRows) {
  /** The geometry for `s`, and the open ids after an id swap renamed some (null: none renamed). */
  const geometryOf = (s: Inputs): { rowGeometry: RowGeometry; renamed: DetailRowsState["detailExpanded"] | null } => {
    const prev = s.rowGeometry;
    const view = s.viewIndex;
    c.rowIdOf = s.getRowId;
    const details = detail.openOf(s);
    const open = c.showsDetails ? details.open : null;
    const uniform = () => {
      c.heights = null;
      c.stale = false;
      c.builtView = null;
      c.lastGeometry = prev && prev.uniform === c.rowHeight && prev.count === view.length ? prev : uniformGeometry(view.length, c.rowHeight);
      c.lastPx = null;
      return { rowGeometry: c.lastGeometry, renamed: details.renamed };
    };
    if (!c.fn && !open) return uniform();
    let changed = details.changed;
    // The data indices whose height or detail changed; null when unknown.
    let rows: number[] | null = details.renamed ? null : details.changed ? changedDetailRows(c.lastPx, open?.px ?? null) : [];
    if (!c.fn) {
      if (c.heights !== null) rows = null;
      changed ||= c.heights !== null;
      c.heights = null;
    } else if (c.stale || !c.heights || c.heights.length !== s.data.length) {
      changed = readAll(s.data) || changed;
      rows = null;
    } else if (s.data !== c.readFrom) {
      const touched = readTouched(s.data, c.heights);
      changed ||= touched === null || touched.length > 0;
      rows = rows && touched && rows.concat(touched);
    }
    if (c.measuredRows.length > 0) {
      changed = true;
      rows = rows && rows.concat(c.measuredRows);
      c.measuredRows = [];
    }
    c.stale = false;
    c.readFrom = s.data;
    // builtView also marks a uniform layout whose open rows the view hides.
    if (!changed && prev && view === c.builtView) return { rowGeometry: prev, renamed: details.renamed };
    // Same view, and every changed row sits at its own index: only the rows between the first and the last changed one are read again.
    const reusable = view === c.builtView && prev !== undefined && prev === c.lastGeometry && rows !== null && rows.length > 0 && rows.every((index) => view[index] === index);
    // A typed array, not the Map: per-row Map reads made a toggle about 3x slower at 1M rows. Detail px are whole numbers up to 10,000.
    const detailPx = open && !reusable ? new Uint16Array(s.data.length) : null;
    if (detailPx && open) for (const [index, px] of open.px) detailPx[index] = px;
    // `?? -1` and `?? 0` read in range and never fire; `at()` costs a call per row at 1M rows.
    const dataRowAt = (viewRow: number) => view[viewRow] ?? -1;
    const shownDetail = detailPx
      ? (viewRow: number) => (dataRowAt(viewRow) >= 0 ? (detailPx[dataRowAt(viewRow)] ?? 0) : 0)
      : (viewRow: number) => (dataRowAt(viewRow) >= 0 ? (open?.px.get(dataRowAt(viewRow)) ?? 0) : 0);
    let shows = c.fn !== undefined || reusable;
    for (let viewRow = 0; !shows && viewRow < view.length; viewRow++) shows = shownDetail(viewRow) > 0;
    // Open rows that the view leaves out keep the uniform layout, and no prefix is built for them.
    if (!shows) {
      const result = uniform();
      c.builtView = view;
      return result;
    }
    c.builtView = view;
    const cache = c.heights;
    // The cache holds floored heights; group rows and holes take `rowHeight` as it is in uniform mode.
    const heightAt = (viewRow: number) => (cache && dataRowAt(viewRow) >= 0 ? cache[dataRowAt(viewRow)] || undefined : undefined);
    const reuse = reusable && prev && rows ? { prev, from: rows.reduce((a, b) => Math.min(a, b)), to: rows.reduce((a, b) => Math.max(a, b)) } : undefined;
    const rowGeometry = variableGeometry(view.length, heightAt, c.rowHeight, { detailOf: open ? shownDetail : undefined, reuse });
    // The last open detail closed: no row has its own height or a detail row any more.
    if (reusable && c.fn === undefined && openDetailCount(rowGeometry) === 0) {
      const result = uniform();
      c.builtView = view;
      return result;
    }
    c.lastGeometry = rowGeometry;
    c.lastPx = open?.px ?? null;
    return { rowGeometry, renamed: details.renamed };
  };
  return geometryOf;
}

type SetState = StoreApi<DataGridStoreState>["setState"];
type GetState = StoreApi<DataGridStoreState>["getState"];
type ApplyGeometry = (s: DataGridStoreState) => DataGridStoreState | Partial<DataGridStoreState>;

/** The internal actions of the height cache: the root's row height, the detail rows, and the measured "auto" rows. */
function heightInternalActions(c: HeightCache, detail: DetailRows, isAuto: HeightReads["isAuto"], applyGeometry: ApplyGeometry) {
  return (set: SetState, get: GetState): RowHeightsInternalActions => ({
    _setRowHeight(px) {
      if (px === c.rowHeight) return;
      c.rowHeight = c.ctx.rowHeight = px;
      c.builtView = null;
      c.stale = true;
      detail.refresh();
      set(applyGeometry);
    },
    _detailAt: (viewRow) => detail.detailAt(get(), viewRow),
    _detailIsAuto: detail.isAuto,
    _measureDetails(reports) {
      if (detail.measure(reports)) set(applyGeometry);
    },
    _hasDetail: detail.hasDetail,
    _usesGetRowHeight: () => c.fn !== undefined,
    _rowIsAuto: isAuto,
    _measureRows(reports) {
      const cache = c.heights;
      if (!cache) return;
      for (const [id, px] of reports) {
        const index = c.autoIndex.get(id);
        const next = Math.min(MAX_ROW_HEIGHT_PX, Math.max(c.rowHeight, Math.round(px)));
        if (index === undefined || !(px >= 1) || c.measured.get(id) === next) continue;
        c.measured.set(id, next);
        if (cache[index] !== next) {
          cache[index] = next;
          c.measuredRows.push(index);
        }
      }
      if (c.measuredRows.length > 0) set(applyGeometry);
    },
  });
}

/** The per-grid height cache behind `rowGeometry`: heights by data index, read from the latest `getRowHeight`, plus the open detail rows. */
export function createRowHeights(init: HeightProps & Pick<InternalSyncProps, (typeof DETAIL_PROPS)[number] | "renderDetail" | "detail">, warnOnce: WarnOnce) {
  const ignored = init.renderDetail === undefined ? DETAIL_PROPS.filter((prop) => init[prop] !== undefined).join(", ") : "";
  // Checked at creation only: turning renderDetail off later is valid.
  if (process.env.NODE_ENV !== "production" && ignored) warnOnce("detail without renderDetail", () => `without renderDetail the grid shows no detail row and ignores ${ignored}. Pass renderDetail, or remove ${ignored}.`);
  const rowHeight = resolveRowHeight(undefined, undefined);
  const c: HeightCache = { fn: init.getRowHeight, rowHeight, ctx: { rowHeight }, heights: null, readFrom: [], builtView: null, lastGeometry: null, lastPx: null, showsDetails: init.renderDetail !== undefined, stale: true, measured: new Map(), autoIndex: new Map(), measuredRows: [], rowIdOf: (_, index) => String(index) };
  const detail = init.detail ? init.detail.createDetailRows(init, warnOnce, MIN_VARIABLE_ROW_HEIGHT_PX, c.ctx) : createNoDetailRows();
  const reads = createHeightReads(c, warnOnce);
  const geometryOf = createGeometryOf(c, reads, detail);

  /** The geometry of `inputs` as a patch, with the open ids an id swap renamed. */
  const derived = (s: Pick<DataGridStoreState, "rowGeometry">, inputs: Inputs): Partial<DataGridStoreState> | null => {
    const { rowGeometry, renamed } = geometryOf(inputs);
    if (rowGeometry === s.rowGeometry && !renamed) return null;
    return renamed ? { rowGeometry, detailExpanded: renamed } : { rowGeometry };
  };
  // An unchanged geometry returns the state itself, so the store does not notify.
  const applyGeometry = (s: DataGridStoreState) => derived(s, s) ?? s;
  return {
    detail,
    initialState(s: Omit<Inputs, "detailExpanded">): RowHeightsState {
      const detailState = detail.initialState();
      return { ...detailState, rowGeometry: geometryOf({ ...s, ...detailState }).rowGeometry };
    },
    /** Adopts the height functions of this render; true when the store must write: the cached heights need a new read (a toggle, or a sampled row that differs), or the detail toggles a new `hasDetail`. The samples include data index `activeDataIndex`. */
    adopt(props: HeightProps, activeDataIndex = -1): boolean {
      const detailStale = detail.adopt(props, activeDataIndex);
      const next = props.getRowHeight;
      if (next === c.fn) return detailStale;
      const previous = c.fn;
      c.fn = next;
      if (next && previous && c.heights && !reads.sampledHeightsDiffer(c.heights, activeDataIndex)) return detailStale;
      c.stale = true;
      // a new geometry also when the px stay, so the rows read their "auto" state again
      c.builtView = null;
      return true;
    },
    /** The `setState` derive step: a write that lands a view, data, or open detail rows gets the geometry of the same write. */
    derive(s: DataGridStoreState, patch: Partial<DataGridStoreState>): Partial<DataGridStoreState> {
      const shows = "renderDetail" in patch ? patch.renderDetail !== undefined : c.showsDetails;
      if (shows !== c.showsDetails) {
        c.showsDetails = shows;
        c.builtView = null;
      } else if (!c.stale && !("viewIndex" in patch) && !("data" in patch) && !("detailExpanded" in patch)) return patch;
      const inputs = { viewIndex: patch.viewIndex ?? s.viewIndex, data: patch.data ?? s.data, getRowId: patch.getRowId ?? s.getRowId, dataWrite: s.dataWrite, detailExpanded: patch.detailExpanded ?? s.detailExpanded, rowGeometry: s.rowGeometry };
      const extra = derived({ rowGeometry: patch.rowGeometry ?? s.rowGeometry }, inputs);
      return extra ? { ...patch, ...extra } : patch;
    },
    actions(set: SetState, get: GetState, dataWrite: DataWriteContext): Pick<DataGridActions, "refreshRowHeights" | "setDetailExpanded" | "toggleDetail"> {
      return {
        ...detail.actions(set, get, dataWrite),
        refreshRowHeights: () => {
          c.stale = true;
          detail.refresh();
          set(applyGeometry);
        },
      };
    },
    internalActions: heightInternalActions(c, detail, reads.isAuto, applyGeometry),
  };
}

export type RowHeights = ReturnType<typeof createRowHeights>;
