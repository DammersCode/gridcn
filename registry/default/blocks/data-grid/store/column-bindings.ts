import type { ServerPivotLayout } from "../group-types";
import type { ColumnLayout } from "../types";
import type { ColumnGroupModel } from "../columns/column-groups";
import { createWarnOnce } from "../is-dev";
import { selectCell as selectCellPure } from "../selection";
import {
  applyDefaultColumnLayout as applyDefaultColumnLayoutBase,
  type ColumnLayoutParts,
  completeColumnOrder as completeColumnOrderBase,
  computeColumnLayout as computeColumnLayoutBase,
  computeSearchMatches,
  computeVisibleColumns as computeVisibleColumnsBase,
  normalizeColumnLayout as normalizeColumnLayoutBase,
  remapColumnChannel,
} from "./compute";
import { createPrefixClashReporter, pivotViewOf, pivotVisibleColumns, withoutGeneratedWidths, type PivotView } from "./pivot-view";
import type { SyncMemory } from "./sync-props";
import type { AnyColumnDef, DataGridStoreState } from "./types";
declare const process: { env: { NODE_ENV?: string | undefined } };

/** The column layout helpers of one store, bound to its column group model. */
export function createColumnBindings(memory: Pick<SyncMemory, "groupModel">, warnStoreOnce: ReturnType<typeof createWarnOnce>) {
  const warnGroupIssueOnce = createWarnOnce();
  const warnGroupIssues = (model: ColumnGroupModel | null): void => {
    if (!model || process.env.NODE_ENV === "production") return;
    for (const issue of model.issues) warnGroupIssueOnce(issue, issue);
  };
  warnGroupIssues(memory.groupModel);
  // Under pivot the source order, pins, and hidden state stay as they are, so they return when pivot turns off.
  const computeVisibleColumns = (columns: readonly AnyColumnDef[], order: string[] | null, hidden: readonly string[], pivot: PivotView | null, groupBy: readonly string[]) =>
    pivot ? pivotVisibleColumns(pivot, columns, groupBy) : computeVisibleColumnsBase(columns, order, hidden, memory.groupModel);
  const reportPrefixClash = createPrefixClashReporter();
  const pivotOf = (held: ServerPivotLayout | undefined, columns: readonly AnyColumnDef[], labels: DataGridStoreState["labels"]) =>
    pivotViewOf(held ? { pivot: held } : null, columns, memory.groupModel?.groups.keys() ?? [], labels.pivot, reportPrefixClash);
  return {
    warnGroupIssues,
    computeVisibleColumns,
    pivotOf,
    applyDefaultColumnLayout: (columns: readonly AnyColumnDef[], hidden: string[], layout: Partial<ColumnLayout> | undefined) =>
      applyDefaultColumnLayoutBase(columns, hidden, layout, memory.groupModel),
    completeColumnOrder: (columns: readonly AnyColumnDef[], order: readonly string[] | null) => completeColumnOrderBase(columns, order, memory.groupModel),
    computeColumnLayout: (columns: readonly AnyColumnDef[], order: string[] | null, widths: Record<string, number>, hidden: readonly string[]) =>
      computeColumnLayoutBase(columns, order, withoutGeneratedWidths(widths, columns), hidden, memory.groupModel),
    normalizeColumnLayout: (columns: readonly AnyColumnDef[], parts: ColumnLayoutParts, hidden: string[]) =>
      normalizeColumnLayoutBase(columns, parts, hidden, memory.groupModel, warnStoreOnce),
  };
}

export type ColumnBindings = ReturnType<typeof createColumnBindings>;

const touchesPivot = (patch: Partial<DataGridStoreState>): boolean =>
  "groupLayout" in patch || "pivot" in patch || "visibleColumns" in patch || "columns" in patch || "labels" in patch;

/**
 * A client pivot's held set comes out of the view build, so a write that lands a view, columns, or labels gets the pivot view,
 * the visible columns, and the widths of the same write here.
 */
export function withClientPivot(bindings: ColumnBindings, s: DataGridStoreState, patch: Partial<DataGridStoreState>): Partial<DataGridStoreState> {
  if (!touchesPivot(patch)) return patch;
  if ((patch.groupMode ?? s.groupMode) === "server") return patch;
  const assumed = "pivot" in patch ? (patch.pivot ?? null) : s.pivot;
  const held = ("groupLayout" in patch ? patch.groupLayout : s.groupLayout)?.pivot;
  if (!held && !assumed) return patch;
  const next = { ...s, ...patch };
  const pivot = bindings.pivotOf(held, next.columns, next.labels);
  const visibleColumns = bindings.computeVisibleColumns(next.columns, next.columnOrder, next.hiddenColumns, pivot, next.groupBy);
  if (pivot === assumed && visibleColumns === next.visibleColumns) return patch;
  const derived: Partial<DataGridStoreState> = {
    ...patch,
    pivot,
    visibleColumns,
    columnWidths: pivot?.columns === s.pivot?.columns ? next.columnWidths : withoutGeneratedWidths(next.columnWidths, visibleColumns),
  };
  if (visibleColumns === next.visibleColumns) return derived;
  return { ...derived, ...followPivotColumns(next, visibleColumns) };
}

/** The cursor the patch computed against the old visible columns follows its column id, the column channel follows its ids, and a range collapses onto the cursor. */
function followPivotColumns(next: DataGridStoreState, visibleColumns: readonly AnyColumnDef[]): Partial<DataGridStoreState> {
  const assumedVisible = next.visibleColumns;
  const colOf = (col: number): number => {
    const id = assumedVisible[col]?.id;
    const at = id === undefined ? -1 : visibleColumns.findIndex((column) => column.id === id);
    return at === -1 ? Math.max(0, Math.min(col, visibleColumns.length - 1)) : at;
  };
  const active = next.activeCell;
  const activeCell = active === null || visibleColumns.length === 0 ? null : colOf(active.col) === active.col ? active : { row: active.row, col: colOf(active.col) };
  const columnChannel = remapColumnChannel(next.selection.columns, assumedVisible, visibleColumns);
  const selection =
    next.selection.current === null || activeCell === null
      ? { ...next.selection, current: null, columns: columnChannel }
      : { ...selectCellPure(activeCell), rows: next.selection.rows, columns: columnChannel };
  return {
    activeCell,
    selection,
    ...(next.searchText.trim() === "" ? {} : computeSearchMatches(next, { visibleColumns })),
  };
}
