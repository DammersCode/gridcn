import type { StoreApi } from "zustand/vanilla";
import { getInternalActions } from "./internal-actions";
import { reportCallbackErrorOnce } from "./write-ack";
import type { ExpandedState } from "../group-types";
import { MAX_ROW_HEIGHT_PX } from "../virtualization/row-geometry";
import { emitAfterWrites, type DataWriteContext } from "./data-write";
import { isExpanded, isGroupRowId, normalizeDetailExpanded, renameExpandedIds, sameExpanded, toggleExpanded } from "./group-state";
import { plainSeed } from "./function-seed";
import { rememberEmitted } from "./group-sync";
import { nextAnnouncement, tooManyOpenAnnouncement } from "./announcements";
import { viewRowOfDataIndex } from "./row-index";
import { sampleDiffers } from "./row-samples";
import { treeRowLabel } from "./tree-label";
import type { DataGridActions, DataGridStoreState, InternalSyncProps, RowHeightCtx } from "./types";
import { dataIndexAt } from "./view-rows";
import { at as itemAt } from "../lib/typed";
// file-local declaration, so the literal below typechecks in consumers without @types/node
declare const process: { env: { NODE_ENV?: string | undefined } };

export const DEFAULT_DETAIL_HEIGHT_PX = 240;
export const AUTO_DETAIL_HEIGHT = "auto";
const MAX_MEASURED = 10_000;
const DETAIL_EXPANDED_CUT_MESSAGE = "detailExpanded holds more than 10,000 row ids, so the grid keeps the first 10,000. Pass fewer ids, or use mode \"expanded\" and list the closed rows.";
const DETAIL_EXPANDED_FULL_MESSAGE = "detailExpanded holds 10,000 row ids, so toggleDetail changed nothing. The ids of removed rows stay in it: pass setDetailExpanded the ids of rows in data, or use mode \"expanded\" and list the closed rows.";

export type DetailRowsState = {
  /** The open detail rows by row id, normalized from `detailExpanded` or `defaultDetailExpanded`; ids of rows not in `data` stay and are ignored. */
  detailExpanded: ExpandedState;
  /** Whether `detailExpanded` was passed on the last sync. */
  detailExpandedControlled: boolean;
};

/** The detail row a view row can open: its row id, whether it is open, and its px. */
export type DetailAt = { rowId: string; open: boolean; height: number };

type DetailProps = Pick<InternalSyncProps, "detailHeight" | "hasDetail">;
type Inputs = Pick<DataGridStoreState, "data" | "getRowId" | "dataWrite" | "detailExpanded">;
type Warn = (key: string, message: () => string) => void;

/** Px of each open detail row by data index; for open ids also the row object it was read from. Null while none is open. */
type OpenRows = { px: ReadonlyMap<number, number>; byId: ReadonlyMap<string, { row: unknown; px: number }> } | null;

function sameOpen(a: OpenRows, b: OpenRows): boolean {
  if (a === b) return true;
  if (!a || !b || a.px.size !== b.px.size) return false;
  for (const [index, px] of a.px) if (b.px.get(index) !== px) return false;
  return true;
}

/** The detail rows of one grid: the open state, its controlled-prop echo, and the px of each open detail row. */
export function createDetailRows(init: DetailProps & Pick<InternalSyncProps, "detailExpanded" | "defaultDetailExpanded">, warnOnce: Warn, minHeight: number, ctx: RowHeightCtx) {
  let height = init.detailHeight;
  let has = init.hasDetail;
  let lastProp = init.detailExpanded;
  const echo: ExpandedState[] = [];
  let open: OpenRows = null;
  let built: Inputs | null = null;
  let stale = true;
  /** The measured px of the rows whose detail height is "auto", by row id; it outlives a close, so a reopen does not jump. */
  const measured = new Map<string, number>();
  /** Row ids an id swap replaced since the last read: old id to new id. */
  const renames = new Map<string, string>();
  const onCut = () => { if (process.env.NODE_ENV !== "production") warnOnce("detail expanded cut", () => DETAIL_EXPANDED_CUT_MESSAGE); };
  const onMode = () => { if (process.env.NODE_ENV !== "production") warnOnce("detail expanded mode", () => 'detailExpanded takes mode "collapsed" or "expanded"; a detail row opens by row id, so mode "depth" and "rule" read as every detail row closed.'); };
  const onFull = () => { if (process.env.NODE_ENV !== "production") warnOnce("detail expanded full", () => DETAIL_EXPANDED_FULL_MESSAGE); };

  const hasOf = (row: unknown, index: number): boolean => {
    if (row === undefined) return false;
    if (!has) return true;
    try {
      return has(row, index);
    } catch (error) {
      reportCallbackErrorOnce(warnOnce, "hasDetail", "hasDetail threw, so the row has no detail row:", error);
      return false;
    }
  };

  const rawOf = (row: unknown, index: number): unknown => (typeof height === "function" ? height(row, index, ctx) : (height ?? DEFAULT_DETAIL_HEIGHT_PX));

  const pxOf = (row: unknown, index: number, getRowId: Inputs["getRowId"]): number => {
    if (!hasOf(row, index)) return 0;
    let raw: unknown;
    try {
      raw = rawOf(row, index);
    } catch (error) {
      reportCallbackErrorOnce(warnOnce, "detailHeight", `detailHeight threw, so the detail row takes ${DEFAULT_DETAIL_HEIGHT_PX}px:`, error);
      return DEFAULT_DETAIL_HEIGHT_PX;
    }
    if (raw === AUTO_DETAIL_HEIGHT) return measured.get(getRowId(row, index)) ?? DEFAULT_DETAIL_HEIGHT_PX;
    if (typeof raw === "number" && Number.isFinite(raw) && raw >= 1) return Math.min(MAX_ROW_HEIGHT_PX, Math.max(minHeight, Math.round(raw)));
    if (process.env.NODE_ENV !== "production") warnOnce("detail height invalid", () => `${typeof height === "function" ? `detailHeight returned ${typeof raw === "number" ? raw : typeof raw} for data row ${index}` : `detailHeight is ${String(raw)}`}, which is not a finite number >= 1; the detail row takes ${DEFAULT_DETAIL_HEIGHT_PX}px. Return a finite number >= 1, or "auto", for every row that has a detail row.`);
    return DEFAULT_DETAIL_HEIGHT_PX;
  };

  // Samples only rows that can be open: loaded rows of open ids, or loaded rows outside the closed ids.
  const sampledDiffer = (s: Inputs, activeDataIndex: number): boolean => {
    const cached = (index: number) => open?.px.get(index) ?? 0;
    const { mode, ids } = s.detailExpanded;
    if (mode === "collapsed") {
      if (ids.length === 0) return false;
      const index = s.dataWrite.rowIndexCache.resolve(s.data, s.getRowId);
      const at = (k: number) => index.get(itemAt(ids, k));
      const activeAt = s.data[activeDataIndex] === undefined ? -1 : ids.indexOf(s.getRowId(s.data[activeDataIndex], activeDataIndex));
      return sampleDiffers(ids.length, (k) => s.data[at(k) ?? -1] !== undefined, (k) => {
        const d = at(k);
        return d !== undefined && pxOf(s.data[d], d, s.getRowId) !== cached(d);
      }, activeAt);
    }
    const closed = new Set(ids);
    return sampleDiffers(s.data.length, (i) => s.data[i] !== undefined && !closed.has(s.getRowId(s.data[i], i)), (i) => pxOf(s.data[i], i, s.getRowId) !== cached(i), activeDataIndex);
  };

  /** Reads the open rows; with `previous`, a row object that `previous` already read keeps its px. */
  const read = (s: Inputs, previous: OpenRows, readFrom: readonly unknown[] | null): OpenRows => {
    const { mode, ids } = s.detailExpanded;
    if (mode === "collapsed" && ids.length === 0) return null;
    const px = new Map<number, number>();
    const byId = new Map<string, { row: unknown; px: number }>();
    if (mode === "collapsed") {
      const index = s.dataWrite.rowIndexCache.resolve(s.data, s.getRowId);
      for (const id of ids) {
        const i = index.get(id);
        if (i === undefined || s.data[i] === undefined) continue;
        const row = s.data[i];
        const kept = previous?.byId.get(id);
        const detail = kept && kept.row === row ? kept.px : pxOf(row, i, s.getRowId);
        byId.set(id, { row, px: detail });
        if (detail > 0) px.set(i, detail);
      }
    } else {
      const closed = new Set(ids);
      for (let i = 0; i < s.data.length; i++) {
        const row = s.data[i];
        if (row === undefined) continue;
        const detail = previous && readFrom?.[i] === row ? (previous.px.get(i) ?? 0) : closed.has(s.getRowId(row, i)) ? 0 : pxOf(row, i, s.getRowId);
        if (detail > 0) px.set(i, detail);
      }
    }
    return px.size > 0 || byId.size > 0 ? { px, byId } : null;
  };

  const emit = (s: Pick<DataGridStoreState, "detailExpandedControlled" | "onDetailExpandedChange">, next: ExpandedState, dataWrite: DataWriteContext): void => {
    if (s.detailExpandedControlled) rememberEmitted(echo, next);
    emitAfterWrites(dataWrite, ["onDetailExpandedChange", () => s.onDetailExpandedChange?.(next)]);
  };

  return {
    initialState(): DetailRowsState {
      return { detailExpanded: normalizeDetailExpanded(init.detailExpanded ?? plainSeed(init.defaultDetailExpanded), onCut, onMode), detailExpandedControlled: init.detailExpanded !== undefined };
    },
    /**
     * The open detail rows for `input`: a data write re-reads only the rows it replaced; new open ids, a new `getRowId`, or
     * new functions read every open row. `renamed` is the open ids after an id swap; `changed` says whether some px changed.
     */
    openOf(input: Inputs): { open: OpenRows; changed: boolean; renamed: ExpandedState | null } {
      if (!stale && renames.size === 0 && built && built.data === input.data && built.detailExpanded === input.detailExpanded && built.getRowId === input.getRowId) return { open, changed: false, renamed: null };
      let s = input;
      if (renames.size > 0) {
        const detailExpanded = renameExpandedIds(s.detailExpanded, renames);
        if (detailExpanded !== s.detailExpanded) s = { ...s, detailExpanded };
        renames.clear();
      }
      const base = !stale && built !== null && built.detailExpanded === input.detailExpanded && built.getRowId === s.getRowId ? built : null;
      const next = read(s, base ? open : null, base ? base.data : null);
      const changed = !sameOpen(open, next);
      open = next;
      built = s;
      stale = false;
      return { open, changed, renamed: s === input ? null : s.detailExpanded };
    },
    /** Adopts the detail functions of this render; true when the store must write: the open detail rows need a new read, or the toggles a new `hasDetail`. */
    adopt(props: DetailProps, activeDataIndex = -1): boolean {
      if (props.detailHeight === height && props.hasDetail === has) return false;
      const hasChanged = props.hasDetail !== has;
      const numberChanged = typeof props.detailHeight !== "function" && !hasChanged;
      height = props.detailHeight;
      has = props.hasDetail;
      if (!built) return hasChanged;
      // A new number is one value for every row, so no sample can miss it; a new hasDetail re-reads every row that can be open.
      const canOpen = built.detailExpanded.mode === "expanded" || built.detailExpanded.ids.length > 0;
      if (!(numberChanged ? open !== null : hasChanged ? canOpen : sampledDiffer(built, activeDataIndex))) return hasChanged;
      stale = true;
      return true;
    },
    refresh(): void {
      stale = true;
    },
    /** Whether the detail row of `row` takes its height from a measure. */
    isAuto(row: unknown, index: number): boolean {
      try {
        return hasOf(row, index) && rawOf(row, index) === AUTO_DETAIL_HEIGHT;
      } catch {
        return false;
      }
    },
    /** Stores measured px by row id; true when one differs, so the next read takes it. */
    measure(reports: ReadonlyMap<string, number>): boolean {
      let changed = false;
      for (const [id, px] of reports) {
        const next = Math.min(MAX_ROW_HEIGHT_PX, Math.max(minHeight, Math.round(px)));
        if (!(px >= 1) || measured.get(id) === next) continue;
        measured.delete(id);
        measured.set(id, next);
        changed = true;
      }
      for (const oldest of measured.keys()) {
        if (measured.size <= MAX_MEASURED) break;
        measured.delete(oldest);
      }
      if (changed) stale = true;
      return changed;
    },
    /** Carries an open id across an id swap; the next read applies it. */
    rename(oldId: string, newId: string): void {
      renames.set(oldId, newId);
    },
    /** Whether the loaded data row at `viewRow` can open a detail row, by the latest `hasDetail`. */
    hasDetail(s: Pick<DataGridStoreState, "viewIndex" | "data">, viewRow: number): boolean {
      const i = dataIndexAt(s, viewRow);
      return i !== undefined && hasOf(s.data[i], i);
    },
    /** The detail row that `viewRow` can open, or null for a hole, a group row, or a row whose `hasDetail` is false. */
    detailAt(s: DataGridStoreState, viewRow: number): DetailAt | null {
      const i = dataIndexAt(s, viewRow);
      if (i === undefined) return null;
      const row = s.data[i];
      const px = row === undefined ? 0 : pxOf(row, i, s.getRowId);
      if (px === 0) return null;
      const rowId = s.getRowId(row, i);
      return { rowId, open: isExpanded(s.detailExpanded, rowId), height: px };
    },
    /** The open detail rows after a sync, with the echo and equality rules of the controlled group props. */
    sync(current: ExpandedState, prop: ExpandedState | undefined): ExpandedState {
      let next = current;
      if (prop === undefined) echo.length = 0;
      else if (prop !== lastProp) {
        const echoed = echo.indexOf(prop);
        if (echoed !== -1) echo.splice(0, echoed + 1);
        else {
          echo.length = 0;
          const given = normalizeDetailExpanded(prop, onCut, onMode);
          if (!sameExpanded(given, current)) next = given;
        }
      }
      lastProp = prop;
      return next;
    },
    actions(set: StoreApi<DataGridStoreState>["setState"], get: StoreApi<DataGridStoreState>["getState"], dataWrite: DataWriteContext): Pick<DataGridActions, "setDetailExpanded" | "toggleDetail"> {
      const commit = (requested: ExpandedState): void => {
        const s = get();
        const next = normalizeDetailExpanded(requested, onCut, onMode);
        if (sameExpanded(next, s.detailExpanded)) return;
        set({ detailExpanded: next });
        emit(s, next, dataWrite);
      };
      return {
        setDetailExpanded: commit,
        toggleDetail(rowId) {
          const s = get();
          if (typeof rowId !== "string" || isGroupRowId(rowId) || s.pivot) return;
          const i = s.dataWrite.rowIndexCache.resolveOne(s.data, s.getRowId, rowId);
          if (i === undefined || pxOf(s.data[i], i, s.getRowId) === 0) return;
          const next = toggleExpanded(s.detailExpanded, rowId);
          if (next === s.detailExpanded) {
            onFull();
            if (!isExpanded(s.detailExpanded, rowId)) set(tooManyOpenAnnouncement);
            return;
          }
          commit(next);
          // A row under a closed parent or group keeps its open id but has nothing to announce.
          if (s.renderDetail === undefined || viewRowOfDataIndex(s.viewIndex, i) === -1) return;
          const label = treeRowLabel({ visibleColumns: s.visibleColumns, treeColumn: s.detailToggleColumn, cellTypes: s.cellTypes, labels: s.labels }, s.data[i]);
          set((s2) => ({ liveAnnouncement: nextAnnouncement(s2.liveAnnouncement, isExpanded(next, rowId) ? "detailOpened" : "detailClosed", 0, false, label) }));
        },
      };
    },
  };
}

const pendingMeasures = new WeakMap<object, Map<string, number>>();

/** Reports the content height of an "auto" detail row; the reports of one tick reach the store in one write. */
export function reportDetailHeight(storeApi: StoreApi<DataGridStoreState>, rowId: string, px: number): void {
  let pending = pendingMeasures.get(storeApi);
  if (pending) {
    pending.set(rowId, px);
    return;
  }
  pending = new Map([[rowId, px]]);
  pendingMeasures.set(storeApi, pending);
  queueMicrotask(() => {
    pendingMeasures.delete(storeApi);
    getInternalActions(storeApi)._measureDetails(pending);
  });
}

type FocusState = Pick<DataGridStoreState, "detailExpanded" | "activeCell">;
type FocusStore = { getState(): FocusState };
type FocusRequest = { rowId: string } & FocusState;

const detailFocusRequests = new WeakMap<object, FocusRequest>();

/** Marks the detail row of `rowId`, which the keyboard just opened, to take focus when it mounts. */
export function requestDetailFocus(storeApi: FocusStore, rowId: string): void {
  const { detailExpanded, activeCell } = storeApi.getState();
  detailFocusRequests.set(storeApi, { rowId, detailExpanded, activeCell });
}

/** Whether the mounting detail row of `rowId` takes focus; consumes the request. A change of the open rows or the cursor since the request voids it. */
export function takeDetailFocusRequest(storeApi: FocusStore, rowId: string): boolean {
  const request = detailFocusRequests.get(storeApi);
  if (request?.rowId !== rowId) return false;
  detailFocusRequests.delete(storeApi);
  const s = storeApi.getState();
  return request.detailExpanded === s.detailExpanded && request.activeCell === s.activeCell;
}
