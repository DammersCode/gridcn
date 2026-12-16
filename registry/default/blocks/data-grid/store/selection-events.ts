import type { CompactSelectionLike, GridRect, SelectionState, ViewCoord } from "../types";
import { makeSelectionChangeDetails } from "./compute";
import { emitFromListener } from "./data-write";
import { rememberEmitted } from "./group-sync";
import { isRelayoutOnly } from "./relayout-only";
import { cellRefAtViewCoord, deriveColumnIds, deriveRowIds, selectionStatesEqual } from "./selection-state";
import type { StoreKit } from "./store-kit";
import type { AnyColumnDef, DataGridInternalActions, DataGridStoreState } from "./types";

type RowIdsDerivation = { rows: CompactSelectionLike; treeChecks: DataGridStoreState["treeChecks"]; viewIndex: readonly number[]; data: readonly unknown[]; getRowId: (row: unknown, index: number) => string; rowIds: string[] };
type ColumnIdsDerivation = { columns: CompactSelectionLike; visibleColumns: readonly AnyColumnDef[]; columnIds: string[] };

/**
 * Derives the public SelectionState with per-channel caches: a range-drag step
 * re-derives the three corner refs only, and the rowIds/columnIds arrays keep their identity
 * while their channels keep theirs.
 */
export function createSelectionDerivation(): (s: DataGridStoreState) => SelectionState {
  let rowCache: RowIdsDerivation | null = null;
  let columnCache: ColumnIdsDerivation | null = null;
  const rowIdsOf = (s: DataGridStoreState): string[] => {
    if (rowCache && rowCache.rows === s.selection.rows && rowCache.treeChecks === s.treeChecks && rowCache.viewIndex === s.viewIndex && rowCache.data === s.data && rowCache.getRowId === s.getRowId) return rowCache.rowIds;
    const rowIds = deriveRowIds(s);
    rowCache = { rows: s.selection.rows, treeChecks: s.treeChecks, viewIndex: s.viewIndex, data: s.data, getRowId: s.getRowId, rowIds };
    return rowIds;
  };
  const columnIdsOf = (s: DataGridStoreState): string[] => {
    if (columnCache && columnCache.columns === s.selection.columns && columnCache.visibleColumns === s.visibleColumns) return columnCache.columnIds;
    const columnIds = deriveColumnIds(s);
    columnCache = { columns: s.selection.columns, visibleColumns: s.visibleColumns, columnIds };
    return columnIds;
  };
  return (s) => {
    const rowIds = rowIdsOf(s);
    const columnIds = columnIdsOf(s);
    const current = s.selection.current;
    if (!current) return { anchor: null, range: null, rangeStack: [], rowIds, columnIds };
    const refAt = (coord: ViewCoord) => cellRefAtViewCoord(s, coord);
    const rangeRef = (rect: GridRect): { start: { rowId: string; columnId: string }; end: { rowId: string; columnId: string } } => ({
      start: refAt({ row: rect.y, col: rect.x }),
      end: refAt({ row: rect.y + rect.height - 1, col: rect.x + rect.width - 1 }),
    });
    return { anchor: refAt(current.cell), range: rangeRef(current.range), rangeStack: current.rangeStack.map(rangeRef), rowIds, columnIds };
  };
}

type SelectionEventActions = Pick<DataGridInternalActions, "_subscribeSelection" | "_setSelectionPress" | "_deriveSelection">;

/** The `onSelectionChange` wiring: the store subscription, the pointer press phases, and the derived value. */
export function createSelectionEventActions({ get, api, memory }: StoreKit): SelectionEventActions {
  const derive = createSelectionDerivation();
  const onChange = (state: DataGridStoreState, prev: DataGridStoreState): void => {
    if (state.selection === prev.selection && state.treeChecks === prev.treeChecks) return;
    // Derive only when someone reads the value: a callback or the controlled
    // prop (which keeps lastKnownSelection fresh for the _syncProps structural compare).
    if (!state.onSelectionChange && !memory.selectionControlled) return;
    const derived = derive(state);
    if (selectionStatesEqual(derived, memory.lastKnownSelection)) return;
    // A group re-layout moves checked rows in and out of the view; the cells and the checked rows stay the same.
    const relayoutOnly = state.groupLayout !== prev.groupLayout && isRelayoutOnly(memory.lastKnownSelection, derived, prev, state);
    // Updated BEFORE the callback so a gesture fired from inside onSelectionChange compares
    // against the value it just read, and an applied controlled value re-derives equal and
    // stays silent.
    memory.lastKnownSelection = derived;
    const onSelectionChange = state.onSelectionChange;
    if (relayoutOnly || !onSelectionChange) return;
    rememberEmitted(memory.selectionEchoQueue, derived, 128);
    // The press's own change is settled unless the pointer moves on; only the later steps report "drag".
    const press = memory.selectionPress;
    const phase = press?.pressed ? "drag" : "end";
    if (press) Object.assign(press, { changed: press.pressed, pressed: true });
    emitFromListener("onSelectionChange", () => onSelectionChange(derived, makeSelectionChangeDetails(() => api.getState(), phase)));
  };
  return {
    _subscribeSelection: () => api.subscribe(onChange),
    _setSelectionPress(pressed) {
      const press = memory.selectionPress;
      memory.selectionPress = pressed ? (press ?? { pressed: false, changed: false }) : null;
      const onSelectionChange = get().onSelectionChange;
      if (pressed || !press?.changed || !onSelectionChange) return;
      const settled = memory.lastKnownSelection;
      emitFromListener("onSelectionChange", () => onSelectionChange(settled, makeSelectionChangeDetails(() => api.getState(), "end")));
    },
    _deriveSelection: () => derive(get()),
  };
}
