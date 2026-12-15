import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/utils";
import { GRID_ATTR } from "./data-attributes";

/** The edge of the target where a dragged item lands. */
export type DropEdge = "before" | "after";

/** Props for {@link DropLine}. */
export type DropLineProps = ComponentProps<"div"> & {
  edge: DropEdge;
  /** `"vertical"` for a column boundary; default `"horizontal"`. */
  orientation?: "horizontal" | "vertical" | undefined;
  /** The gap between the items on the Tailwind spacing scale, such as 2 for `gap-2`; the line centers in it. Default 0. */
  gap?: number | undefined;
  /** Lay the line inside the edge instead of across it, for the outer edge of a clipping box such as the grid. Default false. */
  flush?: boolean | undefined;
};

/** The line that shows where a dragged row, filter, sort or column lands: on the `edge` of its positioned parent. */
export function DropLine(props: DropLineProps): ReactNode {
  const { edge, orientation = "horizontal", gap = 0, flush = false, className, style, ...rest } = props;
  const side = orientation === "horizontal" ? (edge === "before" ? "top" : "bottom") : edge === "before" ? "insetInlineStart" : "insetInlineEnd";
  return (
    <div
      aria-hidden
      {...{ [GRID_ATTR.dropIndicator]: "" }}
      data-edge={edge}
      {...rest}
      className={cn(
        "pointer-events-none absolute z-20 rounded-full bg-primary ring-2 ring-background motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-150",
        orientation === "horizontal" ? "inset-x-0 h-1" : "inset-y-0 w-1",
        className,
      )}
      // half the gap plus half the 4px line, so the line centers between the items
      style={{ [side]: flush ? 0 : `calc(var(--spacing) * ${-(gap / 2 + 0.5)})`, ...style }}
    />
  );
}

/** The edge of the item at `index` that shows the line while a drag moves `slot.fromIndex` to `slot.toIndex`. */
export function dropEdgeAt(index: number, slot: { fromIndex: number; toIndex: number } | null): DropEdge | undefined {
  if (!slot || slot.fromIndex === slot.toIndex || index !== slot.toIndex) return undefined;
  return slot.toIndex < slot.fromIndex ? "before" : "after";
}
