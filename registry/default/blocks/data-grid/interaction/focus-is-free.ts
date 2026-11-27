import { gridAttrSelector } from "../data-attributes";

/** True when the focus sits on the page, the grid element, the open editor popup, or inside the cell that holds `anchor`, so an editor popup that opens again may take it; an element the user moved the focus to keeps it. */
export function focusIsFree(anchor: Element | null | undefined): boolean {
  const holder = anchor?.ownerDocument.activeElement ?? document.activeElement;
  if (!holder || holder === holder.ownerDocument.body || holder.closest(gridAttrSelector("cellEditor")) !== null) return true;
  return holder === anchor?.closest('[role="grid"]') || anchor?.closest('[role="gridcell"]')?.contains(holder) === true;
}
