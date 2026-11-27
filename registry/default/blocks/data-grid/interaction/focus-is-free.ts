/** True when the focus sits on the page or on the grid element that holds `anchor`, so an editor popup that opens again may take it; an element the user moved the focus to keeps it. */
export function focusIsFree(anchor: Element | null | undefined): boolean {
  const holder = anchor?.ownerDocument.activeElement ?? document.activeElement;
  return !holder || holder === holder.ownerDocument.body || holder === anchor?.closest('[role="grid"]');
}
