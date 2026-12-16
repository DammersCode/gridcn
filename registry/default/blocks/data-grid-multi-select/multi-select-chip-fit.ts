export type ChipMeasures = {
  /** The width the chips and `+N` can use. */
  available: number;
  gap: number;
  /** The natural width of each chip, also of one the box shortens. */
  chips: readonly number[];
  /** The width of `+N`; `0` when every value has a chip. */
  overflow: number;
  /** The indexes of the chips the box shortens; their widths are only close to the natural ones. */
  shortened?: ReadonlySet<number> | undefined;
};

/** The count of chips shown for one set of texts (`key`) in a box of one size and font. */
export type Fit = { key: string; count: number; size: string };

const MAX_CACHED_ENTRIES = 2000;
// per font and text, so a new combination of known choices needs no measuring; `gap` and `+N` widths share the map
const widths = new Map<string, number>();
// the last measured box of each column: a mounting cell computes its count before it can read its own box
const columnBoxes = new Map<string, { available: number; size: string; font: string }>();

const chipKey = (font: string, text: string) => `chip\n${font}\n${text}`;
const moreKey = (font: string, text: string) => `more\n${font}\n${text}`;

function remember<T>(cache: Map<string, T>, key: string, value: T): void {
  cache.delete(key);
  cache.set(key, value);
  // a Map iterates in insertion order, so the first key is the oldest
  if (cache.size <= MAX_CACHED_ENTRIES) return;
  const oldest = cache.keys().next();
  if (!oldest.done) cache.delete(oldest.value);
}

const rememberWidth = (key: string, width: number) => remember(widths, key, width);

export type FitTexts = {
  /** The label of each chip the cell can show. */
  labels: readonly string[];
  /** The longest `+N` text the cell can show; empty when it can show none. */
  more: string;
  total: number;
};

/** The count of chips from widths measured before, for the last box of the column; `null` when a width or the box is unknown. */
export function predictFit(columnId: string, key: string, texts: FitTexts): Fit | null {
  const box = columnBoxes.get(columnId);
  if (!box) return null;
  // a lone candidate always shows, shortened if it must, so no width decides its count
  if (texts.labels.length <= 1) return { key, count: texts.labels.length, size: box.size };
  const gap = widths.get(box.font);
  const overflow = texts.more === "" ? 0 : widths.get(moreKey(box.font, texts.more));
  if (gap === undefined || overflow === undefined) return null;
  const chips: number[] = [];
  for (const label of texts.labels) {
    const width = widths.get(chipKey(box.font, label));
    if (width === undefined) return null;
    chips.push(width);
  }
  return { key, count: countFittingChips({ available: box.available, gap, chips, overflow }, texts.total), size: box.size };
}

export function rememberMeasures(columnId: string | undefined, element: Element, texts: FitTexts, measured: ChipMeasures): void {
  // widths of the fallback font would outlive the web font that replaces it
  if (typeof document !== "undefined" && document.fonts?.status === "loading") return;
  const font = fontOf(element);
  rememberWidth(font, measured.gap);
  if (texts.more !== "") rememberWidth(moreKey(font, texts.more), measured.overflow);
  measured.chips.forEach((width, i) => {
    const label = texts.labels[i];
    if (label !== undefined && !measured.shortened?.has(i)) rememberWidth(chipKey(font, label), width);
  });
  if (columnId !== undefined) remember(columnBoxes, columnId, { available: measured.available, size: sizeOf(element), font });
}

/** The text style that sets the chip widths, as a second grid or a `cellClassName` can change it. A mounted cell reads it again only when its texts or its box size change. */
function fontOf(element: Element): string {
  const style = getComputedStyle(element);
  return [style.fontStyle, style.fontVariant, style.fontWeight, style.fontStretch, style.fontSize, style.fontFeatureSettings, style.letterSpacing, style.wordSpacing, style.textTransform, style.fontFamily].join(" ");
}

/** The box size and font a fit belongs to. */
export const sizeOf = (element: Element) => `${element.clientWidth}x${element.clientHeight} ${fontOf(element)}`;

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
  const shortened = new Set<number>();
  const chips = [...row.querySelectorAll<HTMLElement>('[data-slot="choice-chip"]')].map((chip, i) => {
    const label = chip.firstElementChild;
    const cut = label ? label.scrollWidth - label.clientWidth : 0;
    if (cut > 0) shortened.add(i);
    return widthOf(chip) + cut;
  });
  const overflow = row.querySelector('[data-slot="chip-overflow"]');
  return {
    available,
    gap: Number.parseFloat(getComputedStyle(row).columnGap) || 0,
    chips,
    shortened,
    overflow: overflow ? widthOf(overflow) : 0,
  };
}
