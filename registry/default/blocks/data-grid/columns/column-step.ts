import { DEFAULT_COLUMN_WIDTH, savedColumnWidth } from "./resolve-column-width";

/** The width step of Widen column and Narrow column, in px. */
export const COLUMN_WIDTH_STEP = 16;

/** The width a column shows, flex growth included: its rendered header, else its saved width, its `width`, or the default. */
export function shownColumnWidth(scrollRoot: Element | null | undefined, column: { id: string; width?: number | undefined }, widths: Record<string, number>): number {
  const header = scrollRoot?.querySelector(`[role="columnheader"][data-column-id="${CSS.escape(column.id)}"]`);
  // an end-pinned header starts one line before its track, with a negative margin
  const shown = header ? header.getBoundingClientRect().width + (parseFloat(getComputedStyle(header).marginInlineStart) || 0) : 0;
  return shown || savedColumnWidth(widths, column.id) || column.width || DEFAULT_COLUMN_WIDTH;
}
