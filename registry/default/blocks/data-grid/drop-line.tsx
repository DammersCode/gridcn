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
  /** Where the 2px line lies at the edge: `"center"` across it (in the gap), `"inside"` or `"outside"` the parent. Default `"center"`. */
  place?: "center" | "inside" | "outside" | undefined;
};

/** The line that shows where a dragged row, filter, sort or column lands: on the `edge` of its positioned parent. */
export function DropLine(props: DropLineProps): ReactNode {
  const { edge, orientation = "horizontal", gap = 0, place = "center", className, style, ...rest } = props;
  const side = orientation === "horizontal" ? (edge === "before" ? "top" : "bottom") : edge === "before" ? "insetInlineStart" : "insetInlineEnd";
  return (
    <div
      aria-hidden
      {...{ [GRID_ATTR.dropIndicator]: "" }}
      data-edge={edge}
      {...rest}
      className={cn(
        "pointer-events-none absolute z-20 bg-primary",
        orientation === "horizontal" ? "inset-x-0 h-0.5" : "inset-y-0 w-0.5",
        className,
      )}
      // the 2px line is h-0.5 / w-0.5: centered takes half the gap plus half the line, outside the whole line
      style={{ [side]: `calc(var(--spacing) * ${place === "inside" ? 0 : place === "outside" ? -0.5 : -(gap / 2 + 0.25)})`, ...style }}
    />
  );
}

/** The edge of the item at `index` that shows the line while a drag moves `slot.fromIndex` to `slot.toIndex`. */
export function dropEdgeAt(index: number, slot: { fromIndex: number; toIndex: number } | null): DropEdge | undefined {
  if (!slot || slot.fromIndex === slot.toIndex || index !== slot.toIndex) return undefined;
  return slot.toIndex < slot.fromIndex ? "before" : "after";
}
