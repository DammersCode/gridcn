/** True when the focus sits on the page, the grid element, or inside the cell that holds `anchor`, so an editor popup that opens again may take it; an element the user moved the focus to keeps it. */
export function focusIsFree(anchor: Element | null | undefined): boolean {
  const holder = anchor?.ownerDocument.activeElement ?? document.activeElement;
  if (!holder || holder === holder.ownerDocument.body) return true;
  return holder === anchor?.closest('[role="grid"],[role="treegrid"]') || anchor?.closest('[role="gridcell"]')?.contains(holder) === true;
}
