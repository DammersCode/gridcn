import type { CellType } from "../types";
import { CHOICE_CHIP_CLASS, CHOICE_CHIP_OVERFLOW_CLASS, CHOICE_CHIP_ROW_CLASS } from "../cell-types/choice-chip";
import { toSafeText } from "../cell-types/safe-text";
import { measureTextWidths } from "./measure-column-text";

/** Hard cap on the chips measured for one value (a hostile `chips` result must not stall a pass). */
const MAX_MEASURED_CHIPS = 100;
const MAX_CHIP_TEXT_LENGTH = 1_000;

/** The rendered styles of a chip row, read from the grid's own CSS. */
export type ChipMetrics = {
  /** The computed `font` of a chip label. */
  font: string;
  /** The computed `font` of a `+N` beside chips. */
  overflowFont: string;
  /** Inline padding plus border (px) of one chip. */
  chrome: number;
  /** The gap (px) between the items of a chip row. */
  gap: number;
};

const px = (value: string) => Number.parseFloat(value) || 0;
/** A canvas font from the longhands: the `font` shorthand reads as `""` for tabular digits. */
const canvasFont = (style: CSSStyleDeclaration) => `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;

/** Reads a hidden probe row under `root`, so the metrics follow the theme also while no chip cell is mounted. */
export function readChipMetrics(root: HTMLElement): ChipMetrics {
  const doc = root.ownerDocument;
  const row = doc.createElement("span");
  row.className = `inline-flex ${CHOICE_CHIP_ROW_CLASS}`;
  row.style.cssText = "position:absolute;visibility:hidden";
  const chip = doc.createElement("span");
  chip.className = `${CHOICE_CHIP_CLASS} border-transparent`;
  const overflow = doc.createElement("span");
  overflow.className = CHOICE_CHIP_OVERFLOW_CLASS;
  row.append(chip, overflow);
  root.append(row);
  const chipStyle = getComputedStyle(chip);
  const metrics = {
    font: canvasFont(chipStyle),
    overflowFont: canvasFont(getComputedStyle(overflow)),
    chrome: px(chipStyle.paddingLeft) + px(chipStyle.paddingRight) + px(chipStyle.borderLeftWidth) + px(chipStyle.borderRightWidth),
    gap: px(getComputedStyle(row).columnGap),
  };
  row.remove();
  return metrics;
}

/**
 * A measure of one column's chip rows: the width (px) of the chips and the `+N` of a value, or `null` for a value that shows as text
 * (or whose `chips` throws or returns another shape). Each text is measured once.
 */
export function createChipRowMeasure(cellType: Pick<CellType, "chips">, options: unknown, metrics: ChipMetrics): (value: unknown) => number | null {
  const measured = new Map<string, number>();
  const widthOf = (text: string, font: string) => {
    const key = `${font}\n${text}`;
    let width = measured.get(key);
    if (width === undefined) measured.set(key, (width = measureTextWidths([text], font)));
    return width;
  };
  return (value) => {
    // consumer code: a throw or a result of the wrong shape measures the value as text
    try {
      const spec = cellType.chips!(value, options);
      if (!spec || !Array.isArray(spec.labels)) return null;
      const widths = spec.labels.slice(0, MAX_MEASURED_CHIPS).map((label) => widthOf(toSafeText(label).slice(0, MAX_CHIP_TEXT_LENGTH), metrics.font) + metrics.chrome);
      if (typeof spec.overflow === "string" && spec.overflow !== "") widths.push(widthOf(spec.overflow.slice(0, MAX_CHIP_TEXT_LENGTH), metrics.overflowFont));
      // a canvas width can be a fraction short of the layout, so the row rounds up
      return widths.length === 0 ? null : Math.ceil(widths.reduce((sum, width) => sum + width + metrics.gap, -metrics.gap));
    } catch {
      return null;
    }
  };
}
