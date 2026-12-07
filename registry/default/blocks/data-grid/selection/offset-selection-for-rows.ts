import { compactSelectionFromRuns } from "./compact-selection";
import type { ViewCoord, GridRect, GridSelection } from "../types";

/** Shifts the row selection channel and any range rects to follow a row insert/delete at `atIndex`. */
export function offsetSelectionForRows(selection: GridSelection, atIndex: number, delta: number): GridSelection {
  const shiftRect = (rect: GridRect): GridRect => {
    if (rect.y >= atIndex) {
      // A delete span starting at/before the rect's first row removes rows from inside it too.
      const deletedSpanEnd = atIndex - delta;
      const overlap = delta < 0 ? Math.max(0, Math.min(rect.y + rect.height, deletedSpanEnd) - rect.y) : 0;
      return { ...rect, y: Math.max(atIndex, rect.y + delta), height: Math.max(0, rect.height - overlap) };
    }
    // A delete span that runs past the rect's last row removes only the rows of the rect.
    if (rect.y + rect.height > atIndex) return { ...rect, height: Math.max(atIndex - rect.y, rect.height + delta) };
    return rect;
  };
  const shiftCell = (cell: ViewCoord): ViewCoord =>
    cell.row >= atIndex ? { ...cell, row: Math.max(atIndex, cell.row + delta) } : cell;

  // Members before atIndex stay; a member r at/after it moves to max(atIndex, r + delta), and negatives drop.
  const runs: (readonly [number, number])[] = [];
  for (const [start, end] of selection.rows.runs()) {
    if (start < atIndex) runs.push([start, Math.min(end, atIndex)]);
    if (end <= atIndex) continue;
    const from = Math.max(start, atIndex);
    runs.push([Math.max(0, atIndex, from + delta), Math.max(atIndex, end - 1 + delta) + 1]);
  }
  const rows = compactSelectionFromRuns(runs);

  return {
    current: selection.current
      ? {
          cell: shiftCell(selection.current.cell),
          range: shiftRect(selection.current.range),
          rangeStack: selection.current.rangeStack.map(shiftRect),
        }
      : null,
    rows,
    columns: selection.columns,
  };
}
