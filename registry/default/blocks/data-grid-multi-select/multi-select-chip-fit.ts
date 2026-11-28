export type ChipMeasures = {
  /** The width the chips and `+N` can use. */
  available: number;
  gap: number;
  /** The natural width of each chip, also of one the box shortens. */
  chips: readonly number[];
  /** The width of `+N`; `0` when every value has a chip. */
  overflow: number;
};

const widthListeners = new WeakMap<Element, (width: number) => void>();
let widthObserver: ResizeObserver | undefined;

/** Reports each new content width of `element` through one observer that all cells share; returns the stop function. */
export function observeWidth(element: Element, onWidth: (width: number) => void): (() => void) | undefined {
  if (typeof ResizeObserver === "undefined") return undefined;
  widthObserver ??= new ResizeObserver((entries) => {
    for (const entry of entries) widthListeners.get(entry.target)?.(Math.round(entry.contentRect.width));
  });
  widthListeners.set(element, onWidth);
  widthObserver.observe(element);
  return () => {
    widthListeners.delete(element);
    widthObserver?.unobserve(element);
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
  const available = box.clientWidth;
  if (!row || available === 0) return null;
  const chips = [...row.querySelectorAll<HTMLElement>('[data-slot="choice-chip"]')].map((chip) => {
    const label = chip.firstElementChild;
    return chip.getBoundingClientRect().width + (label ? label.scrollWidth - label.clientWidth : 0);
  });
  return {
    available,
    gap: Number.parseFloat(getComputedStyle(row).columnGap) || 0,
    chips,
    overflow: row.querySelector<HTMLElement>('[data-slot="chip-overflow"]')?.getBoundingClientRect().width ?? 0,
  };
}
