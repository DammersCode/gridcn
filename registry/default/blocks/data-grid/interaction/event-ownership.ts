import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import type { GridAction } from "../types";
import { gridAttrSelector } from "../data-attributes";

export const GROUP_ROW_ACTIONS: ReadonlySet<GridAction> = new Set(["toggleGroupRow", "expandGroupRow", "collapseGroupRow"]);

const isActivationKey = (event: ReactKeyboardEvent<HTMLElement>) =>
  (event.key === "Enter" || event.key === " ") && !event.ctrlKey && !event.metaKey && !event.altKey;

/** A key from an editor (inline, or a portaled popup) belongs to that edit even after its own handler ended it; a focused header trigger keeps only Enter and Space for its click. */
export function isFromEditorInput(event: ReactKeyboardEvent<HTMLElement>): boolean {
  const target = event.target as HTMLElement | null;
  return (
    target !== null &&
    target !== event.currentTarget &&
    (/^(INPUT|SELECT|TEXTAREA)$/.test(target.tagName) ||
      target.isContentEditable ||
      target.closest(gridAttrSelector("cellEditor")) !== null ||
      (isActivationKey(event) && target.closest(`${gridAttrSelector("headerMenuTrigger")}, ${gridAttrSelector("headerFilterTrigger")}, [data-grid-group-toggle]`) !== null) ||
      !event.currentTarget.contains(target))
  );
}
