"use client";

import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent, ReactNode } from "react";
import { ChevronRight, CircleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

type ExpandToggleProps = { expanded: boolean; label: string; disabled?: boolean | undefined; failed?: boolean | undefined; title?: string | undefined; onToggle: () => void; "aria-controls"?: string | undefined } & { [attr: `data-${string}`]: string };

const keepFromCell = (event: ReactPointerEvent | ReactMouseEvent) => event.stopPropagation();
// A touch press reaches the cell, so a long press opens its context menu there.
const keepMouseFromCell = (event: ReactPointerEvent) => {
  if (event.pointerType !== "touch") event.stopPropagation();
};

/** The open/close button of a group row, a tree parent, or a detail row. Out of the Tab order: the keys on the active cell are its keyboard path. */
export function ExpandToggle({ expanded, label, disabled, failed, onToggle, ...data }: ExpandToggleProps): ReactNode {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-xs"
      tabIndex={-1}
      // aria-disabled keeps pointer events, so the title shows on hover.
      aria-disabled={disabled || undefined}
      // Forced colors drop the box-shadow ring of the Button.
      className="aria-disabled:opacity-50 aria-disabled:hover:bg-transparent aria-disabled:active:translate-y-0 aria-disabled:forced-colors:text-[GrayText] forced-colors:focus-visible:outline-2 forced-colors:focus-visible:outline-solid forced-colors:focus-visible:outline-offset-2 forced-colors:focus-visible:outline-[Highlight]"
      {...data}
      aria-label={label}
      onPointerDown={keepMouseFromCell}
      // Two quick toggles would otherwise reach the cell as a double-click and open its editor.
      onDoubleClick={keepFromCell}
      onClick={(event) => {
        // A key press on the focused toggle clicks with detail 0; it keeps the cursor, so the focus stays on the toggle.
        if (event.detail === 0) event.stopPropagation();
        if (!disabled) onToggle();
      }}
    >
      {failed ? (
        <CircleAlert data-grid-load-failed="" className="text-destructive" />
      ) : (
        <ChevronRight className={cn("transition-transform motion-reduce:transition-none", expanded ? "rotate-90" : "rtl:rotate-180")} />
      )}
    </Button>
  );
}
