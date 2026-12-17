import type { ColumnLayout } from "../types";
import { readColumnPin } from "../columns/column-pin";
import { clampColumnWidth, resolveColumnWidth, savedColumnWidth } from "../columns/resolve-column-width";
import { computeAutosizeWidths } from "../columns/autosize-columns";
import {
  type ColumnLayoutParts,
  columnFlag,
  computeSearchMatches,
  defHiddenColumnIds,
  isColumnLayoutObject,
  layoutSnapshotsEqual,
  pinsOf,
  sanitizeColumnLayout,
} from "./compute";
import { requestColumnMoves } from "./column-actions";
import { planColumnOrder } from "./column-order";
import { emitAfterWrites, resetDeferredRows, viewIndexOf } from "./data-write";
import { rememberEmitted } from "./group-sync";
import { heldSetOf } from "./group-view";
import { isPivotColumn, pivotWidthsOf } from "./pivot-view";
import type { StoreKit } from "./store-kit";
import type { AnyColumnDef, DataGridActions, DataGridStoreState } from "./types";
import { viewFiltersOf, viewSearchOf } from "./view-filters";

/** A source column or, under pivot, a generated column: the columns a width action sizes. */
const sizedColumnOf = (s: Pick<DataGridStoreState, "columns" | "pivot">, id: string): AnyColumnDef | undefined =>
  s.columns.find((c) => c.id === id) ?? s.pivot?.columns.find((c) => c.id === id);

/**
 * The one layout write-back point: merges `given` over the current layout, normalizes it, and structurally compares the
 * result with the always-current s.columnLayout snapshot - equal: no set, no event; else one set (pins/widths/order/hidden/
 * visible columns/snapshot) plus one onColumnLayoutChange. Live resize frames never run through here (previewColumnWidth).
 */
export function commitLayout(kit: StoreKit, given: Partial<ColumnLayout>): void {
  if (!isColumnLayoutObject(given)) return;
  const { get, set, memory, dataWrite } = kit;
  const changedParts = sanitizeColumnLayout(given);
  const s = get();
  const merged: ColumnLayoutParts = {
    widths: changedParts.widths ?? s.columnWidths,
    order: changedParts.order !== undefined ? changedParts.order : s.columnOrder,
    pins: changedParts.pins !== undefined ? changedParts.pins : pinsOf(s.columns),
    hidden: changedParts.hidden ?? [...s.hiddenColumns],
  };
  const normalized = kit.normalizeColumnLayout(s.columns, merged, defHiddenColumnIds(s.columns));
  const snapshot = kit.computeColumnLayout(normalized.columns, normalized.columnOrder, normalized.columnWidths, normalized.hiddenColumns);
  if (layoutSnapshotsEqual(snapshot, s.columnLayout)) return;
  const pivot = kit.pivotOf(heldSetOf(s), normalized.columns, s.labels);
  const visibleColumns = kit.computeVisibleColumns(normalized.columns, normalized.columnOrder, normalized.hiddenColumns, pivot, s.groupBy);
  const columnsChanged = changedParts.order !== undefined || changedParts.pins !== undefined || changedParts.hidden !== undefined;
  const searched = { ...s, columns: normalized.columns, hiddenColumns: normalized.hiddenColumns, visibleColumns };
  const searchFilters = changedParts.hidden !== undefined && viewSearchOf(s) !== null ? viewFiltersOf(searched) : null;
  if (searchFilters) resetDeferredRows(dataWrite);
  // A columns-moving commit re-runs the cursor/selection remap and the search-match row map.
  const follow = searchFilters
    ? kit.viewWith(searched, viewIndexOf(searched), s)
    : columnsChanged
      ? { ...kit.followView(s, s.viewIndex, visibleColumns), ...computeSearchMatches(s, { columns: normalized.columns, visibleColumns }) }
      : {};
  set({
    columns: normalized.columns,
    columnWidths: { ...normalized.columnWidths, ...pivotWidthsOf(s.columnWidths, pivot) },
    pivot,
    columnOrder: normalized.columnOrder,
    hiddenColumns: normalized.hiddenColumns,
    visibleColumns,
    columnLayout: snapshot,
    ...follow,
  });
  // Keep the sync baseline current: the controlled echo re-render that follows the commit
  // must early-return instead of paying a one-time view recompute.
  memory.lastSyncInputs = { ...memory.lastSyncInputs, columns: normalized.columns, columnOrder: normalized.columnOrder, hiddenColumns: normalized.hiddenColumns, ...(searchFilters ? { filterState: searchFilters } : {}) };
  if (s.onColumnLayoutChange && memory.layoutControlled) rememberEmitted(memory.layoutEchoQueue, snapshot);
  emitAfterWrites(dataWrite, ["onColumnLayoutChange", () => s.onColumnLayoutChange?.(snapshot)]);
}

type WidthActions = Pick<DataGridActions, "previewColumnWidth" | "cancelColumnResize" | "setColumnWidth" | "autosizeColumns" | "resetColumnWidth">;

function autosizeColumnsImpl(kit: StoreKit, options: Parameters<DataGridActions["autosizeColumns"]>[0]): Record<string, number> {
  const s = kit.get();
  const context = s.measureFonts ? s.measureFonts() : null;
  if (!context) return {};
  const columns = s.pivot ? [...s.columns, ...s.pivot.columns] : s.columns;
  const measured = computeAutosizeWidths({ ...s, columns, hasHeaderMenu: context.hasHeaderMenu, hasHeaderFilter: context.hasHeaderFilter, groupingLabels: s.labels.grouping }, context, context.window, options);
  const changed = Object.entries(measured).filter(([id, width]) => {
    const column = sizedColumnOf(s, id);
    return column !== undefined && resolveColumnWidth(column, savedColumnWidth(s.columnWidths, id)) !== width;
  });
  const generated = changed.filter(([id]) => isPivotColumn(sizedColumnOf(s, id)));
  if (generated.length > 0) kit.set((s2) => ({ columnWidths: { ...s2.columnWidths, ...Object.fromEntries(generated) } }));
  if (changed.length > generated.length) commitLayout(kit, { widths: { ...kit.get().columnWidths, ...Object.fromEntries(changed) } });
  return measured;
}

/** The actions that resize columns: the live preview, its cancel, the commit, autosize, and reset. */
export function createColumnWidthActions(kit: StoreKit): WidthActions {
  const { set, get, dataWrite } = kit;
  const resizeStartWidths = new Map<string, number | undefined>();
  const reportResizing = (columnId: string, width: number): void => {
    const onColumnResizing = get().onColumnResizing;
    if (onColumnResizing) emitAfterWrites(dataWrite, ["onColumnResizing", () => onColumnResizing({ columnId, width })]);
  };
  return {
    previewColumnWidth(id, width) {
      const column = sizedColumnOf(get(), id);
      if (!column) return;
      const next = clampColumnWidth(column, width);
      if (!resizeStartWidths.has(id)) resizeStartWidths.set(id, savedColumnWidth(get().columnWidths, id));
      set((s) => ({ columnWidths: { ...s.columnWidths, [id]: next } }));
      reportResizing(id, next);
    },
    cancelColumnResize(id, renderedWidth) {
      if (!resizeStartWidths.has(id)) return;
      const startWidth = resizeStartWidths.get(id);
      resizeStartWidths.delete(id);
      const { [id]: _preview, ...rest } = get().columnWidths;
      set({ columnWidths: startWidth === undefined ? rest : { ...rest, [id]: startWidth } });
      reportResizing(id, renderedWidth);
    },
    setColumnWidth(id, width) {
      resizeStartWidths.delete(id);
      const s = get();
      const column = sizedColumnOf(s, id);
      if (!column) return;
      const next = clampColumnWidth(column, width);
      if (isPivotColumn(column)) set({ columnWidths: { ...s.columnWidths, [id]: next } });
      else commitLayout(kit, { widths: { ...s.columnWidths, [id]: next } });
    },
    autosizeColumns: (options) => autosizeColumnsImpl(kit, options),
    resetColumnWidth(id) {
      const s = get();
      if (savedColumnWidth(s.columnWidths, id) === undefined) return;
      const { [id]: _dropped, ...columnWidths } = s.columnWidths;
      if (isPivotColumn(sizedColumnOf(s, id))) set({ columnWidths });
      else commitLayout(kit, { widths: columnWidths });
    },
  };
}

type LayoutActions = Pick<DataGridActions, "setColumnOrder" | "canSetColumnOrder" | "setColumnPin" | "setColumnHidden" | "resetColumnLayout" | "setColumnLayout">;

/** The actions that move, pin, hide, and reset columns. */
export function createColumnLayoutActions(kit: StoreKit): LayoutActions {
  const { get, memory } = kit;
  return {
    setColumnOrder(id, targetId, position) {
      const s = get();
      // With `columnActions.move` the app owns the order: plan over the `columns` order and report the move.
      const owned = s.columnActions?.move !== undefined;
      const { result, order } = planColumnOrder(owned ? { ...s, columnOrder: null } : s, memory.groupModel, id, targetId, position);
      if (order && owned) requestColumnMoves(kit, id, order);
      else if (order) commitLayout(kit, { order: [...order] });
      return result;
    },
    canSetColumnOrder: (id, targetId, position) => planColumnOrder(get(), memory.groupModel, id, targetId, position).result,
    setColumnPin(id, requestedPin) {
      const s = get();
      if (!s.enableColumnPinning) return;
      const pin = requestedPin === null ? null : (readColumnPin(requestedPin, kit.warnStoreOnce) ?? null);
      const column = s.columns.find((c) => c.id === id);
      if (!column || !columnFlag(column, "pinnable") || (column.pin ?? null) === pin) return;
      const nextColumns = s.columns.map((c) => (c.id === id ? { ...c, pin: pin ?? undefined } : c));
      commitLayout(kit, { pins: pinsOf(nextColumns) });
    },
    setColumnHidden(id, hidden) {
      const s = get();
      if (!s.columns.some((c) => c.id === id) || s.hiddenColumns.includes(id) === hidden) return;
      const current = new Set(s.hiddenColumns);
      if (hidden) current.add(id);
      else current.delete(id);
      commitLayout(kit, { hidden: Array.from(current) });
    },
    resetColumnLayout() {
      const defs = memory.lastPropsColumns;
      commitLayout(kit, { widths: {}, order: [], pins: pinsOf(defs), hidden: defHiddenColumnIds(defs) });
    },
    setColumnLayout: (parts) => commitLayout(kit, parts),
  };
}
