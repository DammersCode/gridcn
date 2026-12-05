import { GRID_ROLE_SELECTOR } from "../data-attributes";

/** True when the focus sits on the page, the grid element, or inside the cell that holds `anchor`, so an editor popup that opens again can take it; an element the user moved the focus to keeps it. */
export function focusIsFree(anchor: Element | null | undefined): boolean {
  const holder = anchor?.ownerDocument.activeElement ?? document.activeElement;
  if (!holder || holder === holder.ownerDocument.body) return true;
  return holder === anchor?.closest(GRID_ROLE_SELECTOR) || anchor?.closest('[role="gridcell"]')?.contains(holder) === true;
}
