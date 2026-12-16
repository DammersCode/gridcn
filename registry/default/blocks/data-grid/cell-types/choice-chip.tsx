import type { CSSProperties } from "react";
import { cn } from "@/lib/utils";

/** The layout classes of one chip; autosize measures a chip with these classes. */
export const CHOICE_CHIP_CLASS = "inline-flex h-5 max-w-full min-w-0 items-center rounded-md border px-1.5 text-xs text-foreground";
/** The layout of one line of chips: inline flex, centered, with the gap that autosize measures. */
export const CHOICE_CHIP_ROW_CLASS = "inline-flex items-center gap-1";
/** The text style of a `+N` beside chips. */
export const CHOICE_CHIP_OVERFLOW_CLASS = "text-xs tabular-nums";

/** A choice label as a chip in a cell. `color` (any CSS color, such as `var(--chart-1)`) tints the background and the border; the label stays `text-foreground`. */
export function ChoiceChip({ label, color, className }: { label: string; color?: string | undefined; className?: string | undefined }) {
  // A plain span, not Badge: one chip mounts per visible cell.
  return (
    <span
      data-slot="choice-chip"
      style={color ? ({ "--choice-color": color } as CSSProperties) : undefined} // CSS custom properties are not in CSSProperties
      className={cn(
        CHOICE_CHIP_CLASS,
        color
          ? "border-[color:color-mix(in_srgb,var(--choice-color)_45%,transparent)] bg-[color:color-mix(in_srgb,var(--choice-color)_16%,transparent)]"
          : "border-transparent bg-muted",
        className,
      )}
    >
      <bdi className="truncate">{label}</bdi>
    </span>
  );
}
