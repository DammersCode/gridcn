import { CompactSelection } from "../selection/compact-selection";
import { emptySelection, extendSelection, isSelectionEmpty, type ExtendDirection } from "../selection";
import { clampIndex, selectCellOf } from "./compute";
import { selectableColumnNear, stepColumn, stepRangeEdge } from "./group-positions";
import { NO_REMEMBERED_ROWS } from "./hidden-checked-rows";
import { rowGestureAt } from "./row-gestures";
import type { StoreKit } from "./store-kit";
import type { DataGridInternalActions } from "./types";
import { blankRowsFor, lastCursorRow } from "./spare-row-view";

type MoveOptions = Parameters<DataGridInternalActions["_moveActiveCell"]>[1];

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
  const stepped = stepColumn(s, active.row, active.col, d.dx);
  const col = s.visibleColumns.length === 0 ? stepped : selectableColumnNear(s.visibleColumns, stepped, active.col);
  if (col === -1) return;
  const next = { col, row: clampIndex(active.row + d.dy, lastCursorRow(s)) };
  if (opts?.retain) set({ activeCell: next, lastHighlightedRow: next.row, lastHighlightedCol: next.col });
  else set({ activeCell: next, selection: selectCellOf(s, next), lastHighlightedRow: next.row, lastHighlightedCol: next.col });
}

type SelectionInternals = Pick<DataGridInternalActions, "_armRowDragAnchor" | "_cancelSelection" | "_moveActiveCell" | "_fitBlankRows">;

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
    _fitBlankRows(offset, settled) {
      const s = get();
      if (s.spareRow !== "grow") return;
      const cursor = s.activeCell === null ? 0 : s.activeCell.row - s.viewIndex.length;
      const wanted = blankRowsFor(Math.max(offset, cursor));
      const waits = s.spareDraft !== null || s.gatesPending.size > 0;
      const blankRows = settled && !waits ? wanted : Math.max(wanted, s.blankRows);
      if (blankRows !== s.blankRows) set({ blankRows });
    },
  };
}
