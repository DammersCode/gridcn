import type { GridRect, GridSelection, ViewCoord } from "../types";
import { viewRowOfDataIndex } from "./row-index";
import type { DataGridStoreState } from "./types";
import { dataIndexOf, recordKeyAt, viewRowOfGroupId } from "./view-rows";

type NextView = {
  viewIndex: readonly number[];
  data: readonly unknown[];
  /** The next data row of a data row; absent when data rows keep their indices. */
  toNextDataRow: ((prevDataRow: number) => number | undefined) | undefined;
};

/** The next view row of a view row: -1 when its record left the view, `undefined` when an unloaded row hides the answer. */
type NextRowOf = (viewRow: number) => number | undefined;

function nextRowReader(s: DataGridStoreState, { viewIndex, data, toNextDataRow }: NextView): NextRowOf {
  const groupRows = new Map<string, number>();
  return (viewRow) => {
    const record = recordKeyAt(s.viewIndex, viewRow);
    if (record === undefined) return undefined;
    if (typeof record === "string") {
      const known = groupRows.get(record) ?? viewRowOfGroupId(viewIndex, record);
      groupRows.set(record, known);
      return known;
    }
    if (s.data[record] === undefined) return undefined;
    const nextDataRow = toNextDataRow ? toNextDataRow(record) : record;
    if (nextDataRow !== undefined) return viewRowOfDataIndex(viewIndex, nextDataRow);
    const shownInPlace = dataIndexOf(viewIndex, viewRow);
    return shownInPlace !== undefined && data[shownInPlace] === undefined ? undefined : -1;
  };
}

/** `rect` on the next rows of its records without the gone ones; `null` when none is left or others sit between them. */
function followRect(rect: GridRect, nextRowOf: NextRowOf): GridRect | null {
  let top = Infinity;
  let bottom = -Infinity;
  let left = 0;
  for (let viewRow = rect.y; viewRow < rect.y + rect.height; viewRow++) {
    const next = nextRowOf(viewRow);
    if (next === undefined) return null;
    if (next === -1) continue;
    left += 1;
    top = Math.min(top, next);
    bottom = Math.max(bottom, next);
  }
  return left > 0 && bottom - top + 1 === left ? { ...rect, y: top, height: left } : null;
}

/** The next row of `viewRow`, or of the nearest row of `rect` that is left: below first, then above. */
function nearestRowLeft(viewRow: number, rect: GridRect, nextRowOf: NextRowOf): number {
  for (let row = viewRow; row < rect.y + rect.height; row++) {
    const next = nextRowOf(row) ?? -1;
    if (next !== -1) return next;
  }
  for (let row = viewRow - 1; row >= rect.y; row--) {
    const next = nextRowOf(row) ?? -1;
    if (next !== -1) return next;
  }
  return -1;
}

/**
 * The ranges and the cursor carried into a rebuilt view with the same columns: each range keeps exactly its rows that are
 * left. `null` when the rows of the primary range no longer sit next to each other; a stacked range like that is dropped.
 */
export function followRange(s: DataGridStoreState, next: NextView): { current: NonNullable<GridSelection["current"]>; activeCell: ViewCoord | null } | null {
  const current = s.selection.current;
  if (!current) return null;
  const nextRowOf = nextRowReader(s, next);
  const range = followRect(current.range, nextRowOf);
  if (!range) return null;
  const follow = (cell: ViewCoord): ViewCoord | null => {
    const row = nearestRowLeft(cell.row, current.range, nextRowOf);
    return row === -1 ? null : { ...cell, row };
  };
  const inRange = (cell: ViewCoord): boolean => cell.row >= current.range.y && cell.row < current.range.y + current.range.height;
  const cell = inRange(current.cell) ? follow(current.cell) : null;
  const activeCell = s.activeCell && inRange(s.activeCell) ? follow(s.activeCell) : null;
  if (!cell || (s.activeCell && !activeCell)) return null;
  return { current: { cell, range, rangeStack: current.rangeStack.flatMap((rect) => followRect(rect, nextRowOf) ?? []) }, activeCell };
}
