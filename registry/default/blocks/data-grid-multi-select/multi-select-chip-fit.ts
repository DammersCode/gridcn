export type ChipMeasures = {
  /** The width the chips and `+N` can use. */
  available: number;
  gap: number;
  /** The natural width of each chip, also of one the box shortens. */
  chips: readonly number[];
  /** The width of `+N`; `0` when every value has a chip. */
  overflow: number;
};

/** How many chips fit for one set of texts (`key`) in a box of one size. */
export type Fit = { key: string; count: number; size: string };

const MAX_CACHED_FITS = 500;
const fits = new Map<string, Fit>();

export const cachedFit = (key: string): Fit | null => fits.get(key) ?? null;

export function rememberFit(fit: Fit): void {
  // a fit of the fallback font would outlive the web font that replaces it
  if (typeof document !== "undefined" && document.fonts?.status === "loading") return;
  fits.delete(fit.key);
  fits.set(fit.key, fit);
  // a Map iterates in insertion order, so the first key is the oldest
  if (fits.size > MAX_CACHED_FITS) fits.delete(fits.keys().next().value!);
}

/** The box size and font a fit belongs to: another font, as in a second grid or after a theme switch, gives other chip widths. */
export function sizeOf(element: Element): string {
  const { fontFamily, fontSize, fontWeight, letterSpacing } = getComputedStyle(element);
  return `${element.clientWidth}x${element.clientHeight} ${fontWeight} ${fontSize} ${letterSpacing} ${fontFamily}`;
}

const sizeListeners = new WeakMap<Element, (size: string) => void>();
let sizeObserver: ResizeObserver | undefined;

/** Reports each new size of `element` through one observer that all cells share; returns the stop function. */
export function observeSize(element: Element, onSize: (size: string) => void): (() => void) | undefined {
  if (typeof ResizeObserver === "undefined") return undefined;
  sizeObserver ??= new ResizeObserver((entries) => {
    for (const entry of entries) sizeListeners.get(entry.target)?.(sizeOf(entry.target));
  });
  sizeListeners.set(element, onSize);
  sizeObserver.observe(element);
  return () => {
    sizeListeners.delete(element);
    sizeObserver?.unobserve(element);
  };
}

/** How many leading chips fit whole beside `+N`, for a cell with `total` values; at least one, which the box then shortens. */
export function countFittingChips({ available, gap, chips, overflow }: ChipMeasures, total: number): number {
  const all = chips.reduce((sum, width) => sum + width + gap, -gap);
  if (chips.length === total && all <= available) return total;
  const room = available - overflow;
  let used = 0;
  let count = 0;
  for (const width of chips) {
    if (used + width + gap > room) break;
    used += width + gap;
    count++;
  }
  return Math.max(count, Math.min(1, chips.length));
}

/** Reads the rendered chips of `box`; `null` without a layout, as on a hidden element. */
export function measureChips(box: HTMLElement): ChipMeasures | null {
  const row = box.firstElementChild;
  const available = Number.parseFloat(getComputedStyle(box).width) || box.clientWidth;
  if (!row || !(available > 0)) return null;
  // rects include a transform of a parent, such as a dialog that zooms in; every width here is in layout pixels
  const scale = box.getBoundingClientRect().width / available || 1;
  const widthOf = (element: Element) => element.getBoundingClientRect().width / scale;
  const chips = [...row.querySelectorAll<HTMLElement>('[data-slot="choice-chip"]')].map((chip) => {
    const label = chip.firstElementChild;
    return widthOf(chip) + (label ? label.scrollWidth - label.clientWidth : 0);
  });
  const overflow = row.querySelector('[data-slot="chip-overflow"]');
  return {
    available,
    gap: Number.parseFloat(getComputedStyle(row).columnGap) || 0,
    chips,
    overflow: overflow ? widthOf(overflow) : 0,
  };
}
