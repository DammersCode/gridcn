import { CompactSelection } from "../selection/compact-selection";
import { emptySelection, extendSelection, isSelectionEmpty, type ExtendDirection } from "../selection";
import { clampIndex, selectCellOf } from "./compute";
import { selectableColumnNear, stepColumn, stepRangeEdge } from "./group-positions";
import { NO_REMEMBERED_ROWS } from "./hidden-checked-rows";
import { rowGestureAt } from "./row-gestures";
import type { StoreKit } from "./store-kit";
import type { DataGridInternalActions, DataGridStoreState } from "./types";
import { blankColumnCount, blankColumnsFor } from "./blank-columns";
import type { ViewCoord } from "../types";
import { blankRowsFor, lastCursorRow } from "./spare-row-view";

type MoveOptions = Parameters<DataGridInternalActions["_moveActiveCell"]>[1];

/** The column a step of `dx` from `active` reaches, the blank columns included; -1 when none takes the cursor. */
export function columnAfterStep(s: DataGridStoreState, active: ViewCoord, dx: number): number {
  const count = s.visibleColumns.length;
  const last = count + blankColumnCount(s) - 1;
  const to = active.col + dx;
  if (last >= count && (active.col >= count || count === 0)) {
    if (to >= count || count === 0) return Math.max(0, Math.min(to, last));
    return selectableColumnNear(s.visibleColumns, Math.max(0, to), count - 1);
  }
  const stepped = stepColumn(s, active.row, active.col, dx);
  if (dx > 0 && stepped === active.col && last >= count) return count;
  return count === 0 ? stepped : selectableColumnNear(s.visibleColumns, stepped, active.col);
}

function moveActiveCell({ set, get }: StoreKit, d: Parameters<DataGridInternalActions["_moveActiveCell"]>[0], opts: MoveOptions): void {
  const s = get();
  const active = s.activeCell ?? { col: 0, row: 0 };
  if (opts?.extend && s.enableRangeSelection) {
    // Grow from the anchor's far edge; the anchor stays put for the whole extend gesture.
    const direction: ExtendDirection = d.dy < 0 ? "up" : d.dy > 0 ? "down" : d.dx < 0 ? "left" : "right";
    const selection = extendSelection(s.selection.current ? s.selection : selectCellOf(s, active), direction, {
      rowCount: s.viewIndex.length,
      colCount: s.visibleColumns.length,
      stepCol: (col, dx, row) => stepRangeEdge(s, row, col, dx),
    });
    const edge = selection.current?.range;
    set({
      selection,
      lastHighlightedRow: edge ? (d.dy < 0 ? edge.y : edge.y + edge.height - 1) : active.row,
      lastHighlightedCol: edge ? (d.dx < 0 ? edge.x : edge.x + edge.width - 1) : active.col,
    });
    return;
  }
  const col = columnAfterStep(s, active, d.dx);
  if (col === -1) return;
  const next = { col, row: clampIndex(active.row + d.dy, lastCursorRow(s)) };
  if (opts?.retain) set({ activeCell: next, lastHighlightedRow: next.row, lastHighlightedCol: next.col });
  else set({ activeCell: next, selection: selectCellOf(s, next), lastHighlightedRow: next.row, lastHighlightedCol: next.col });
}

type SelectionInternals = Pick<DataGridInternalActions, "_armRowDragAnchor" | "_cancelSelection" | "_moveActiveCell" | "_fitBlankRows" | "_fitBlankColumns">;

/** The selection seams of the pointer and keyboard handlers. */
export function createSelectionInternals(kit: StoreKit): SelectionInternals {
  const { set, get, gates, edits } = kit;
  return {
    _armRowDragAnchor(index) {
      const s = get();
      if (!s.enableRowSelection) return;
      const base = CompactSelection.adopt(s.selection.rows);
      set({ lastHighlightedRow: index, rowRangeGesture: rowGestureAt(s, s.selection, index, base, !base.hasIndex(index)) });
    },
    _cancelSelection() {
      const s = get();
      if (edits.slot.run) gates.abortRun(edits.slot.run, "cancelled");
      gates.abort(["processPaste", "validate"], "cancelled");
      if (isSelectionEmpty(s.selection) && s.hiddenCheckedRowIds.size === 0 && !s.allMatching && !s.treeChecks) return;
      set({
        selection: emptySelection(),
        ...kit.announceChecked(s, { selection: emptySelection(), ...NO_REMEMBERED_ROWS }),
        ...NO_REMEMBERED_ROWS,
        rowRangeGesture: null,
      });
    },
    _moveActiveCell: (d, opts) => moveActiveCell(kit, d, opts),
    _fitBlankColumns(offset, { grow, shrink }) {
      const s = get();
      if (s.spareColumn !== "grow") return;
      const cursor = s.activeCell === null ? 0 : s.activeCell.col - s.visibleColumns.length;
      const wanted = blankColumnsFor(Math.max(offset, cursor));
      const waits = s.blankEdit !== null || s.blankWrites.length > 0;
      if (wanted > s.blankColumns ? grow : wanted < s.blankColumns && shrink && !waits) set({ blankColumns: wanted });
    },
    _fitBlankRows(offset, { grow, shrink }) {
      const s = get();
      if (s.spareRow !== "grow") return;
      const cursor = s.activeCell === null ? 0 : s.activeCell.row - s.viewIndex.length;
      const wanted = blankRowsFor(Math.max(offset, cursor));
      const waits = s.spareDraft !== null || s.gatesPending.size > 0 || s.blankEdit !== null || s.blankWrites.length > 0;
      if (wanted > s.blankRows ? grow : wanted < s.blankRows && shrink && !waits) set({ blankRows: wanted });
    },
  };
}
