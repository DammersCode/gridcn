"use client";

import { useLayoutEffect, type RefObject } from "react";
import type { RowGeometry } from "./row-geometry";
import { tuckUnderBand } from "./use-pin-shadow-edges";
import { getElementStore } from "./use-scroll-snapshot";

const INLINE_STRIPS = ':scope > :is([data-grid-pin-shadow="start"], [data-grid-pin-shadow="end"], [data-grid-scroll-fade="start"], [data-grid-scroll-fade="end"])';

/**
 * The `mask-image` of an inline pin-edge strip that cuts out every open detail row in view, or `""` when none is in view.
 * The strip's top sits `stripTop` px below the viewport top; data row 0 starts `dataRowTop` px below the content top.
 */
function detailBandMask(geometry: RowGeometry, scrollTop: number, viewportHeight: number, dataRowTop: number, stripTop: number): string {
  const stops: string[] = [];
  let opaqueFrom = 0;
  const last = geometry.indexAt(scrollTop + viewportHeight - dataRowTop);
  for (let row = geometry.indexAt(scrollTop + stripTop - dataRowTop); row <= last; row++) {
    const detail = geometry.detailOf(row);
    if (detail === 0) continue;
    const bottom = dataRowTop + geometry.offsetOf(row + 1) - scrollTop - stripTop;
    if (bottom <= 0) continue;
    const top = Math.max(0, bottom - detail);
    stops.push(`white ${opaqueFrom}px ${top}px`, `transparent ${top}px ${bottom}px`);
    opaqueFrom = bottom;
  }
  return stops.length === 0 ? "" : `linear-gradient(${stops.join(", ")}, white ${opaqueFrom}px)`;
}

/**
 * Keeps the inline pin-edge shadows off the open detail rows. The strips paint above the transformed rows canvas, so no
 * z-index inside it can lift a detail panel over them; a mask on the strips follows the scroll position without a render.
 */
export function useDetailShadowMask(scrollElement: HTMLElement | null, viewportRef: RefObject<HTMLElement | null>, geometry: RowGeometry | null, dataRowTop: number): void {
  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    if (!scrollElement || !viewport || !geometry || geometry.ariaIndexOf(geometry.count) === geometry.count + 1) return;
    const strips = [...viewport.querySelectorAll<HTMLElement>(INLINE_STRIPS)];
    const store = getElementStore(scrollElement);
    let written = "";
    const write = () => {
      const { scrollTop, clientHeight } = store.getSnapshot();
      const mask = detailBandMask(geometry, scrollTop, clientHeight, dataRowTop, tuckUnderBand(dataRowTop));
      if (mask === written) return;
      written = mask;
      for (const strip of strips) strip.style.maskImage = mask;
    };
    write();
    const unsubscribe = store.subscribe(write);
    return () => {
      unsubscribe();
      for (const strip of strips) strip.style.maskImage = "";
    };
  }, [scrollElement, viewportRef, geometry, dataRowTop]);
}

/** The props of the mask that clips the pin edge shadow at a detail row. */
export type DataGridDetailShadowMaskProps = { scrollElement: HTMLElement | null; viewportRef: RefObject<HTMLElement | null>; geometry: RowGeometry | null; dataRowTop: number };

/** Renders {@link useDetailShadowMask}, so only a grid with the detail feature runs it. */
export function DataGridDetailShadowMask({ scrollElement, viewportRef, geometry, dataRowTop }: DataGridDetailShadowMaskProps): null {
  useDetailShadowMask(scrollElement, viewportRef, geometry, dataRowTop);
  return null;
}
