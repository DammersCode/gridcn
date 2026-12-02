import type { DensityMode } from "../types";

/** Row height (px) per density preset. */
const DENSITY_ROW_HEIGHT: Record<DensityMode, number> = {
  compact: 28,
  default: 36,
  comfortable: 44,
};

/** True for a `density` that names a preset. */
export const isDensityMode = (density: unknown): density is DensityMode => typeof density === "string" && Object.hasOwn(DENSITY_ROW_HEIGHT, density);

/** True for a `rowHeight` the grid can use: a finite number >= 1. */
export function isUsableRowHeight(rowHeight: number | undefined): rowHeight is number {
  return typeof rowHeight === "number" && Number.isFinite(rowHeight) && rowHeight >= 1;
}

/** Resolves the effective row height: a usable `rowHeight` prop wins over `density`; any other value takes the density height. */
export function resolveRowHeight(density: DensityMode | undefined, rowHeight: number | undefined): number {
  return isUsableRowHeight(rowHeight) ? rowHeight : DENSITY_ROW_HEIGHT[isDensityMode(density) ? density : "default"];
}

const DENSITY_HEADER_HEIGHT: Record<DensityMode, number> = {
  compact: 32,
  default: 36,
  comfortable: 40,
};

/** Resolves the header track height (px) of one header row: a usable `headerHeight` prop wins over `density`; any other value takes the density height. */
export function resolveHeaderHeight(density: DensityMode | undefined, headerHeight: number | undefined): number {
  return isUsableRowHeight(headerHeight) ? headerHeight : DENSITY_HEADER_HEIGHT[isDensityMode(density) ? density : "default"];
}
