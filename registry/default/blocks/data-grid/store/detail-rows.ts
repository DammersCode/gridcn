import type { StoreApi } from "zustand/vanilla";
import type { ExpandedState } from "../group-types";
import { MAX_ROW_HEIGHT_PX } from "../virtualization/row-geometry";
import { emitAfterWrites, type DataWriteContext } from "./data-write";
import { isGroupRowId, normalizeExpanded, sameExpanded, toggleExpanded } from "./group-state";
import { rememberEmitted } from "./group-sync";
import type { DataGridActions, DataGridStoreState, InternalSyncProps } from "./types";

export const DEFAULT_DETAIL_HEIGHT_PX = 240;
export const DETAIL_EXPANDED_CUT_MESSAGE = "detailExpanded holds more than 10,000 row ids, so the grid keeps the first 10,000";

const SAMPLES = 32;

export type DetailRowsState = {
  /** The open detail rows by row id, normalized from `detailExpanded` or `defaultDetailExpanded`. */
  detailExpanded: ExpandedState;
  /** Whether `detailExpanded` was passed on the last sync. */
  detailExpandedControlled: boolean;
};

type DetailProps = Pick<InternalSyncProps, "detailHeight" | "hasDetail">;
type Inputs = Pick<DataGridStoreState, "data" | "getRowId" | "dataWrite" | "detailExpanded">;
type Warn = (key: string, message: () => string) => void;

/** Px of each open detail row by data index, and the ids that opened them; null while none is open. */
type OpenRows = { px: ReadonlyMap<number, number>; ids: ReadonlySet<string> } | null;

function sameOpen(a: OpenRows, b: OpenRows): boolean {
  if (a === b) return true;
  if (!a || !b || a.px.size !== b.px.size) return false;
  for (const [index, px] of a.px) if (b.px.get(index) !== px) return false;
  return true;
}

/** The detail rows of one grid: the open state, its controlled-prop echo, and the px of each open detail row. */
export function createDetailRows(init: DetailProps & Pick<InternalSyncProps, "detailExpanded" | "defaultDetailExpanded">, warnOnce: Warn, minHeight: number) {
  let height = init.detailHeight;
  let has = init.hasDetail;
  let lastProp = init.detailExpanded;
  const echo: ExpandedState[] = [];
  let open: OpenRows = null;
  let built: Inputs | null = null;
  let stale = true;
  /** Row ids an id swap replaced since the last read: old id to new id. */
  const renames = new Map<string, string>();
  const onCut = () => warnOnce("detail expanded cut", () => DETAIL_EXPANDED_CUT_MESSAGE);

  const pxOf = (row: unknown, index: number): number => {
    if (row === undefined || (has && !has(row))) return 0;
    const raw: unknown = typeof height === "function" ? height(row, index) : (height ?? DEFAULT_DETAIL_HEIGHT_PX);
    if (typeof raw === "number" && Number.isFinite(raw) && raw >= 1) return Math.min(MAX_ROW_HEIGHT_PX, Math.max(minHeight, Math.round(raw)));
    warnOnce("detail height invalid", () => `detailHeight returned ${typeof raw === "number" ? raw : typeof raw} for data row ${index}, which is not a finite number >= 1; the detail row takes ${DEFAULT_DETAIL_HEIGHT_PX}px`);
    return DEFAULT_DETAIL_HEIGHT_PX;
  };

  // Each sampled id or row reads the new functions against the cached px, like the row-height samples.
  const sampledDiffer = (s: Inputs): boolean => {
    const cached = (index: number | undefined) => (index === undefined ? 0 : (open?.px.get(index) ?? 0));
    const { mode, ids } = s.detailExpanded;
    if (mode === "collapsed") {
      if (ids.length === 0) return false;
      const index = s.dataWrite.rowIndexCache.resolve(s.data, s.getRowId);
      const count = Math.min(SAMPLES, ids.length);
      for (let k = 0; k < count; k++) {
        const i = index.get(ids[count === ids.length ? k : Math.round((k * (ids.length - 1)) / (SAMPLES - 1))]!);
        if ((i === undefined ? 0 : pxOf(s.data[i], i)) !== cached(i)) return true;
      }
      return false;
    }
    const closed = new Set(ids);
    const n = s.data.length;
    for (let k = 0; k < SAMPLES && n > 0; k++) {
      const i = Math.round((k * (n - 1)) / (SAMPLES - 1));
      const row = s.data[i];
      const px = row === undefined || closed.has(s.getRowId(row, i)) ? 0 : pxOf(row, i);
      if (px !== cached(i)) return true;
    }
    return false;
  };

  const read = (s: Inputs): OpenRows => {
    const { mode, ids } = s.detailExpanded;
    if (mode === "collapsed" && ids.length === 0) return null;
    const px = new Map<number, number>();
    const opened = new Set<string>();
    if (mode === "collapsed") {
      const index = s.dataWrite.rowIndexCache.resolve(s.data, s.getRowId);
      for (const id of ids) {
        const i = index.get(id);
        const detail = i === undefined ? 0 : pxOf(s.data[i], i);
        if (detail === 0) continue;
        px.set(i!, detail);
        opened.add(id);
      }
    } else {
      const closed = new Set(ids);
      // shortcut: "all open" reads every row on each data write, O(n); a touched-row scan like the row heights replaces it when all-open grids stream.
      for (let i = 0; i < s.data.length; i++) {
        const row = s.data[i];
        if (row === undefined || closed.has(s.getRowId(row, i))) continue;
        const detail = pxOf(row, i);
        if (detail > 0) px.set(i, detail);
      }
    }
    return px.size > 0 ? { px, ids: opened } : null;
  };

  const emit = (s: Pick<DataGridStoreState, "detailExpandedControlled" | "onDetailExpandedChange" | "dataWrite">, next: ExpandedState, dataWrite: DataWriteContext | null): void => {
    if (s.detailExpandedControlled) rememberEmitted(echo, next);
    if (dataWrite) emitAfterWrites(dataWrite, () => s.onDetailExpandedChange?.(next));
    else queueMicrotask(() => emitAfterWrites(s.dataWrite, () => s.onDetailExpandedChange?.(next)));
  };

  return {
    initialState(): DetailRowsState {
      return { detailExpanded: normalizeExpanded(init.detailExpanded ?? init.defaultDetailExpanded, onCut), detailExpandedControlled: init.detailExpanded !== undefined };
    },
    /**
     * The open detail rows for `input`, read again when the data, the open ids, or the functions changed. `pruned` is the open
     * ids after an id swap renamed some and rows that were open stopped existing or having a detail row; `changed` says whether some px changed.
     */
    openOf(input: Inputs): { open: OpenRows; changed: boolean; pruned: ExpandedState | null } {
      if (!stale && renames.size === 0 && built && built.data === input.data && built.detailExpanded === input.detailExpanded && built.getRowId === input.getRowId) return { open, changed: false, pruned: null };
      let s = input;
      if (renames.size > 0) {
        const renamedIds = s.detailExpanded.ids.some((id) => renames.has(id)) ? [...new Set(s.detailExpanded.ids.map((id) => renames.get(id) ?? id))] : null;
        if (renamedIds) s = { ...s, detailExpanded: { mode: s.detailExpanded.mode, ids: renamedIds } };
        if (open) open = { px: open.px, ids: new Set([...open.ids].map((id) => renames.get(id) ?? id)) };
        renames.clear();
      }
      const next = read(s);
      const closedIds = s.detailExpanded.mode === "collapsed" && open ? [...open.ids].filter((id) => !next?.ids.has(id)) : [];
      const gone = new Set(closedIds.filter((id) => s.detailExpanded.ids.includes(id)));
      const kept = s.detailExpanded === input.detailExpanded ? null : s.detailExpanded;
      const pruned = gone.size > 0 ? { mode: s.detailExpanded.mode, ids: s.detailExpanded.ids.filter((id) => !gone.has(id)) } : kept;
      const changed = !sameOpen(open, next);
      open = next;
      built = pruned ? { ...s, detailExpanded: pruned } : s;
      stale = false;
      return { open, changed, pruned };
    },
    /** Adopts the detail functions of this render; true when the open detail rows must be read again. */
    adopt(props: DetailProps): boolean {
      if (props.detailHeight === height && props.hasDetail === has) return false;
      height = props.detailHeight;
      has = props.hasDetail;
      if (!built || !sampledDiffer(built)) return false;
      stale = true;
      return true;
    },
    refresh(): void {
      stale = true;
    },
    /** Carries an open id across an id swap; the next read applies it. */
    rename(oldId: string, newId: string): void {
      renames.set(oldId, newId);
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
          const given = normalizeExpanded(prop, onCut);
          if (!sameExpanded(given, current)) next = given;
        }
      }
      lastProp = prop;
      return next;
    },
    /** Emits an open state the grid wrote: after the outermost write, or in a microtask from inside a write; a controlled grid remembers it as an echo. */
    emit,
    actions(set: StoreApi<DataGridStoreState>["setState"], get: StoreApi<DataGridStoreState>["getState"], dataWrite: DataWriteContext): Pick<DataGridActions, "setDetailExpanded" | "toggleDetail"> {
      const commit = (requested: ExpandedState): void => {
        const s = get();
        const next = normalizeExpanded(requested, onCut);
        if (sameExpanded(next, s.detailExpanded)) return;
        set({ detailExpanded: next });
        emit(s, next, dataWrite);
      };
      return {
        setDetailExpanded: commit,
        toggleDetail(rowId) {
          const s = get();
          if (typeof rowId !== "string" || isGroupRowId(rowId)) return;
          const i = s.dataWrite.rowIndexCache.resolveOne(s.data, s.getRowId, rowId);
          if (i === undefined || pxOf(s.data[i], i) === 0) return;
          const next = toggleExpanded(s.detailExpanded, rowId);
          if (next !== s.detailExpanded) commit(next);
        },
      };
    },
  };
}

export type DetailRows = ReturnType<typeof createDetailRows>;
