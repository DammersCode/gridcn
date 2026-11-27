import type { CSSProperties } from "react";
import { cn } from "@/lib/utils";

/** A choice label as a chip in a cell. `color` (any CSS color, such as `var(--chart-1)`) tints the background and the border; the label stays `text-foreground`. */
export function ChoiceChip({ label, color, className }: { label: string; color?: string; className?: string }) {
  // A plain span, not Badge: one chip mounts per visible cell.
  return (
    <span
      data-slot="choice-chip"
      style={color ? ({ "--choice-color": color } as CSSProperties) : undefined}
      className={cn(
        "inline-flex h-5 max-w-full min-w-0 items-center rounded-md border px-1.5 text-xs text-foreground",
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
