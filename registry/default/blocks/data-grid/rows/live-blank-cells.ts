import { useState } from "react";
import type { ViewCoord } from "../types";

/** The ring and the tint of a selected cell, as the overlays draw them over a real one. */
export const ACTIVE_BLANK_PAINT = "pointer-events-none absolute inset-0 bg-primary/10 ring-2 ring-inset ring-primary forced-colors:outline-2 forced-colors:-outline-offset-2 forced-colors:outline-[Highlight]";

/** Whether `edit` is open on the cell of a waiting text: the editor shows in its place. */
export const coversWrite = (edit: { coord: ViewCoord } | null, { row, col }: ViewCoord): boolean => edit?.coord.row === row && edit.coord.col === col;

export type LiveBlankCell<TEdit> = { key: string; coord: ViewCoord; isActive: boolean; edit: TEdit | null };

/**
 * The blank cells that are elements: the active one, and the edited one, which stays mounted while the cursor is elsewhere so its
 * blur can commit. Keys count rows from `firstRow`.
 */
export function useLiveBlankCells<TEdit extends { coord: ViewCoord; session: number }>(active: ViewCoord | null, edit: TEdit | null, firstRow: number): LiveBlankCell<TEdit>[] {
  // an editor keeps its key for the whole session: a new key when a row or column arrives would drop the typed text
  const [held, setHeld] = useState<{ session: number; key: string } | null>(null);
  const keyOf = ({ row, col }: ViewCoord) => `${row - firstRow}-${col}`;
  const cells: LiveBlankCell<TEdit>[] = [];
  if (edit !== null) {
    const key = held?.session === edit.session ? held.key : keyOf(edit.coord);
    if (held?.session !== edit.session) setHeld({ session: edit.session, key });
    cells.push({ key, coord: edit.coord, isActive: active?.row === edit.coord.row && active.col === edit.coord.col, edit });
  }
  if (active !== null && cells[0]?.isActive !== true) {
    const key = keyOf(active);
    cells.push({ key: key === cells[0]?.key ? `${key}-active` : key, coord: active, isActive: true, edit: null });
  }
  return cells;
}
